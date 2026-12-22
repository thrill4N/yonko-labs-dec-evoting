from __future__ import annotations

import hashlib
import hmac
import threading
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone

from app.application.audit_chain import GENESIS_PREV_HASH, compute_audit_hash
from app.domain.interfaces import (
    AnalystRepository,
    AuditRepository,
    BallotBoxRepository,
    ElectionStateRepository,
    EventPublisher,
    PasswordHasher,
    RateLimiter,
    SessionRepository,
    TerminalRepository,
    VoterRegistryRepository,
)
from app.domain.models import (
    AnalystRecord,
    AuditLogEntry,
    BallotCastStatus,
    CheckInStatus,
    ElectionState,
    ElectionStatus,
    PartyCode,
    PartyTallyCount,
    ProvinceBallotReconciliation,
    ProvinceCode,
    ProvinceVoterCounts,
)


class FakePasswordHasher(PasswordHasher):
    """Fast deterministic hasher for unit tests only (production uses Argon2id)."""

    def hash(self, plaintext: str) -> str:
        return f"fakehash${hashlib.sha256(plaintext.encode('utf-8')).hexdigest()}"

    def verify(self, stored_hash: str, plaintext: str) -> bool:
        return hmac.compare_digest(stored_hash, self.hash(plaintext))


class FakeRateLimiter(RateLimiter):
    def __init__(self, always_allow: bool = True) -> None:
        self._always_allow = always_allow

    def allow(self, key: str, limit: int, window_seconds: int = 60) -> bool:
        return self._always_allow


class FakeEventPublisher(EventPublisher):
    def __init__(self) -> None:
        self.notifications = 0

    def notify_totals_changed(self) -> None:
        self.notifications += 1


class InMemoryVoterRegistryRepo(VoterRegistryRepository):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._rows: dict[str, tuple[ProvinceCode, bool]] = {}

    def check_in_atomic(self, id_hmac: str, province: ProvinceCode) -> CheckInStatus:
        with self._lock:
            row = self._rows.get(id_hmac)
            if row is None:
                return CheckInStatus.NOT_REGISTERED
            voter_province, has_voted = row
            if voter_province != province:
                return CheckInStatus.WRONG_PROVINCE
            if has_voted:
                return CheckInStatus.ALREADY_VOTED
            self._rows[id_hmac] = (voter_province, True)
            return CheckInStatus.SUCCESS

    def get_province_counts(self) -> list[ProvinceVoterCounts]:
        with self._lock:
            counts: list[ProvinceVoterCounts] = []
            for p in ProvinceCode:
                matching = [v for v in self._rows.values() if v[0] == p]
                counts.append(
                    ProvinceVoterCounts(
                        province=p,
                        registered=len(matching),
                        voters_marked=sum(1 for _, voted in matching if voted),
                    )
                )
            return counts

    def fetch_existing_provinces(self, id_hmacs: Iterable[str]) -> dict[str, ProvinceCode]:
        with self._lock:
            return {h: self._rows[h][0] for h in id_hmacs if h in self._rows}

    def insert_voters_if_absent(self, records: list[tuple[str, ProvinceCode]]) -> int:
        with self._lock:
            inserted = 0
            for h, province in records:
                if h not in self._rows:
                    self._rows[h] = (province, False)
                    inserted += 1
            return inserted


class InMemoryTerminalRepo(TerminalRepository):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._terminals: dict[str, ProvinceCode] = {}

    def upsert_terminal_province(
        self,
        terminal_id: str,
        province: ProvinceCode,
        credential_hash: str,
    ) -> ProvinceCode | None:
        with self._lock:
            prev = self._terminals.get(terminal_id)
            self._terminals[terminal_id] = province
            return prev

    def get_terminal_province(self, terminal_id: str) -> ProvinceCode | None:
        with self._lock:
            return self._terminals.get(terminal_id)


class InMemoryAnalystRepo(AnalystRepository):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._rows: dict[str, AnalystRecord] = {}

    def find_by_id(self, analyst_id: str) -> AnalystRecord | None:
        with self._lock:
            return self._rows.get(analyst_id)

    def record_failed_attempt(
        self,
        analyst_id: str,
        max_attempts: int,
        lockout_minutes: int,
    ) -> tuple[int, bool]:
        with self._lock:
            rec = self._rows[analyst_id]
            attempts = rec.failed_attempts + 1
            locked_until = rec.locked_until
            if attempts >= max_attempts:
                locked_until = datetime.now(timezone.utc) + timedelta(minutes=lockout_minutes)
            self._rows[analyst_id] = AnalystRecord(
                analyst_id=rec.analyst_id,
                name=rec.name,
                surname=rec.surname,
                password_hash=rec.password_hash,
                failed_attempts=attempts,
                locked_until=locked_until,
                active=rec.active,
            )
            is_locked = attempts >= max_attempts or locked_until is not None
            return max(0, max_attempts - attempts), is_locked

    def reset_failures(self, analyst_id: str) -> None:
        with self._lock:
            rec = self._rows[analyst_id]
            self._rows[analyst_id] = AnalystRecord(
                analyst_id=rec.analyst_id,
                name=rec.name,
                surname=rec.surname,
                password_hash=rec.password_hash,
                failed_attempts=0,
                locked_until=None,
                active=rec.active,
            )

    def upsert_analyst(
        self,
        analyst_id: str,
        name: str,
        surname: str,
        password_hash: str,
    ) -> None:
        with self._lock:
            self._rows[analyst_id] = AnalystRecord(
                analyst_id=analyst_id,
                name=name,
                surname=surname,
                password_hash=password_hash,
                failed_attempts=0,
                locked_until=None,
                active=True,
            )


