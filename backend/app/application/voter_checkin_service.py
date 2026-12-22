from __future__ import annotations

from dataclasses import dataclass

from app.application.audit_chain import coarsen_utc_timestamp
from app.domain.exceptions import (
    RateLimitExceededError,
    TerminalUnauthorizedError,
    ValidationDomainError,
)
from app.domain.interfaces import (
    AuditRepository,
    BallotTokenProvider,
    ElectionStateRepository,
    HmacProvider,
    RateLimiter,
    TerminalRepository,
    VoterRegistryRepository,
)
from app.domain.models import (
    CheckInStatus,
    ElectionStatus,
    IssuedToken,
    TerminalClaims,
    VoterId,
)


@dataclass(frozen=True, slots=True)
class CheckInOutcome:
    status: CheckInStatus
    issued_token: IssuedToken | None = None


class VoterCheckInService:
    """Executes voter eligibility verification and atomic single-vote check-in.

    Enforces the terminal's authoritative province from Project A rather than
    trusting any client-supplied province field.
    """

    def __init__(
        self,
        voter_repo: VoterRegistryRepository,
        terminal_repo: TerminalRepository,
        election_state_repo: ElectionStateRepository,
        audit_repo: AuditRepository,
        hmac_provider: HmacProvider,
        ballot_token_provider: BallotTokenProvider,
        rate_limiter: RateLimiter,
        max_attempts_per_min: int = 30,
    ) -> None:
        self._voter_repo = voter_repo
        self._terminal_repo = terminal_repo
        self._election_state_repo = election_state_repo
        self._audit_repo = audit_repo
        self._hmac_provider = hmac_provider
        self._ballot_token_provider = ballot_token_provider
        self._rate_limiter = rate_limiter
        self._max_attempts_per_min = max_attempts_per_min

    def check_in(
        self,
        terminal: TerminalClaims,
        raw_id_number: str,
        client_key: str,
    ) -> CheckInOutcome:
        if not self._rate_limiter.allow(
            f"checkin:{client_key}:{terminal.terminal_id}", self._max_attempts_per_min, 60
        ):
            raise RateLimitExceededError()

        try:
            voter_id = VoterId(raw_id_number)
        except ValueError as exc:
            raise ValidationDomainError("Enter all 13 digits of your ID number.") from exc

        # Authoritative province comes from Project A, not from the request or token alone.
        active_province = self._terminal_repo.get_terminal_province(terminal.terminal_id)
        if active_province is None:
            raise TerminalUnauthorizedError()

        # Server-side enforcement of the election-wide switch before checking or marking voters.
        election_state = self._election_state_repo.get_state()
        if election_state.status is ElectionStatus.NOT_OPEN:
            return CheckInOutcome(status=CheckInStatus.VOTING_NOT_OPEN)
        if election_state.status is ElectionStatus.CLOSED:
            return CheckInOutcome(status=CheckInStatus.VOTING_CLOSED)

        # Compute keyed HMAC-SHA256 using the exact same provider used during CSV import.
        id_hmac = self._hmac_provider.compute_voter_hmac(voter_id.value)

        # Single atomic guarded UPDATE in Project A prevents concurrent double check-in.
        status = self._voter_repo.check_in_atomic(id_hmac=id_hmac, province=active_province)

        if status is not CheckInStatus.SUCCESS:
            # Sanitized rejection audit: NEVER record raw ID or HMAC value.
            self._audit_repo.append_event(
                "checkin_rejected",
                {
                    "province": active_province.value,
                    "reason": status.value,
                    "time": coarsen_utc_timestamp(),
                },
            )
            return CheckInOutcome(status=status)

        issued = self._ballot_token_provider.issue(province=active_province)
        return CheckInOutcome(status=CheckInStatus.SUCCESS, issued_token=issued)
