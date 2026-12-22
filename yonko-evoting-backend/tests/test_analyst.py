"""Tests for analyst login, the audit log, reconciliation and the read-only role."""

from __future__ import annotations

import os

import psycopg
import pytest

from .conftest import ANALYTICS_PASSWORD, BALLOT_DB, REGISTRY_DB, _db_url, registry_sql
from .helpers import ANALYST_ID, ANALYST_PASSWORD, BALLOTIA, checkin, login, open_voting, terminal, vote


async def test_login_session_and_logout(client):
    assert (await client.get("/analyst/me")).status_code == 401
    r = await client.post("/analyst/login", json={"analystId": ANALYST_ID, "password": ANALYST_PASSWORD})
    assert r.status_code == 200 and r.json() == {"analystId": ANALYST_ID}

    set_cookie = r.headers["set-cookie"].lower()
    assert "httponly" in set_cookie and "secure" in set_cookie and "samesite=lax" in set_cookie

    assert (await client.get("/analyst/me")).json() == {"analystId": ANALYST_ID}
    assert (await client.post("/analyst/logout")).status_code == 204
    assert (await client.get("/analyst/me")).status_code == 401


async def test_five_failed_sign_ins_lock_the_account(client):
    bad = {"analystId": ANALYST_ID, "password": "wrong"}
    for left in (4, 3, 2, 1):
        r = await client.post("/analyst/login", json=bad)
        assert (r.status_code, r.json()) == (401, {"reason": "invalid", "attemptsLeft": left})
    r = await client.post("/analyst/login", json=bad)
    assert (r.status_code, r.json()) == (423, {"reason": "locked"})

    # Locked even with the right password.
    r = await client.post("/analyst/login", json={"analystId": ANALYST_ID, "password": ANALYST_PASSWORD})
    assert r.status_code == 423
    events = [e for (e,) in registry_sql("SELECT event_type FROM audit_log ORDER BY seq")]
    assert events.count("analyst_login_failed") == 4 and events[-1] == "analyst_locked"


async def test_a_successful_sign_in_resets_the_count(client):
    bad = {"analystId": ANALYST_ID, "password": "wrong"}
    for _ in range(3):
        await client.post("/analyst/login", json=bad)
    await login(client)
    r = await client.post("/analyst/login", json=bad)
    assert r.json()["attemptsLeft"] == 4


async def test_unknown_analyst_ids_look_like_real_ones(client):
    bad = {"analystId": "ZZ999999", "password": "wrong"}
    lefts = [(await client.post("/analyst/login", json=bad)).json() for _ in range(5)]
    assert lefts[:4] == [{"reason": "invalid", "attemptsLeft": n} for n in (4, 3, 2, 1)]
    assert lefts[4] == {"reason": "locked"}


async def test_audit_chain_detects_tampering(client):
    await open_voting(client)
    t = await terminal(client)
    await vote(client, t, BALLOTIA, "blue")
    await checkin(client, t, BALLOTIA)

    report = (await client.post("/audit/verify")).json()
    assert report["chain"]["intact"] is True
    total = report["chain"]["entriesChecked"]
    assert total >= 4
    assert any(e["type"] == "election_opened" for e in report["events"])

    # The database blocks changes.
    with pytest.raises(psycopg.errors.RaiseException):
        registry_sql("UPDATE audit_log SET detail = '{}' WHERE seq = 2")
    with pytest.raises(psycopg.errors.RaiseException):
        registry_sql("DELETE FROM audit_log WHERE seq = 2")

    # If an admin gets around that, the chain shows the change.
    with psycopg.connect(os.environ["REGISTRY_DATABASE_URL"]) as conn:
        conn.execute("SET session_replication_role = replica")  # turns off the triggers
        conn.execute("""UPDATE audit_log SET detail = jsonb_set(detail, '{message}', '"edited"') WHERE seq = 2""")

    report = (await client.get("/audit")).json()
    assert report["chain"]["intact"] is False
    assert report["chain"]["brokenAt"] == 2


async def test_reconciliation(client):
    await open_voting(client)
    t = await terminal(client)
    await vote(client, t, BALLOTIA, "red")
    await checkin(client, t, "9000000000025")  # checked in but never voted

    rows = {r["province"]: r for r in (await client.get("/audit")).json()["reconciliation"]}
    assert rows["Ballotia"] == {"province": "Ballotia", "votersMarked": 2, "ballots": 1, "tallySum": 1}
    assert rows["Votara"] == {"province": "Votara", "votersMarked": 0, "ballots": 0, "tallySum": 0}

    # Closing writes a checkpoint. The numbers match, so no alert.
    await client.post("/election/close")
    detail = registry_sql("SELECT detail FROM audit_log WHERE event_type = 'checkpoint'")[0][0]
    assert detail["alert"] is False


async def test_analytics_role_reads_aggregates_only(client):
    await open_voting(client)
    await vote(client, await terminal(client), BALLOTIA, "red")

    for db, allowed, writable_view, forbidden in (
        (REGISTRY_DB, "v_province_turnout", "v_audit_log", ("voter", "analyst", "terminal", "audit_log")),
        (BALLOT_DB, "v_tally", "v_tally", ("ballot", "tally")),
    ):
        url = _db_url(db, "dec_analytics", ANALYTICS_PASSWORD)
        with psycopg.connect(url) as conn:
            assert conn.execute(f"SELECT count(*) FROM {allowed}").fetchone()[0] > 0
        for table in forbidden:
            with psycopg.connect(url) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
                conn.execute(f"SELECT * FROM {table}")
        # Can't write, even through a view.
        with psycopg.connect(url) as conn, pytest.raises(psycopg.errors.InsufficientPrivilege):
            conn.execute(f"DELETE FROM {writable_view}")


async def test_rls_is_enabled_on_every_table(client):
    for db in (REGISTRY_DB, BALLOT_DB):
        with psycopg.connect(_db_url(db)) as conn:
            rows = conn.execute(
                "SELECT relname, relrowsecurity FROM pg_class "
                "WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'"
            ).fetchall()
        assert rows and all(rls for _, rls in rows), rows