class InMemorySessionRepo(SessionRepository):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, tuple[str, datetime, bool]] = {}

    def create_session(self, session_id_hash: str, analyst_id: str, expires_at: datetime) -> None:
        with self._lock:
            self._sessions[session_id_hash] = (analyst_id, expires_at, False)

    def find_active_analyst_id(self, session_id_hash: str) -> str | None:
        with self._lock:
            row = self._sessions.get(session_id_hash)
            if not row:
                return None
            analyst_id, expires_at, revoked = row
            if revoked or expires_at <= datetime.now(timezone.utc):
                return None
            return analyst_id

    def revoke_session(self, session_id_hash: str) -> None:
        with self._lock:
            row = self._sessions.get(session_id_hash)
            if row:
                self._sessions[session_id_hash] = (row[0], row[1], True)


class InMemoryElectionStateRepo(ElectionStateRepository):
    def __init__(self, initial_status: ElectionStatus = ElectionStatus.NOT_OPEN) -> None:
        self._lock = threading.Lock()
        now = datetime.now(timezone.utc)
        self._state = ElectionState(
            status=initial_status,
            opened_at=now if initial_status in {ElectionStatus.OPEN, ElectionStatus.CLOSED} else None,
            closed_at=now if initial_status is ElectionStatus.CLOSED else None,
        )

    def get_state(self) -> ElectionState:
        with self._lock:
            return self._state

    def open_election(self) -> ElectionState | None:
        with self._lock:
            if self._state.status is not ElectionStatus.NOT_OPEN:
                return None
            self._state = ElectionState(
                status=ElectionStatus.OPEN,
                opened_at=datetime.now(timezone.utc),
                closed_at=None,
            )
            return self._state

    def close_election(self) -> ElectionState | None:
        with self._lock:
            if self._state.status is not ElectionStatus.OPEN:
                return None
            self._state = ElectionState(
                status=ElectionStatus.CLOSED,
                opened_at=self._state.opened_at,
                closed_at=datetime.now(timezone.utc),
            )
            return self._state


class InMemoryAuditRepo(AuditRepository):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.entries: list[AuditLogEntry] = []

    def append_event(self, event_type: str, detail: dict[str, object]) -> AuditLogEntry:
        with self._lock:
            prev_hash = self.entries[-1].entry_hash if self.entries else GENESIS_PREV_HASH
            entry_hash = compute_audit_hash(prev_hash, event_type, detail)
            entry = AuditLogEntry(
                seq=len(self.entries) + 1,
                event_type=event_type,
                detail=dict(detail),
                prev_hash=prev_hash,
                entry_hash=entry_hash,
                created_at=datetime.now(timezone.utc),
            )
            self.entries.append(entry)
            return entry

    def list_all(self) -> list[AuditLogEntry]:
        with self._lock:
            return list(self.entries)

    def list_recent(self, limit: int = 50) -> list[AuditLogEntry]:
        with self._lock:
            return list(reversed(self.entries[-limit:]))


class InMemoryBallotBoxRepo(BallotBoxRepository):
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._nonces: set[str] = set()
        self._ballots: list[tuple[ProvinceCode, PartyCode]] = []
        self._tallies: dict[tuple[ProvinceCode, PartyCode], int] = {
            (p, pt): 0 for p in ProvinceCode for pt in PartyCode
        }

    def cast_ballot_atomic(
        self,
        province: ProvinceCode,
        party: PartyCode,
        token_nonce: str,
    ) -> BallotCastStatus:
        with self._lock:
            if token_nonce in self._nonces:
                return BallotCastStatus.ALREADY_RECORDED
            self._nonces.add(token_nonce)
            self._ballots.append((province, party))
            self._tallies[(province, party)] += 1
            return BallotCastStatus.RECORDED

    def get_party_tallies(self) -> list[PartyTallyCount]:
        with self._lock:
            return [
                PartyTallyCount(province=p, party=pt, votes=self._tallies[(p, pt)])
                for p in ProvinceCode
                for pt in PartyCode
            ]

    def get_reconciliation_counts(self) -> list[ProvinceBallotReconciliation]:
        with self._lock:
            return [
                ProvinceBallotReconciliation(
                    province=p,
                    ballots=sum(1 for bp, _ in self._ballots if bp == p),
                    tally_sum=sum(self._tallies[(p, pt)] for pt in PartyCode),
                )
                for p in ProvinceCode
            ]

    def inject_discrepancy(self, province: ProvinceCode, party: PartyCode, delta: int) -> None:
        """Test helper simulating an out-of-band tally drift."""
        with self._lock:
            self._tallies[(province, party)] += delta
