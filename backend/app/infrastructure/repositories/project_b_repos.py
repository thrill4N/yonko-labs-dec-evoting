from __future__ import annotations

from typing import Any, cast

from app.domain.interfaces import BallotBoxRepository
from app.domain.models import (
    BallotCastStatus,
    PartyCode,
    PartyTallyCount,
    ProvinceBallotReconciliation,
    ProvinceCode,
)
from app.infrastructure.database.pools import DatabasePool


class PgBallotBoxRepository(BallotBoxRepository):
    """Project B ballot-box repository using plain parameterized Psycopg 3 SQL.

    Uses only the atomic cast_ballot_atomic() transaction and aggregate-only
    views; analysts never read individual ballot rows.
    """

    def __init__(self, pool: DatabasePool) -> None:
        self._pool = pool

    def cast_ballot_atomic(
        self,
        province: ProvinceCode,
        party: PartyCode,
        token_nonce: str,
    ) -> BallotCastStatus:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT cast_ballot_atomic(%s, %s, %s)",
                (province.value, party.value, token_nonce),
            )
            row = cur.fetchone()
            return BallotCastStatus(str(row[0])) if row else BallotCastStatus.RECORDED

    def get_party_tallies(self) -> list[PartyTallyCount]:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT province_code, party_code, votes
                  FROM v_ballot_box_party_tallies
                 ORDER BY province_code, party_code
                """
            )
            return [
                PartyTallyCount(
                    province=ProvinceCode(str(r[0])),
                    party=PartyCode(str(r[1])),
                    votes=int(cast(Any, r[2])),
                )
                for r in cur.fetchall()
            ]

    def get_reconciliation_counts(self) -> list[ProvinceBallotReconciliation]:
        with self._pool.connection() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT province_code, ballot_count, tally_sum
                  FROM v_ballot_box_reconciliation
                 ORDER BY province_code
                """
            )
            return [
                ProvinceBallotReconciliation(
                    province=ProvinceCode(str(r[0])),
                    ballots=int(cast(Any, r[1])),
                    tally_sum=int(cast(Any, r[2])),
                )
                for r in cur.fetchall()
            ]
