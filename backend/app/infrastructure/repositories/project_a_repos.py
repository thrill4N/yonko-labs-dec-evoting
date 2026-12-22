from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime
from typing import Any, cast

from psycopg.types.json import Jsonb

from app.application.audit_chain import GENESIS_PREV_HASH, compute_audit_hash
from app.domain.exceptions import ImportConflictError
from app.domain.interfaces import (
    AnalystRepository,
    AuditRepository,
    ElectionStateRepository,
    SessionRepository,
    TerminalRepository,
    VoterRegistryRepository,
)
from app.domain.models import (
    AnalystRecord,
    AuditLogEntry,
    CheckInStatus,
    ElectionState,
    ElectionStatus,
    ProvinceCode,
    ProvinceVoterCounts,
)
from app.infrastructure.database.pools import DatabasePool

# Fixed advisory lock key ensures concurrent audit appends form a single strict linear chain.
_AUDIT_CHAIN_LOCK_ID = 9_417_203


class PgVoterRegistryRepository(VoterRegistryRepository):
    """Project A voter registry queries using plain parameterized Psycopg 3 SQL."""

    _IMPORT_BATCH_SIZE = 500

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def check_in_atomic(self, id_hmac: str, province: ProvinceCode) -> CheckInStatus:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT checkin_voter_atomic(%s, %s)", (id_hmac, province.value))
            row = cur.fetchone()
            return CheckInStatus(str(row[0])) if row else CheckInStatus.NOT_REGISTERED

    def get_province_counts(self) -> list[ProvinceVoterCounts]:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT province_code, registered_count, voters_marked
                  FROM v_registry_province_counts
                 ORDER BY province_code
                """
            )
            return [
                ProvinceVoterCounts(
                    province=ProvinceCode(str(r[0])),
                    registered=int(cast(Any, r[1])),
                    voters_marked=int(cast(Any, r[2])),
                )
                for r in cur.fetchall()
            ]

    def fetch_existing_provinces(self, id_hmacs: Iterable[str]) -> dict[str, ProvinceCode]:
        hmac_list = list(id_hmacs)
        if not hmac_list:
            return {}
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT id_hmac, province_code FROM voter WHERE id_hmac = ANY(%s)",
                (hmac_list,),
            )
            return {str(r[0]): ProvinceCode(str(r[1])) for r in cur.fetchall()}

    def insert_voters_if_absent(self, records: list[tuple[str, ProvinceCode]]) -> int:
        if not records:
            return 0
        inserted = 0
        hmacs = [id_hmac for id_hmac, _ in records]
        with self._pool.connection() as conn, conn.cursor() as cur:
            for offset in range(0, len(records), self._IMPORT_BATCH_SIZE):
                batch = records[offset : offset + self._IMPORT_BATCH_SIZE]
                cur.execute(
                    """
                    INSERT INTO voter (id_hmac, province_code, has_voted)
                    SELECT input.id_hmac, input.province_code, FALSE
                      FROM UNNEST(%s::text[], %s::text[])
                           AS input(id_hmac, province_code)
                    ON CONFLICT (id_hmac) DO NOTHING
                    RETURNING id_hmac
                    """,
                    (
                        [id_hmac for id_hmac, _ in batch],
                        [province.value for _, province in batch],
                    ),
                )
                inserted += len(cur.fetchall())

            cur.execute(
                "SELECT id_hmac, province_code FROM voter WHERE id_hmac = ANY(%s)",
                (hmacs,),
            )
            current = {str(row[0]): ProvinceCode(str(row[1])) for row in cur.fetchall()}
            if any(current.get(id_hmac) != province for id_hmac, province in records):
                raise ImportConflictError(
                    "Import halted: a concurrent import assigned a voter to a different province."
                )
            return inserted


class PgTerminalRepository(TerminalRepository):
    """Project A terminal configuration queries."""

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def upsert_terminal_province(
        self,
        terminal_id: str,
        province: ProvinceCode,
        credential_hash: str,
    ) -> ProvinceCode | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT province_code FROM terminal WHERE terminal_id = %s FOR UPDATE",
                (terminal_id,),
            )
            existing = cur.fetchone()
            previous = ProvinceCode(str(existing[0])) if existing else None

            cur.execute(
                """
                INSERT INTO terminal (terminal_id, province_code, credential_hash, active)
                VALUES (%s, %s, %s, TRUE)
                ON CONFLICT (terminal_id) DO UPDATE
                    SET province_code = EXCLUDED.province_code,
                        credential_hash = EXCLUDED.credential_hash,
                        active = TRUE
                """,
                (terminal_id, province.value, credential_hash),
            )
            return previous

    def get_terminal_province(self, terminal_id: str) -> ProvinceCode | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT province_code FROM terminal WHERE terminal_id = %s AND active = TRUE",
                (terminal_id,),
            )
            row = cur.fetchone()
            return ProvinceCode(str(row[0])) if row else None


class PgAnalystRepository(AnalystRepository):
    """Project A analyst account management and atomic lockout enforcement."""

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def find_by_id(self, analyst_id: str) -> AnalystRecord | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT analyst_id, name, surname, password_hash,
                       failed_attempts, locked_until, active
                  FROM analyst
                 WHERE analyst_id = %s
                """,
                (analyst_id,),
            )
            row = cur.fetchone()
            if row is None:
                return None
            return AnalystRecord(
                analyst_id=str(row[0]).strip(),
                name=str(row[1]),
                surname=str(row[2]),
                password_hash=str(row[3]),
                failed_attempts=int(cast(Any, row[4])),
                locked_until=cast(datetime | None, row[5]),
                active=bool(row[6]),
            )

    def record_failed_attempt(
        self,
        analyst_id: str,
        max_attempts: int,
        lockout_minutes: int,
    ) -> tuple[int, bool]:
        # Single atomic UPDATE prevents concurrent guesses from bypassing the 5-attempt cap.
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE analyst
                   SET failed_attempts = failed_attempts + 1,
                       locked_until = CASE
                           WHEN failed_attempts + 1 >= %s
                               THEN NOW() + (%s * INTERVAL '1 minute')
                           ELSE locked_until
                       END
                 WHERE analyst_id = %s
                RETURNING failed_attempts, locked_until
                """,
                (max_attempts, lockout_minutes, analyst_id),
            )
            row = cur.fetchone()
            if row is None:
                return max_attempts - 1, False
            attempts = int(cast(Any, row[0]))
            locked_until = cast(datetime | None, row[1])
            is_locked = attempts >= max_attempts or locked_until is not None
            return max(0, max_attempts - attempts), is_locked

    def reset_failures(self, analyst_id: str) -> None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE analyst
                   SET failed_attempts = 0,
                       locked_until = NULL
                 WHERE analyst_id = %s
                """,
                (analyst_id,),
            )

    def upsert_analyst(
        self,
        analyst_id: str,
        name: str,
        surname: str,
        password_hash: str,
    ) -> None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO analyst (analyst_id, name, surname, password_hash, failed_attempts, active)
                VALUES (%s, %s, %s, %s, 0, TRUE)
                ON CONFLICT (analyst_id) DO UPDATE
                    SET name = EXCLUDED.name,
                        surname = EXCLUDED.surname,
                        password_hash = EXCLUDED.password_hash,
                        active = TRUE
                """,
                (analyst_id, name, surname, password_hash),
            )


class PgSessionRepository(SessionRepository):
    """Project A server-side opaque analyst sessions (stores SHA-256 hash only)."""

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def create_session(self, session_id_hash: str, analyst_id: str, expires_at: datetime) -> None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO analyst_session (session_id_hash, analyst_id, expires_at)
                VALUES (%s, %s, %s)
                """,
                (session_id_hash, analyst_id, expires_at),
            )

    def find_active_analyst_id(self, session_id_hash: str) -> str | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT analyst_id
                  FROM analyst_session
                 WHERE session_id_hash = %s
                   AND revoked_at IS NULL
                   AND expires_at > NOW()
                """,
                (session_id_hash,),
            )
            row = cur.fetchone()
            return str(row[0]).strip() if row else None

    def revoke_session(self, session_id_hash: str) -> None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE analyst_session
                   SET revoked_at = NOW()
                 WHERE session_id_hash = %s
                   AND revoked_at IS NULL
                """,
                (session_id_hash,),
            )


