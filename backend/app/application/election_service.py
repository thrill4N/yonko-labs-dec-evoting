from __future__ import annotations

from app.application.audit_chain import coarsen_utc_timestamp
from app.domain.exceptions import InvalidElectionTransitionError
from app.domain.interfaces import AuditRepository, ElectionStateRepository
from app.domain.models import ElectionState


class ElectionService:
    """Manages the single election-wide lifecycle switch (not_open -> open -> closed).

    Transitions are enforced atomically in Project A and appended to the
    hash-chained audit log. Closing is irreversible so voting cannot reopen.
    """

    def __init__(
        self,
        election_state_repo: ElectionStateRepository,
        audit_repo: AuditRepository,
    ) -> None:
        self._election_state_repo = election_state_repo
        self._audit_repo = audit_repo

    def get_state(self) -> ElectionState:
        return self._election_state_repo.get_state()

    def open_election(self) -> ElectionState:
        updated = self._election_state_repo.open_election()
        if updated is None:
            raise InvalidElectionTransitionError("Voting cannot be opened right now.")
        self._audit_repo.append_event(
            "election_opened",
            {
                "message": "Voting opened at all stations",
                "time": coarsen_utc_timestamp(updated.opened_at),
            },
        )
        return updated

    def close_election(self) -> ElectionState:
        updated = self._election_state_repo.close_election()
        if updated is None:
            raise InvalidElectionTransitionError("Voting can only be closed while it is open.")
        self._audit_repo.append_event(
            "election_closed",
            {
                "message": "Voting closed at all stations",
                "time": coarsen_utc_timestamp(updated.closed_at),
            },
        )
        return updated
