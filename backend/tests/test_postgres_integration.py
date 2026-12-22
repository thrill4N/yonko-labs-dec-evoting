from __future__ import annotations

import concurrent.futures
import os

import pytest

from app.domain.models import BallotCastStatus, CheckInStatus, ElectionStatus, PartyCode, ProvinceCode
from app.infrastructure.cryptography.hmac_service import HmacSha256Provider
from app.infrastructure.database.pools import DatabasePool
from app.infrastructure.repositories.project_a_repos import (
    PgAuditRepository,
    PgElectionStateRepository,
    PgVoterRegistryRepository,
)
from app.infrastructure.repositories.project_b_repos import PgBallotBoxRepository


@pytest.mark.postgres
def test_postgres_concurrent_checkin_and_ballot_replay() -> None:
    """Runs in GitHub Actions against two real PostgreSQL 16 service containers."""
    url_a = os.environ["PROJECT_A_DATABASE_URL"]
    url_b = os.environ["PROJECT_B_DATABASE_URL"]

    pool_a = DatabasePool("project_a", url_a, min_size=2, max_size=20)
    pool_b = DatabasePool("project_b", url_b, min_size=2, max_size=10)
    pool_a.open()
    pool_b.open()
    try:
        voter_repo = PgVoterRegistryRepository(pool_a)
        audit_repo = PgAuditRepository(pool_a)
        ballot_repo = PgBallotBoxRepository(pool_b)
        hmac_provider = HmacSha256Provider("p" * 64)

        test_hmac = hmac_provider.compute_voter_hmac("0999888777666")
        voter_repo.insert_voters_if_absent([(test_hmac, ProvinceCode.BAL)])

        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as ex:
            results = list(
                ex.map(
                    lambda _: voter_repo.check_in_atomic(test_hmac, ProvinceCode.BAL),
                    range(20),
                )
            )
        assert results.count(CheckInStatus.SUCCESS) == 1
        assert results.count(CheckInStatus.ALREADY_VOTED) == 19

        nonce = "ci_replay_nonce_1234567890"
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            cast_results = list(
                ex.map(
                    lambda _: ballot_repo.cast_ballot_atomic(
                        ProvinceCode.BAL, PartyCode.RED, nonce
                    ),
                    range(6),
                )
            )
        assert cast_results.count(BallotCastStatus.RECORDED) == 1
        assert cast_results.count(BallotCastStatus.ALREADY_RECORDED) == 5

        entry = audit_repo.append_event("ballot_checkpoint", {"message": "CI checkpoint"})
        assert entry.seq >= 1

        election_repo = PgElectionStateRepository(pool_a)
        assert election_repo.get_state().status is ElectionStatus.NOT_OPEN
        opened = election_repo.open_election()
        assert opened is not None and opened.status is ElectionStatus.OPEN
        assert election_repo.open_election() is None
        closed = election_repo.close_election()
        assert closed is not None and closed.status is ElectionStatus.CLOSED
        assert election_repo.close_election() is None
        assert election_repo.open_election() is None
    finally:
        pool_a.close()
        pool_b.close()
