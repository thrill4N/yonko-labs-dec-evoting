"""Vote totals, reconciliation and live updates for the dashboard.

Reads use the read-only pools, which can only see totals, never single voters or ballots.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

from . import audit, election
from .db import Pools
from .schemas import PARTIES, PROVINCES

log = logging.getLogger("dec.results")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _turnout(pools: Pools) -> dict[str, dict[str, int]]:
    async with pools.registry_ro.connection() as conn:
        cur = await conn.execute("SELECT province_code, registered, voters_marked FROM v_province_turnout")
        rows = await cur.fetchall()
        await conn.rollback()
    return {r["province_code"]: {"registered": r["registered"], "marked": r["voters_marked"]} for r in rows}


async def _tallies(pools: Pools, column: str) -> dict[tuple[str, str], int]:
    assert column in ("votes", "published_votes")
    async with pools.ballot_ro.connection() as conn:
        cur = await conn.execute(f"SELECT province_code, party_code, {column} AS n FROM v_tally")
        rows = await cur.fetchall()
        await conn.rollback()
    return {(r["province_code"], r["party_code"]): r["n"] for r in rows}


async def build_results(pools: Pools, *, published: bool = True) -> dict[str, Any]:
    turnout = await _turnout(pools)
    tallies = await _tallies(pools, "published_votes" if published else "votes")
    provinces = []
    for province in PROVINCES:
        parties = [{"party": p, "votes": tallies.get((province, p), 0)} for p in PARTIES]
        provinces.append({
            "province": province,
            "registered": turnout.get(province, {}).get("registered", 0),
            "votesCast": sum(p["votes"] for p in parties),
            "parties": parties,
        })
    return {"provinces": provinces, "updatedAt": _now_iso()}


async def reconciliation(pools: Pools) -> list[dict[str, Any]]:
    """For each province: voters marked, ballots stored and the tally total."""
    turnout = await _turnout(pools)
    tallies = await _tallies(pools, "votes")
    async with pools.ballot_ro.connection() as conn:
        cur = await conn.execute("SELECT province_code, ballots FROM v_ballot_counts")
        ballots = {r["province_code"]: r["ballots"] for r in await cur.fetchall()}
        await conn.rollback()
    return [
        {
            "province": p,
            "votersMarked": turnout.get(p, {}).get("marked", 0),
            "ballots": ballots.get(p, 0),
            "tallySum": sum(tallies.get((p, party), 0) for party in PARTIES),
        }
        for p in PROVINCES
    ]


def reconciliation_gaps(rows: list[dict[str, Any]]) -> list[str]:
    """Ballots must equal the tally total, and neither can be more than the voters marked."""
    gaps = []
    for r in rows:
        if r["ballots"] != r["tallySum"]:
            gaps.append(f"{r['province']}: {r['ballots']} ballots but tally sum {r['tallySum']}")
        if max(r["ballots"], r["tallySum"]) > r["votersMarked"]:
            gaps.append(f"{r['province']}: more votes than voters marked ({r['votersMarked']})")
    return gaps


Event = tuple[str, Any]  # (event name, data)


class Broadcaster:
    """Sends live events to every open dashboard.

    Events: "totals" (vote counts), "audit" (the audit log has a new entry)
    and "election" (voting opened or closed).
    """

    def __init__(self) -> None:
        self._queues: set[asyncio.Queue[Event]] = set()
        self.latest: dict[str, Any] = {}  # newest data for each event, sent to new dashboards

    def subscribe(self) -> asyncio.Queue[Event]:
        q: asyncio.Queue[Event] = asyncio.Queue(maxsize=32)
        self._queues.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[Event]) -> None:
        self._queues.discard(q)

    def publish(self, event: str, data: Any) -> None:
        self.latest[event] = data
        for q in list(self._queues):
            if q.full():  # a very slow dashboard drops its oldest event
                try:
                    q.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait((event, data))


def _fingerprint(results: dict[str, Any]) -> list[Any]:
    return [(p["province"], p["registered"], [x["votes"] for x in p["parties"]]) for p in results["provinces"]]


async def publish_now(pools: Pools) -> bool:
    """Make the latest counts visible to analysts. Returns True if anything changed."""
    async with pools.ballot.connection() as conn, conn.transaction():
        cur = await conn.execute("UPDATE tally SET published_votes = votes WHERE published_votes <> votes")
        return cur.rowcount > 0


async def latest_audit_seq(pools: Pools) -> int:
    async with pools.registry_ro.connection() as conn:
        cur = await conn.execute("SELECT coalesce(max(seq), 0) AS seq FROM v_audit_log")
        row = await cur.fetchone()
        await conn.rollback()
    return row["seq"]


async def publisher_loop(pools: Pools, broadcaster: Broadcaster, interval: float) -> None:
    """Checks for changes every `interval` seconds and tells the dashboards.

    Totals are sent in batches, not one vote at a time, so nobody can match a
    vote to the moment it was cast.
    """
    last_totals: list[Any] | None = None
    last_seq: int | None = None
    last_election: dict[str, Any] | None = None
    while True:
        try:
            await publish_now(pools)
            results = await build_results(pools)
            fp = _fingerprint(results)
            if fp != last_totals:
                broadcaster.publish("totals", results)
                last_totals = fp

            seq = await latest_audit_seq(pools)
            if seq != last_seq:
                broadcaster.publish("audit", {"seq": seq})
                last_seq = seq

            state = await election.get_state(pools.registry)
            if state != last_election:
                broadcaster.publish("election", state)
                last_election = state
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("publish failed")
        await asyncio.sleep(interval)


async def write_checkpoint(pools: Pools, reason: str = "periodic") -> list[dict[str, Any]]:
    rows = await reconciliation(pools)
    gaps = reconciliation_gaps(rows)
    ballots = sum(r["ballots"] for r in rows)
    message = f"Ballot box checkpoint ({reason}): {ballots} ballots"
    if gaps:
        message += "; REVIEW: " + "; ".join(gaps)
    await audit.log(pools.registry, "checkpoint", message, provinces=rows, alert=bool(gaps))
    return rows


async def checkpoint_loop(pools: Pools, interval: float) -> None:
    """Writes a checkpoint to the audit log, but only when the counts have changed."""
    last: list[dict[str, Any]] | None = None
    while True:
        await asyncio.sleep(interval)
        try:
            rows = await reconciliation(pools)
            if rows != last:
                last = await write_checkpoint(pools)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("checkpoint failed")
