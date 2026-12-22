from __future__ import annotations

import hmac
from dataclasses import dataclass

from fastapi import Depends, Header, Request

from app.application.analyst_auth_service import AnalystAuthService
from app.application.analytics_service import AnalyticsService
from app.application.audit_service import AuditService
from app.application.ballot_service import BallotService
from app.application.election_service import ElectionService
from app.application.terminal_service import TerminalService
from app.application.voter_checkin_service import VoterCheckInService
from app.config.settings import Settings
from app.domain.exceptions import (
    AuthenticationError,
    CsrfValidationError,
    TerminalUnauthorizedError,
)
from app.domain.interfaces import TerminalTokenProvider
from app.domain.models import TerminalClaims
from app.infrastructure.cryptography.ballot_token_service import (
    SignedBallotTokenProvider,
    SignedTerminalTokenProvider,
)
from app.infrastructure.cryptography.hmac_service import HmacSha256Provider
from app.infrastructure.cryptography.password_hasher import Argon2PasswordHasher
from app.infrastructure.database.pools import DatabasePool
from app.infrastructure.event_publisher.sse_broker import SseEventBroker
from app.infrastructure.repositories.project_a_repos import (
    PgAnalystRepository,
    PgAuditRepository,
    PgElectionStateRepository,
    PgSessionRepository,
    PgTerminalRepository,
    PgVoterRegistryRepository,
)
from app.infrastructure.repositories.project_b_repos import PgBallotBoxRepository
from app.infrastructure.security.rate_limiter import SlidingWindowRateLimiter


@dataclass(slots=True)
class AppContainer:
    """Explicit composition root wiring both database pools and OOP services."""

    settings: Settings
    project_a_pool: DatabasePool
    project_b_pool: DatabasePool
    sse_broker: SseEventBroker
    terminal_tokens: TerminalTokenProvider
    terminal_service: TerminalService
    checkin_service: VoterCheckInService
    ballot_service: BallotService
    election_service: ElectionService
    analyst_auth_service: AnalystAuthService
    analytics_service: AnalyticsService
    audit_service: AuditService


def build_container(settings: Settings) -> AppContainer:
    project_a_pool = DatabasePool(
        name="project_a",
        conninfo=settings.project_a_database_url,
        min_size=settings.db_pool_min_size,
        max_size=settings.db_pool_max_size,
        statement_timeout_ms=settings.db_statement_timeout_ms,
    )
    project_b_pool = DatabasePool(
        name="project_b",
        conninfo=settings.project_b_database_url,
        min_size=settings.db_pool_min_size,
        max_size=settings.db_pool_max_size,
        statement_timeout_ms=settings.db_statement_timeout_ms,
    )

    voter_repo = PgVoterRegistryRepository(project_a_pool)
    terminal_repo = PgTerminalRepository(project_a_pool)
    election_state_repo = PgElectionStateRepository(project_a_pool)
    analyst_repo = PgAnalystRepository(project_a_pool)
    session_repo = PgSessionRepository(project_a_pool)
    audit_repo = PgAuditRepository(project_a_pool)
    ballot_repo = PgBallotBoxRepository(project_b_pool)

    hmac_provider = HmacSha256Provider(settings.voter_hmac_key)
    ballot_tokens = SignedBallotTokenProvider(
        settings.ballot_token_signing_key,
        ttl_seconds=settings.ballot_token_ttl_seconds,
    )
    terminal_tokens = SignedTerminalTokenProvider(
        settings.terminal_token_signing_key,
        ttl_seconds=settings.terminal_token_ttl_seconds,
    )
    password_hasher = Argon2PasswordHasher()
    rate_limiter = SlidingWindowRateLimiter()
    sse_broker = SseEventBroker(batch_interval_seconds=settings.sse_batch_interval_seconds)

    return AppContainer(
        settings=settings,
        project_a_pool=project_a_pool,
        project_b_pool=project_b_pool,
        sse_broker=sse_broker,
        terminal_tokens=terminal_tokens,
        terminal_service=TerminalService(
            terminal_repo=terminal_repo,
            audit_repo=audit_repo,
            password_hasher=password_hasher,
            token_provider=terminal_tokens,
            rate_limiter=rate_limiter,
            official_pin_hash=settings.official_pin_hash,
            max_attempts_per_min=settings.rate_limit_terminal_per_min,
        ),
        checkin_service=VoterCheckInService(
            voter_repo=voter_repo,
            terminal_repo=terminal_repo,
            election_state_repo=election_state_repo,
            audit_repo=audit_repo,
            hmac_provider=hmac_provider,
            ballot_token_provider=ballot_tokens,
            rate_limiter=rate_limiter,
            max_attempts_per_min=settings.rate_limit_checkin_per_min,
        ),
        ballot_service=BallotService(
            ballot_repo=ballot_repo,
            audit_repo=audit_repo,
            token_provider=ballot_tokens,
            event_publisher=sse_broker,
        ),
        election_service=ElectionService(
            election_state_repo=election_state_repo,
            audit_repo=audit_repo,
        ),
        analyst_auth_service=AnalystAuthService(
            analyst_repo=analyst_repo,
            session_repo=session_repo,
            audit_repo=audit_repo,
            password_hasher=password_hasher,
            rate_limiter=rate_limiter,
            max_failed_attempts=settings.analyst_max_failed_attempts,
            lockout_minutes=settings.analyst_lockout_minutes,
            session_ttl_seconds=settings.analyst_session_ttl_seconds,
            rate_limit_per_min=settings.rate_limit_login_per_min,
        ),
        analytics_service=AnalyticsService(voter_repo=voter_repo, ballot_repo=ballot_repo),
        audit_service=AuditService(
            audit_repo=audit_repo,
            voter_repo=voter_repo,
            ballot_repo=ballot_repo,
        ),
    )


def get_container(request: Request) -> AppContainer:
    return request.app.state.container  # type: ignore[no-any-return]


def require_terminal(
    authorization: str | None = Header(default=None),
    container: AppContainer = Depends(get_container),
) -> TerminalClaims:
    if not authorization or not authorization.startswith("Bearer "):
        raise TerminalUnauthorizedError()
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise TerminalUnauthorizedError()
    return container.terminal_tokens.verify(token)


def require_analyst(
    request: Request,
    container: AppContainer = Depends(get_container),
) -> str:
    raw_cookie = request.cookies.get(container.settings.session_cookie_name)
    analyst_id = container.analyst_auth_service.get_active_analyst_id(raw_cookie)
    if analyst_id is None:
        raise AuthenticationError()
    return analyst_id


def require_csrf(
    request: Request,
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
    container: AppContainer = Depends(get_container),
) -> None:
    """Double-submit CSRF check for cookie-authenticated state-changing endpoints."""
    csrf_cookie = request.cookies.get(container.settings.csrf_cookie_name)
    if not csrf_cookie or not x_csrf_token:
        raise CsrfValidationError()
    if not hmac.compare_digest(csrf_cookie, x_csrf_token):
        raise CsrfValidationError()


def get_client_key(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"
