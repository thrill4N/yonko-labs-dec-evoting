"""Tests for check-in, casting votes, ballot tokens and opening/closing voting."""

from __future__ import annotations

import asyncio
import base64
import json
import time

from app import crypto

from .conftest import ballot_sql, registry_sql
from .helpers import (
    BALLOTIA,
    BALLOTIA_ZERO,
    LIBERIA_ZERO,
    UNREGISTERED,
    checkin,
    login,
    open_voting,
    terminal,
    vote,
)


def voters_marked() -> int:
    return registry_sql("SELECT count(*) FROM voter WHERE has_voted")[0][0]


async def test_health(client):
    r = await client.get("/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True, "databases": {"registry": "ok", "ballot": "ok"}}


async def test_terminal_setup_needs_the_official_pin(client):
    r = await client.post("/terminal/setup", json={"province": "Votara", "pin": "9999"})
    assert r.status_code == 401
    assert r.json()["detail"]
    events = registry_sql("SELECT event_type FROM audit_log ORDER BY seq")
    assert events == [("terminal_setup_failed",)]
    await terminal(client, "Votara")
    assert registry_sql("SELECT event_type FROM audit_log ORDER BY seq")[-1] == ("terminal_setup",)


async def test_full_vote_reaches_the_tally(client):
    await open_voting(client)
    t = await terminal(client)
    await vote(client, t, BALLOTIA, "green")

    assert voters_marked() == 1
    assert ballot_sql("SELECT province_code, party_code FROM ballot") == [("Ballotia", "green")]
    assert ballot_sql("SELECT votes FROM tally WHERE province_code='Ballotia' AND party_code='green'") == [(1,)]

    await asyncio.sleep(0.3)  # wait for the dashboard update
    results = (await client.get("/results")).json()
    ballotia = next(p for p in results["provinces"] if p["province"] == "Ballotia")
    assert ballotia["registered"] == 25
    assert ballotia["votesCast"] == 1
    assert {"party": "green", "votes": 1} in ballotia["parties"]


async def test_ids_with_leading_zeros_can_vote(client):
    await open_voting(client)
    await vote(client, await terminal(client, "Ballotia"), BALLOTIA_ZERO, "red")
    await vote(client, await terminal(client, "Liberia"), LIBERIA_ZERO, "blue")
    assert voters_marked() == 2


async def test_rejections_give_a_reason_and_save_nothing(client):
    await open_voting(client)
    t = await terminal(client, "Ballotia")

    r = await checkin(client, t, UNREGISTERED)
    assert (r.status_code, r.json()) == (403, {"reason": "not_registered"})

    r = await checkin(client, t, LIBERIA_ZERO)  # registered in Liberia
    assert (r.status_code, r.json()) == (403, {"reason": "wrong_province"})

    assert voters_marked() == 0
    assert ballot_sql("SELECT count(*) FROM ballot") == [(0,)]

    await vote(client, t, BALLOTIA, "gold")
    r = await checkin(client, t, BALLOTIA)
    assert (r.status_code, r.json()) == (409, {"reason": "already_voted"})
    assert voters_marked() == 1


async def test_twenty_simultaneous_checkins_for_one_id_succeed_once(client):
    await open_voting(client)
    t = await terminal(client)
    responses = await asyncio.gather(*(checkin(client, t, BALLOTIA) for _ in range(20)))
    codes = sorted(r.status_code for r in responses)
    assert codes == [200] + [409] * 19
    assert all(r.json() == {"reason": "already_voted"} for r in responses if r.status_code == 409)
    assert voters_marked() == 1


async def test_resending_a_ballot_is_safe(client):
    """Sending the same ballot many times saves it only once."""
    await open_voting(client)
    t = await terminal(client)
    token = (await checkin(client, t, BALLOTIA)).json()["ballotToken"]
    body = {"ballotToken": token, "party": "red"}

    responses = await asyncio.gather(*(client.post("/ballots", json=body, headers=t) for _ in range(10)))
    assert sorted(r.status_code for r in responses) == [200] * 9 + [201]
    assert ballot_sql("SELECT count(*) FROM ballot") == [(1,)]
    assert ballot_sql("SELECT sum(votes) FROM tally") == [(1,)]


async def test_a_spent_token_cannot_be_reused_for_another_party(client):
    await open_voting(client)
    t = await terminal(client)
    token = await vote(client, t, BALLOTIA, "red")
    r = await client.post("/ballots", json={"ballotToken": token, "party": "blue"}, headers=t)
    assert (r.status_code, r.json()) == (409, {"reason": "token_used"})
    assert ballot_sql("SELECT party_code FROM ballot") == [("red",)]


async def test_altered_tokens_are_rejected(client):
    await open_voting(client)
    t = await terminal(client)
    token = (await checkin(client, t, BALLOTIA)).json()["ballotToken"]
    body_b64, sig = token.split(".")

    # Change the province inside the token.
    body = json.loads(base64.urlsafe_b64decode(body_b64 + "=="))
    body["p"] = "Ballotia "
    forged_body = base64.urlsafe_b64encode(json.dumps(body).encode()).rstrip(b"=").decode()
    # Change one letter of the signature.
    flipped_sig = ("A" if sig[0] != "A" else "B") + sig[1:]

    for bad in (f"{forged_body}.{sig}", f"{body_b64}.{flipped_sig}", token + "x", "not.a.token.at.all.really"):
        r = await client.post("/ballots", json={"ballotToken": bad, "party": "red"}, headers=t)
        assert r.status_code == 403, bad
    assert ballot_sql("SELECT count(*) FROM ballot") == [(0,)]


async def test_expired_tokens_are_rejected(client, monkeypatch):
    await open_voting(client)
    t = await terminal(client)
    real_time = time.time
    token = (await checkin(client, t, BALLOTIA)).json()["ballotToken"]

    monkeypatch.setattr(crypto.time, "time", lambda: real_time() + 3600)
    r = await client.post("/ballots", json={"ballotToken": token, "party": "red"}, headers=t)
    assert (r.status_code, r.json()) == (410, {"reason": "token_expired"})
    assert ballot_sql("SELECT count(*) FROM ballot") == [(0,)]


async def test_token_from_another_province_terminal_is_rejected(client):
    await open_voting(client)
    ballotia = await terminal(client, "Ballotia")
    votara = await terminal(client, "Votara")
    token = (await checkin(client, ballotia, BALLOTIA)).json()["ballotToken"]
    r = await client.post("/ballots", json={"ballotToken": token, "party": "red"}, headers=votara)
    assert r.status_code == 403


async def test_election_switch(client):
    t = await terminal(client)
    r = await checkin(client, t, BALLOTIA)
    assert (r.status_code, r.json()) == (409, {"reason": "voting_not_open"})
    assert (await client.get("/results/final")).status_code == 403

    await open_voting(client)
    assert (await client.post("/election/open")).status_code == 409  # only once

    token = (await checkin(client, t, BALLOTIA)).json()["ballotToken"]
    r = await client.post("/election/close")
    assert r.status_code == 200 and r.json()["status"] == "closed" and r.json()["closedAt"]

    # A ballot started before closing can still be cast.
    r = await client.post("/ballots", json={"ballotToken": token, "party": "gold"}, headers=t)
    assert r.status_code == 201

    r = await checkin(client, t, BALLOTIA_ZERO)
    assert (r.status_code, r.json()) == (409, {"reason": "voting_closed"})
    assert (await client.post("/election/open")).status_code == 409  # closed cannot be reopened

    final = await client.get("/results/final")
    assert final.status_code == 200
    ballotia = next(p for p in final.json()["provinces"] if p["province"] == "Ballotia")
    assert ballotia["votesCast"] == 1 and final.json()["closedAt"]

    status = (await client.get("/election/status")).json()
    assert status["status"] == "closed"


async def test_lost_token_is_logged_by_province_only(client):
    await open_voting(client)
    t = await terminal(client, "Franchisia")
    r = await client.post("/audit/lost-token", json={}, headers=t)
    assert r.status_code == 204
    detail = registry_sql("SELECT detail FROM audit_log WHERE event_type = 'lost_token'")[0][0]
    assert detail == {"message": "Ballot token lost in Franchisia", "province": "Franchisia"}


async def test_bad_input_is_refused_without_echoing_it(client):
    await open_voting(client)
    t = await terminal(client)
    for bad in ({"idNumber": "90000000000"}, {"idNumber": 9000000000021}, {"idNumber": BALLOTIA, "x": 1}):
        r = await client.post("/checkin", json=bad, headers=t)
        assert r.status_code == 422
        assert BALLOTIA not in r.text and "90000000000" not in r.text
    r = await client.post("/ballots", json={"ballotToken": "x" * 40, "party": "purple"}, headers=t)
    assert r.status_code == 422


async def test_audit_log_never_links_voters_to_ballots(client):
    await open_voting(client)
    t = await terminal(client)
    token = await vote(client, t, BALLOTIA, "green")
    await checkin(client, t, BALLOTIA)  # rejected: already voted
    await checkin(client, t, UNREGISTERED)  # rejected: not registered
    await client.post("/audit/lost-token", json={}, headers=t)

    nonce = crypto.verify_ballot_token(token).nonce
    forbidden = [BALLOTIA, UNREGISTERED, crypto.hash_voter_id(BALLOTIA), nonce, "green", "Green"]
    log_text = json.dumps(registry_sql("SELECT event_type, detail::text FROM audit_log"))
    for secret in forbidden:
        assert secret not in log_text

    # The ballot table has no voter data and no time column.
    columns = {r[0] for r in ballot_sql(
        "SELECT column_name FROM information_schema.columns WHERE table_name = 'ballot'")}
    assert columns == {"ballot_id", "province_code", "party_code", "token_nonce"}


async def test_raw_ids_are_never_stored(client):
    stored = registry_sql("SELECT id_hmac FROM voter")
    assert len(stored) == 100
    assert all(len(h) == 64 and not h.isdigit() for (h,) in stored)
    assert (crypto.hash_voter_id(BALLOTIA_ZERO),) in stored


async def test_analyst_cannot_check_in_without_terminal(client):
    await open_voting(client)  # the client is now signed in as an analyst
    r = await client.post("/checkin", json={"idNumber": BALLOTIA})
    assert r.status_code == 401
    assert voters_marked() == 0


async def test_terminal_token_cannot_open_analyst_routes(client):
    t = await terminal(client)
    for method, path in (("GET", "/results"), ("GET", "/audit"), ("POST", "/audit/verify"),
                         ("POST", "/election/open"), ("GET", "/analyst/me"), ("GET", "/results/stream")):
        r = await client.request(method, path, headers=t)
        assert r.status_code == 401, path
    # Not even when sent as the cookie.
    client.cookies.set("dec_analyst", t["Authorization"].split()[1])
    assert (await client.get("/results")).status_code == 401

    # The analyst cookie also cannot be used as a terminal token.
    client.cookies.clear()
    await login(client)
    cookie = client.cookies.get("dec_analyst")
    r = await client.post("/checkin", json={"idNumber": BALLOTIA}, headers={"Authorization": f"Bearer {cookie}"})
    assert r.status_code == 401
