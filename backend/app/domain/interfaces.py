from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Iterable
from datetime import datetime

from app.domain.models import (
    AnalystRecord,
    AuditLogEntry,
    BallotCastStatus,
    BallotTokenClaims,
    CheckInStatus,
    ElectionState,
    IssuedToken,
    PartyCode,
    PartyTallyCount,
    ProvinceBallotReconciliation,
    ProvinceCode,
    ProvinceVoterCounts,
    TerminalClaims,
)


class HmacProvider(ABC):
    """Keyed HMAC-SHA256 provider shared by offline import and live check-in."""

    @abstractmethod
    def compute_voter_hmac(self, voter_id_text: str) -> str:
        """Compute lowercase hex HMAC-SHA256 for a validated 13-digit ID string."""


class BallotTokenProvider(ABC):
    """Issues and strictly verifies anonymous province-bound ballot tokens."""

    @abstractmethod
    def issue(self, province: ProvinceCode) -> IssuedToken:
        """Issue a short-lived signed token containing only nonce, province, iat, exp."""

    @abstractmethod
    def verify(self, token: str) -> BallotTokenClaims:
        """Verify signature, algorithm, claims, and expiry."""


class TerminalTokenProvider(ABC):
    """Issues and verifies polling-terminal session tokens."""

    @abstractmethod
    def issue(self, terminal_id: str, province: ProvinceCode) -> IssuedToken:
        """Issue a signed credential bound to one terminal and province."""

    @abstractmethod
    def verify(self, token: str) -> TerminalClaims:
        """Verify signature, claims, and expiry."""


class PasswordHasher(ABC):
    """Argon2id password and official-PIN hashing contract."""

    @abstractmethod
    def hash(self, plaintext: str) -> str:
        """Return an Argon2id encoded hash string."""

    @abstractmethod
    def verify(self, stored_hash: str, plaintext: str) -> bool:
        """Constant-time verification against an encoded Argon2id hash."""


class VoterRegistryRepository(ABC):
    """Project A voter-registry data access contract."""

    @abstractmethod
    def check_in_atomic(self, id_hmac: str, province: ProvinceCode) -> CheckInStatus:
        """Atomically verify eligibility and mark has_voted=TRUE once."""

    @abstractmethod
    def get_province_counts(self) -> list[ProvinceVoterCounts]:
        """Return aggregate registered and voted counts per province (no HMACs)."""

    @abstractmethod
    def fetch_existing_provinces(self, id_hmacs: Iterable[str]) -> dict[str, ProvinceCode]:
        """Look up existing HMAC -> province assignments for idempotent import checks."""

    @abstractmethod
    def insert_voters_if_absent(self, records: list[tuple[str, ProvinceCode]]) -> int:
        """Insert new voters inside one transaction without modifying existing rows."""


class TerminalRepository(ABC):
    """Project A terminal registry data access contract."""

    @abstractmethod
    def upsert_terminal_province(
        self,
        terminal_id: str,
        province: ProvinceCode,
        credential_hash: str,
    ) -> ProvinceCode | None:
        """Set or update a terminal's province; returns previous province if it existed."""

    @abstractmethod
    def get_terminal_province(self, terminal_id: str) -> ProvinceCode | None:
        """Return the active terminal's current assigned province from Project A."""


class AnalystRepository(ABC):
    """Project A analyst account & atomic lockout data access contract."""

    @abstractmethod
    def find_by_id(self, analyst_id: str) -> AnalystRecord | None:
        """Fetch an analyst record by 8-character ID."""

    @abstractmethod
    def record_failed_attempt(
        self,
        analyst_id: str,
        max_attempts: int,
        lockout_minutes: int,
    ) -> tuple[int, bool]:
        """Atomically increment failure counter and lock account at threshold.

        Returns (attempts_left, is_locked).
        """

    @abstractmethod
    def reset_failures(self, analyst_id: str) -> None:
        """Clear failed_attempts and locked_until after successful authentication."""

    @abstractmethod
    def upsert_analyst(
        self,
        analyst_id: str,
        name: str,
        surname: str,
        password_hash: str,
    ) -> None:
        """Insert or update an analyst account using an Argon2id password hash."""


class SessionRepository(ABC):
    """Project A server-side opaque session storage (stores SHA-256 hash only)."""

    @abstractmethod
    def create_session(self, session_id_hash: str, analyst_id: str, expires_at: datetime) -> None:
        """Persist a hashed opaque session ID."""

    @abstractmethod
    def find_active_analyst_id(self, session_id_hash: str) -> str | None:
        """Return analyst_id if the session exists, is unrevoked, and unexpired."""

    @abstractmethod
    def revoke_session(self, session_id_hash: str) -> None:
        """Mark a session revoked on logout."""


class ElectionStateRepository(ABC):
    """Project A election-wide lifecycle switch (not_open -> open -> closed)."""

    @abstractmethod
    def get_state(self) -> ElectionState:
        """Return the current election status and timestamps."""

    @abstractmethod
    def open_election(self) -> ElectionState | None:
        """Atomically transition not_open -> open; return None if already opened or closed."""

    @abstractmethod
    def close_election(self) -> ElectionState | None:
        """Atomically transition open -> closed; return None if not currently open."""


class AuditRepository(ABC):
    """Project A append-only hash-chained audit log contract."""

    @abstractmethod
    def append_event(self, event_type: str, detail: dict[str, object]) -> AuditLogEntry:
        """Serialize chain appends with a transaction lock and store the chained hash."""

    @abstractmethod
    def list_all(self) -> list[AuditLogEntry]:
        """Return all audit entries ordered by seq ASC for chain verification."""

    @abstractmethod
    def list_recent(self, limit: int = 50) -> list[AuditLogEntry]:
        """Return the most recent audit entries ordered by seq DESC."""


class BallotBoxRepository(ABC):
    """Project B ballot-box data access contract (never holds voter identity)."""

    @abstractmethod
    def cast_ballot_atomic(
        self,
        province: ProvinceCode,
        party: PartyCode,
        token_nonce: str,
    ) -> BallotCastStatus:
        """Insert anonymous ballot and increment tally inside one DB transaction."""

    @abstractmethod
    def get_party_tallies(self) -> list[PartyTallyCount]:
        """Read aggregate tallies per province and party only."""

    @abstractmethod
    def get_reconciliation_counts(self) -> list[ProvinceBallotReconciliation]:
        """Read aggregate ballot counts and tally sums per province only."""


class EventPublisher(ABC):
    """One-way live dashboard refresh publisher (SSE broker)."""

    @abstractmethod
    def notify_totals_changed(self) -> None:
        """Schedule a debounced aggregate refresh signal for connected analysts."""


class RateLimiter(ABC):
    """Bounded per-key rate limiter interface."""

    @abstractmethod
    def allow(self, key: str, limit: int, window_seconds: int = 60) -> bool:
        """Return True if the request is within the allowed quota."""
