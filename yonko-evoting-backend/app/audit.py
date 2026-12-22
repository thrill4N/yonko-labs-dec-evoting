"""Audit log. Each entry stores the hash of the entry before it, so any change breaks the chain.

Entries never contain a voter ID, a token or a party choice.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from typing import Any

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

GENESIS_HASH = "0" * 64
_AUDIT_LOCK_KEY = 0x0DEC_A0D1  # lets only one writer add an entry at a time


def _utc_iso(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).isoformat()


def entry_hash(prev_hash: str, seq: int, created_at: datetime, event_type: str, detail: dict[str, Any]) -> str:
    body = json.dumps(
        {"seq": seq, "time": _utc_iso(created_at), "type": event_type, "detail": detail},
        separators=(",", ":"),
        sort_keys=True,
    )
    return hashlib.sha256((prev_hash + body).encode("utf-8")).hexdigest()


async def append(conn: AsyncConnection, event_type: str, message: str, **fields: Any) -> None:
    """Add an entry inside the caller's transaction."""
    detail = {"message": message, **fields}
    await conn.execute("SELECT pg_advisory_xact_lock(%s)", (_AUDIT_LOCK_KEY,))
    cur = await conn.execute("SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1")
    last = await cur.fetchone()
    seq = last["seq"] + 1 if last else 1
    prev_hash = last["hash"] if last else GENESIS_HASH
    created_at = datetime.now(timezone.utc)
    await conn.execute(
        """
        INSERT INTO audit_log (seq, created_at, event_type, detail, prev_hash, hash)
        VALUES (%s, %s, %s, %s, %s, %s)
        """,
        (seq, created_at, event_type, Jsonb(detail), prev_hash,
         entry_hash(prev_hash, seq, created_at, event_type, detail)),
    )


async def log(pool: AsyncConnectionPool, event_type: str, message: str, **fields: Any) -> None:
    """Add an entry in its own transaction."""
    async with pool.connection() as conn, conn.transaction():
        await append(conn, event_type, message, **fields)


async def verify_chain(pool: AsyncConnectionPool) -> dict[str, Any]:
    """Check every entry from the start. Stops at the first broken one."""
    checked = 0
    broken_at: int | None = None
    expected_prev = GENESIS_HASH
    expected_seq = 1
    async with pool.connection() as conn:
        cur = conn.cursor(name="audit_walk")
        await cur.execute(
            "SELECT seq, created_at, event_type, detail, prev_hash, hash FROM v_audit_log ORDER BY seq"
        )
        async for row in cur:
            checked += 1
            recomputed = entry_hash(row["prev_hash"], row["seq"], row["created_at"], row["event_type"], row["detail"])
            if row["seq"] != expected_seq or row["prev_hash"] != expected_prev or row["hash"] != recomputed:
                broken_at = row["seq"]
                break
            expected_prev = row["hash"]
            expected_seq += 1
        await cur.close()
        await conn.rollback()
    report: dict[str, Any] = {
        "intact": broken_at is None,
        "entriesChecked": checked,
        "checkedAt": datetime.now(timezone.utc).isoformat(),
    }
    if broken_at is not None:
        report["brokenAt"] = broken_at
    return report


async def recent_events(pool: AsyncConnectionPool, limit: int = 100) -> list[dict[str, str]]:
    async with pool.connection() as conn:
        cur = await conn.execute(
            "SELECT created_at, event_type, detail FROM v_audit_log ORDER BY seq DESC LIMIT %s", (limit,)
        )
        rows = await cur.fetchall()
        await conn.rollback()
    return [
        {"time": _utc_iso(r["created_at"]), "type": r["event_type"], "detail": str(r["detail"].get("message", ""))}
        for r in rows
    ]
