from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from app.application.audit_chain import coarsen_utc_timestamp
from app.domain.exceptions import RateLimitExceededError
from app.domain.interfaces import (
    AnalystRepository,
    AuditRepository,
    PasswordHasher,
    RateLimiter,
    SessionRepository,
)
from app.domain.models import AnalystId


def hash_session_token(raw_token: str) -> str:
    """Store only the SHA-256 digest of the opaque session identifier server-side."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


@dataclass(frozen=True, slots=True)
class LoginOutcome:
    ok: bool
    analyst_id: str | None = None
    session_token: str | None = None
    expires_at: datetime | None = None
    locked: bool = False
    attempts_left: int = 0


class AnalystAuthService:
    """Manages analyst Argon2id login, 5-failure lockout, and opaque server sessions."""

    def __init__(
        self,
        analyst_repo: AnalystRepository,
        session_repo: SessionRepository,
        audit_repo: AuditRepository,
        password_hasher: PasswordHasher,
        rate_limiter: RateLimiter,
        max_failed_attempts: int = 5,
        lockout_minutes: int = 15,
        session_ttl_seconds: int = 3600,
        rate_limit_per_min: int = 20,
    ) -> None:
        self._analyst_repo = analyst_repo
        self._session_repo = session_repo
        self._audit_repo = audit_repo
        self._password_hasher = password_hasher
        self._rate_limiter = rate_limiter
        self._max_failed_attempts = max_failed_attempts
        self._lockout_minutes = lockout_minutes
        self._session_ttl_seconds = session_ttl_seconds
        self._rate_limit_per_min = rate_limit_per_min
        # Precomputed dummy hash balances timing when an analyst ID does not exist.
        self._dummy_hash = password_hasher.hash(secrets.token_urlsafe(32))

    def login(self, raw_analyst_id: str, password: str, client_key: str) -> LoginOutcome:
        if not self._rate_limiter.allow(
            f"analyst_login:{client_key}", self._rate_limit_per_min, 60
        ):
            raise RateLimitExceededError()

        try:
            analyst_id = AnalystId(raw_analyst_id)
        except ValueError:
            self._password_hasher.verify(self._dummy_hash, password)
            return LoginOutcome(ok=False, attempts_left=self._max_failed_attempts - 1)

        record = self._analyst_repo.find_by_id(analyst_id.value)
        now = datetime.now(timezone.utc)

        if record is None or not record.active:
            self._password_hasher.verify(self._dummy_hash, password)
            return LoginOutcome(ok=False, attempts_left=self._max_failed_attempts - 1)

        if record.locked_until is not None and record.locked_until > now:
            return LoginOutcome(ok=False, locked=True, attempts_left=0)

        if not self._password_hasher.verify(record.password_hash, password):
            attempts_left, is_locked = self._analyst_repo.record_failed_attempt(
                analyst_id=record.analyst_id,
                max_attempts=self._max_failed_attempts,
                lockout_minutes=self._lockout_minutes,
            )
            if is_locked:
                self._audit_repo.append_event(
                    "analyst_locked",
                    {
                        "message": "Analyst account locked after 5 failed sign-ins",
                        "time": coarsen_utc_timestamp(now),
                    },
                )
            else:
                self._audit_repo.append_event(
                    "analyst_login_failed",
                    {"message": "Failed analyst sign-in attempt", "time": coarsen_utc_timestamp(now)},
                )
            return LoginOutcome(ok=False, locked=is_locked, attempts_left=attempts_left)

        self._analyst_repo.reset_failures(record.analyst_id)
        raw_session = secrets.token_urlsafe(32)
        expires_at = now + timedelta(seconds=self._session_ttl_seconds)
        self._session_repo.create_session(
            session_id_hash=hash_session_token(raw_session),
            analyst_id=record.analyst_id,
            expires_at=expires_at,
        )
        self._audit_repo.append_event(
            "analyst_login",
            {"message": "Analyst signed in", "time": coarsen_utc_timestamp(now)},
        )
        return LoginOutcome(
            ok=True,
            analyst_id=record.analyst_id,
            session_token=raw_session,
            expires_at=expires_at,
        )

    def get_active_analyst_id(self, raw_session_token: str | None) -> str | None:
        if not raw_session_token:
            return None
        return self._session_repo.find_active_analyst_id(hash_session_token(raw_session_token))

    def logout(self, raw_session_token: str | None) -> None:
        if raw_session_token:
            self._session_repo.revoke_session(hash_session_token(raw_session_token))
