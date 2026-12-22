"""Opening and closing voting. It can only go: not_open -> open -> closed."""

from __future__ import annotations

from typing import Any

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

from . import audit


def _shape(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": row["status"],
        "openedAt": row["opened_at"].isoformat() if row["opened_at"] else None,
        "closedAt": row["closed_at"].isoformat() if row["closed_at"] else None,
    }


async def read_state(conn: AsyncConnection, *, lock: bool = False) -> dict[str, Any]:
    # With lock=True, closing has to wait until check-ins in progress are finished.
    sql = "SELECT status, opened_at, closed_at FROM election_state WHERE id = 1"
    cur = await conn.execute(sql + (" FOR SHARE" if lock else ""))
    row = await cur.fetchone()
    if row is None:
        raise RuntimeError("election_state is empty: run `python -m app.migrate`")
    return _shape(row)


async def get_state(pool: AsyncConnectionPool) -> dict[str, Any]:
    async with pool.connection() as conn:
        state = await read_state(conn)
        await conn.rollback()
        return state


async def transition(pool: AsyncConnectionPool, to: str, analyst_id: str) -> dict[str, Any] | None:
    """Returns the new state, or None if that change is not allowed now."""
    if to == "open":
        sql = "UPDATE election_state SET status = 'open', opened_at = now() WHERE id = 1 AND status = 'not_open'"
        event, message = "election_opened", "Voting opened at all stations"
    elif to == "closed":
        sql = "UPDATE election_state SET status = 'closed', closed_at = now() WHERE id = 1 AND status = 'open'"
        event, message = "election_closed", "Voting closed at all stations"
    else:
        raise ValueError(to)
    async with pool.connection() as conn, conn.transaction():
        cur = await conn.execute(sql + " RETURNING status, opened_at, closed_at")
        row = await cur.fetchone()
        if row is None:
            return None
        await audit.append(conn, event, f"{message} (analyst {analyst_id})", analystId=analyst_id)
        return _shape(row)
