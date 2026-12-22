"""Tests for the row lock taken during check-in."""

from __future__ import annotations

import asyncio
import os

import psycopg

from app.crypto import hash_voter_id

from .conftest import registry_sql
from .helpers import BALLOTIA, checkin, open_voting, terminal


def ballotia_ids() -> list[str]:
    # Demo voters 1, 5, 9, ... 97 are in Ballotia (see app/seed.py).
    return [f"{n:013d}" if n <= 20 else f"{9_000_000_000_000 + n}" for n in range(1, 101, 4)]


def voters_marked() -> int:
    return registry_sql("SELECT count(*) FROM voter WHERE has_voted")[0][0]


def hold_voter_lock(id_number: str) -> psycopg.Connection:
    """Lock a voter's row the same way check-in does, from another connection."""
    conn = psycopg.connect(os.environ["REGISTRY_DATABASE_URL"])
    conn.execute("SELECT 1 FROM voter WHERE id_hmac = %s FOR UPDATE", (hash_voter_id(id_number),))
    return conn


async def test_same_id_at_two_terminals_votes_once(client):
    await open_voting(client)
    t1 = await terminal(client, "Ballotia")
    t2 = await terminal(client, "Ballotia")
    responses = await asyncio.gather(*(checkin(client, t, BALLOTIA) for t in [t1, t2] * 5))
    assert sorted(r.status_code for r in responses) == [200] + [409] * 9
    assert voters_marked() == 1


async def test_different_ids_do_not_block_each_other(client):
    await open_voting(client)
    t = await terminal(client, "Ballotia")
    ids = ballotia_ids()[:20]
    responses = await asyncio.gather(*(checkin(client, t, i) for i in ids))
    assert [r.status_code for r in responses] == [200] * 20
    assert voters_marked() == 20


async def test_second_checkin_waits_for_the_first(client):
    """While one transaction holds the lock, the other waits, then sees the vote."""
    await open_voting(client)
    t = await terminal(client)
    other = hold_voter_lock(BALLOTIA)
    other.execute("UPDATE voter SET has_voted = true WHERE id_hmac = %s", (hash_voter_id(BALLOTIA),))

    waiting = asyncio.create_task(checkin(client, t, BALLOTIA))
    await asyncio.sleep(0.3)
    assert not waiting.done()  # still waiting for the lock
    other.commit()
    other.close()

    r = await waiting
    assert (r.status_code, r.json()) == (409, {"reason": "already_voted"})
    assert voters_marked() == 1


async def test_waiting_too_long_gives_busy_and_saves_nothing(client):
    await open_voting(client)
    t = await terminal(client)
    other = hold_voter_lock(BALLOTIA)
    try:
        r = await checkin(client, t, BALLOTIA)
        assert r.status_code == 503
        assert "another terminal" in r.json()["detail"]
        assert voters_marked() == 0
        assert registry_sql("SELECT count(*) FROM audit_log WHERE event_type = 'checkin_rejected'") == [(0,)]
    finally:
        other.rollback()
        other.close()

    # Once the lock is released, the same voter can check in.
    r = await checkin(client, t, BALLOTIA)
    assert r.status_code == 200
    assert voters_marked() == 1
