from __future__ import annotations

import secrets

from app.application.audit_chain import coarsen_utc_timestamp
from app.domain.exceptions import InvalidPinError, RateLimitExceededError
from app.domain.interfaces import (
    AuditRepository,
    PasswordHasher,
    RateLimiter,
    TerminalRepository,
    TerminalTokenProvider,
)
from app.domain.models import IssuedToken, ProvinceCode


class TerminalService:
    """Handles polling-terminal province setup authorized by the official PIN."""

    def __init__(
        self,
        terminal_repo: TerminalRepository,
        audit_repo: AuditRepository,
        password_hasher: PasswordHasher,
        token_provider: TerminalTokenProvider,
        rate_limiter: RateLimiter,
        official_pin_hash: str,
        max_attempts_per_min: int = 15,
    ) -> None:
        self._terminal_repo = terminal_repo
        self._audit_repo = audit_repo
        self._password_hasher = password_hasher
        self._token_provider = token_provider
        self._rate_limiter = rate_limiter
        self._official_pin_hash = official_pin_hash
        self._max_attempts_per_min = max_attempts_per_min

    def setup_terminal(
        self,
        province: ProvinceCode,
        pin: str,
        client_key: str,
    ) -> IssuedToken:
        if not self._rate_limiter.allow(
            f"terminal_setup:{client_key}", self._max_attempts_per_min, 60
        ):
            raise RateLimitExceededError()

        if not self._password_hasher.verify(self._official_pin_hash, pin):
            raise InvalidPinError()

        # Assign a fresh unique terminal identity and hash a random credential secret.
        # The raw PIN is never stored or logged.
        terminal_id = f"TERM-{province.value}-{secrets.token_hex(4).upper()}"
        credential_hash = self._password_hasher.hash(secrets.token_urlsafe(32))
        previous = self._terminal_repo.upsert_terminal_province(
            terminal_id=terminal_id,
            province=province,
            credential_hash=credential_hash,
        )

        # Every province setup/change is appended to Project A's audit chain.
        detail: dict[str, object] = {
            "message": f"Terminal set to {province.display_name}",
            "province": province.value,
            "previousProvince": previous.value if previous else None,
            "time": coarsen_utc_timestamp(),
        }
        self._audit_repo.append_event("terminal_setup", detail)

        return self._token_provider.issue(terminal_id=terminal_id, province=province)