class PgElectionStateRepository(ElectionStateRepository):
    """Project A singleton election-state table with guarded atomic transitions."""

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def get_state(self) -> ElectionState:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT status, opened_at, closed_at FROM election_state WHERE id = 1")
            row = cur.fetchone()
            if row is None:
                return ElectionState(status=ElectionStatus.NOT_OPEN, opened_at=None, closed_at=None)
            return ElectionState(
                status=ElectionStatus(str(row[0])),
                opened_at=cast(datetime | None, row[1]),
                closed_at=cast(datetime | None, row[2]),
            )

    def open_election(self) -> ElectionState | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE election_state
                   SET status = 'open',
                       opened_at = NOW(),
                       closed_at = NULL
                 WHERE id = 1
                   AND status = 'not_open'
                RETURNING status, opened_at, closed_at
                """
            )
            row = cur.fetchone()
            if row is None:
                return None
            return ElectionState(
                status=ElectionStatus(str(row[0])),
                opened_at=cast(datetime | None, row[1]),
                closed_at=cast(datetime | None, row[2]),
            )

    def close_election(self) -> ElectionState | None:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE election_state
                   SET status = 'closed',
                       closed_at = NOW()
                 WHERE id = 1
                   AND status = 'open'
                RETURNING status, opened_at, closed_at
                """
            )
            row = cur.fetchone()
            if row is None:
                return None
            return ElectionState(
                status=ElectionStatus(str(row[0])),
                opened_at=cast(datetime | None, row[1]),
                closed_at=cast(datetime | None, row[2]),
            )


