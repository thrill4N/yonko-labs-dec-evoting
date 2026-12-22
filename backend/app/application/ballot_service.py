from __future__ import annotations

from app.application.audit_chain import coarsen_utc_timestamp
from app.domain.exceptions import BallotProvinceMismatchError
from app.domain.interfaces import (
    AuditRepository,
    BallotBoxRepository,
    BallotTokenProvider,
    EventPublisher,
)
from app.domain.models import BallotCastStatus, PartyCode, TerminalClaims


class BallotService:
    """Verifies anonymous ballot tokens and commits votes to Project B atomically.

    Never reads or writes Project A during ballot submission, preserving the
    physical privacy separation between voter identity and ballot choice.
    """

    def __init__(
        self,
        ballot_repo: BallotBoxRepository,
        audit_repo: AuditRepository,
        token_provider: BallotTokenProvider,
        event_publisher: EventPublisher,
    ) -> None:
        self._ballot_repo = ballot_repo
        self._audit_repo = audit_repo
        self._token_provider = token_provider
        self._event_publisher = event_publisher

    def cast_ballot(
        self, ballot_token: str, party: PartyCode, terminal: TerminalClaims
    ) -> BallotCastStatus:
        # Strictly validates HMAC signature, expiry, nonce presence, and province claim.
        claims = self._token_provider.verify(ballot_token)
        if claims.province != terminal.province:
            raise BallotProvinceMismatchError()

        # Single atomic Project B transaction: INSERT ballot (UNIQUE nonce) + UPDATE tally.
        # On network retry after commit, returns ALREADY_RECORDED without double-counting.
        outcome = self._ballot_repo.cast_ballot_atomic(
            province=claims.province,
            party=party,
            token_nonce=claims.nonce,
        )

        # Publish aggregate refresh notification ONLY after commit succeeded.
        if outcome is BallotCastStatus.RECORDED:
            self._event_publisher.notify_totals_changed()

        return outcome

    def report_lost_token(self, terminal: TerminalClaims) -> None:
        # FR-2.6: log province and coarsened time only — never voter ID, HMAC, or nonce.
        self._audit_repo.append_event(
            "lost_token",
            {
                "message": f"Ballot token lost in {terminal.province.display_name}",
                "province": terminal.province.value,
                "time": coarsen_utc_timestamp(),
            },
        )
