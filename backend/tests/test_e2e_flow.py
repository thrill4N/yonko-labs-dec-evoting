from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.dependencies import AppContainer
from app.api.exception_handlers import register_exception_handlers
from app.api.routes import router
from app.application.analyst_auth_service import AnalystAuthService
from app.application.analytics_service import AnalyticsService
from app.application.audit_service import AuditService
from app.application.ballot_service import BallotService
from app.application.election_service import ElectionService
from app.application.terminal_service import TerminalService
from app.application.voter_checkin_service import VoterCheckInService
from app.config.settings import Settings
from app.domain.models import ProvinceCode
from app.infrastructure.cryptography.ballot_token_service import (
    SignedBallotTokenProvider,
    SignedTerminalTokenProvider,
)
from app.infrastructure.cryptography.hmac_service import HmacSha256Provider
from app.infrastructure.event_publisher.sse_broker import SseEventBroker
from tests.fakes import (
    FakePasswordHasher,
    FakeRateLimiter,
    InMemoryAnalystRepo,
    InMemoryAuditRepo,
    InMemoryBallotBoxRepo,
    InMemoryElectionStateRepo,
    InMemorySessionRepo,
    InMemoryTerminalRepo,
    InMemoryVoterRegistryRepo,
)


def _build_test_client() -> tuple[TestClient, InMemoryVoterRegistryRepo, HmacSha256Provider]:
    hasher = FakePasswordHasher()
    settings = Settings(
        project_a_database_url="postgresql://a:a@db-a:5432/registry",
        project_b_database_url="postgresql://b:b@db-b:5432/ballots",
        voter_hmac_key="a" * 64,
        ballot_token_signing_key="b" * 64,
        terminal_token_signing_key="c" * 64,
        official_pin_hash=hasher.hash("1234"),
        cookie_secure=False,
    )
    voter_repo = InMemoryVoterRegistryRepo()
    terminal_repo = InMemoryTerminalRepo()
    election_repo = InMemoryElectionStateRepo()
    analyst_repo = InMemoryAnalystRepo()
    session_repo = InMemorySessionRepo()
    audit_repo = InMemoryAuditRepo()
    ballot_repo = InMemoryBallotBoxRepo()
    hmac_provider = HmacSha256Provider(settings.voter_hmac_key)
    ballot_tokens = SignedBallotTokenProvider(settings.ballot_token_signing_key)
    terminal_tokens = SignedTerminalTokenProvider(settings.terminal_token_signing_key)
    rate_limiter = FakeRateLimiter()
    broker = SseEventBroker(batch_interval_seconds=0.1)

    analyst_repo.upsert_analyst("AN4829K1", "Demo", "Analyst", hasher.hash("demo-pass"))

    class _FakePool:
        def ping(self) -> bool:
            return True

    container = AppContainer(
        settings=settings,
        project_a_pool=_FakePool(),  # type: ignore[arg-type]
        project_b_pool=_FakePool(),  # type: ignore[arg-type]
        sse_broker=broker,
        terminal_tokens=terminal_tokens,
        terminal_service=TerminalService(
            terminal_repo, audit_repo, hasher, terminal_tokens, rate_limiter, hasher.hash("1234")
        ),
        checkin_service=VoterCheckInService(
            voter_repo,
            terminal_repo,
            election_repo,
            audit_repo,
            hmac_provider,
            ballot_tokens,
            rate_limiter,
        ),
        ballot_service=BallotService(ballot_repo, audit_repo, ballot_tokens, broker),
        election_service=ElectionService(election_repo, audit_repo),
        analyst_auth_service=AnalystAuthService(
            analyst_repo, session_repo, audit_repo, hasher, rate_limiter
        ),
        analytics_service=AnalyticsService(voter_repo, ballot_repo),
        audit_service=AuditService(audit_repo, voter_repo, ballot_repo),
    )

    app = FastAPI()
    app.state.container = container
    register_exception_handlers(app)
    app.include_router(router)
    return TestClient(app), voter_repo, hmac_provider