class PgAuditRepository(AuditRepository):
    """Project A append-only hash-chained audit log repository."""

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def append_event(self, event_type: str, detail: dict[str, object]) -> AuditLogEntry:
        # Transaction-scoped advisory lock serializes chain appends so concurrent
        # writes cannot fork prev_hash.
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (_AUDIT_CHAIN_LOCK_ID,))
            cur.execute("SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1")
            last = cur.fetchone()
            prev_hash = str(last[0]) if last else GENESIS_PREV_HASH
            entry_hash = compute_audit_hash(prev_hash, event_type, detail)

            cur.execute(
                """
                INSERT INTO audit_log (event_type, detail, prev_hash, hash)
                VALUES (%s, %s, %s, %s)
                RETURNING seq, created_at
                """,
                (event_type, Jsonb(detail), prev_hash, entry_hash),
            )
            inserted = cur.fetchone()
            assert inserted is not None
            return AuditLogEntry(
                seq=int(cast(Any, inserted[0])),
                event_type=event_type,
                detail=detail,
                prev_hash=prev_hash,
                entry_hash=entry_hash,
                created_at=cast(datetime, inserted[1]),
            )

    def list_all(self) -> list[AuditLogEntry]:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT seq, event_type, detail, prev_hash, hash, created_at
                  FROM audit_log
                 ORDER BY seq ASC
                """
            )
            return [self._map_row(r) for r in cur.fetchall()]

    def list_recent(self, limit: int = 50) -> list[AuditLogEntry]:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT seq, event_type, detail, prev_hash, hash, created_at
                  FROM audit_log
                 ORDER BY seq DESC
                 LIMIT %s
                """,
                (limit,),
            )
            return [self._map_row(r) for r in cur.fetchall()]

    @staticmethod
    def _map_row(row: tuple[object, ...]) -> AuditLogEntry:
        raw_detail = row[2]
        detail = dict(raw_detail) if isinstance(raw_detail, dict) else {}
        return AuditLogEntry(
            seq=int(cast(Any, row[0])),
            event_type=str(row[1]),
            detail=detail,
            prev_hash=str(row[3]),
            entry_hash=str(row[4]),
            created_at=cast(datetime, row[5]),
        )