def test_full_frontend_backend_contract_flow() -> None:
    client, voter_repo, hmac_provider = _build_test_client()
    voter_id = "0123456789012"
    voter_id_2 = "0123456789013"
    voter_repo.insert_voters_if_absent(
        [
            (hmac_provider.compute_voter_hmac(voter_id), ProvinceCode.BAL),
            (hmac_provider.compute_voter_hmac(voter_id_2), ProvinceCode.BAL),
        ]
    )

    # 0. Election starts not_open; final results are withheld until closed.
    status_init = client.get("/api/election/status")
    assert status_init.status_code == 200
    assert status_init.json()["status"] == "not_open"
    assert client.get("/api/results/final").status_code == 403

    # 1. Terminal setup
    assert client.post("/api/terminal/setup", json={"province": "Ballotia", "pin": "0000"}).status_code == 401
    setup = client.post("/api/terminal/setup", json={"province": "Ballotia", "pin": "1234"})
    assert setup.status_code == 200
    terminal_headers = {"Authorization": f"Bearer {setup.json()['terminalToken']}"}

    # 2. Voter cannot access analyst routes or open/close the election
    assert client.get("/api/results", headers=terminal_headers).status_code == 401
    assert client.post("/api/election/open", headers=terminal_headers).status_code == 401

    # Check-in before voting opens returns 409 voting_not_open
    not_open_checkin = client.post(
        "/api/checkin", json={"idNumber": voter_id}, headers=terminal_headers
    )
    assert not_open_checkin.status_code == 409
    assert not_open_checkin.json() == {"reason": "voting_not_open"}

    # 3. Analyst login sets HttpOnly session cookie + JS-readable CSRF cookie
    login = client.post("/api/analyst/login", json={"analystId": "AN4829K1", "password": "demo-pass"})
    assert login.status_code == 200
    assert login.json() == {"analystId": "AN4829K1"}
    csrf_token = client.cookies.get("dec_csrf")
    assert csrf_token
    csrf_headers = {"X-CSRF-Token": csrf_token}

    # Open election requires CSRF
    assert client.post("/api/election/open").status_code == 403
    opened = client.post("/api/election/open", headers=csrf_headers)
    assert opened.status_code == 200
    assert opened.json()["status"] == "open"
    assert opened.json()["openedAt"] is not None
    assert client.get("/api/results/final").status_code == 403

    # 4. Check-in (leading zero preserved) + ballot cast + idempotent retry
    checkin = client.post("/api/checkin", json={"idNumber": voter_id}, headers=terminal_headers)
    assert checkin.status_code == 200
    ballot_token = checkin.json()["ballotToken"]
    assert "expiresAt" in checkin.json()

    cast_1 = client.post(
        "/api/ballots", json={"ballotToken": ballot_token, "party": "green"}, headers=terminal_headers
    )
    assert cast_1.status_code == 200
    cast_retry = client.post(
        "/api/ballots", json={"ballotToken": ballot_token, "party": "green"}, headers=terminal_headers
    )
    assert cast_retry.status_code == 200

    # Issue a second valid token before closing to verify in-flight ballots still finish
    checkin_2 = client.post("/api/checkin", json={"idNumber": voter_id_2}, headers=terminal_headers)
    assert checkin_2.status_code == 200
    ballot_token_2 = checkin_2.json()["ballotToken"]

    # Duplicate check-in is rejected with reason matching Voter Portal contract
    dup = client.post("/api/checkin", json={"idNumber": voter_id}, headers=terminal_headers)
    assert dup.status_code == 409
    assert dup.json() == {"reason": "already_voted"}

    # Lost token audit returns 204
    assert client.post("/api/audit/lost-token", json={}, headers=terminal_headers).status_code == 204

    # 5. Results match analyst-dashboard DTO shape
    results = client.get("/api/results")
    assert results.status_code == 200
    body = results.json()
    bal = next(p for p in body["provinces"] if p["province"] == "Ballotia")
    assert bal["registered"] == 2
    assert bal["votesCast"] == 1
    assert next(x for x in bal["parties"] if x["party"] == "green")["votes"] == 1

    # 6. Close election requires CSRF, is final, stops new check-ins, and honors pre-close tokens
    assert client.post("/api/election/close").status_code == 403
    closed = client.post("/api/election/close", headers=csrf_headers)
    assert closed.status_code == 200
    assert closed.json()["status"] == "closed"
    assert closed.json()["closedAt"] is not None
    assert client.post("/api/election/open", headers=csrf_headers).status_code == 409

    after_close_checkin = client.post(
        "/api/checkin", json={"idNumber": "0999999999999"}, headers=terminal_headers
    )
    assert after_close_checkin.status_code == 409
    assert after_close_checkin.json() == {"reason": "voting_closed"}

    cast_2 = client.post(
        "/api/ballots", json={"ballotToken": ballot_token_2, "party": "red"}, headers=terminal_headers
    )
    assert cast_2.status_code == 200

    # 7. Final results are now public and include the in-flight ballot cast after close
    final_res = client.get("/api/results/final")
    assert final_res.status_code == 200
    final_bal = next(p for p in final_res.json()["provinces"] if p["province"] == "Ballotia")
    assert final_bal["votesCast"] == 2
    assert "closedAt" in final_res.json()

    # 8. CSRF header is enforced on audit verify and audit records lifecycle events
    assert client.post("/api/audit/verify").status_code == 403
    verified = client.post("/api/audit/verify", headers=csrf_headers)
    assert verified.status_code == 200
    assert verified.json()["chain"]["intact"] is True
    event_types = {ev["type"] for ev in verified.json()["events"]}
    assert {"election_opened", "election_closed"}.issubset(event_types)

    # 9. Logout requires CSRF and revokes session
    assert client.post("/api/analyst/logout").status_code == 403
    assert client.post("/api/analyst/logout", headers=csrf_headers).status_code == 204
    assert client.get("/api/analyst/me").status_code == 401
