from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime
from enum import Enum

_VOTER_ID_RE = re.compile(r"^\d{13}$")
_ANALYST_ID_RE = re.compile(r"^[A-Za-z0-9]{8}$")
_PROVINCE_ALIAS_MAP: dict[str, ProvinceCode] = {}


class ProvinceCode(str, Enum):
    """Canonical province codes stored in both Project A and Project B."""

    BAL = "BAL"
    LIB = "LIB"
    VOT = "VOT"
    FRA = "FRA"

    @property
    def display_name(self) -> str:
        return {
            ProvinceCode.BAL: "Ballotia",
            ProvinceCode.LIB: "Liberia",
            ProvinceCode.VOT: "Votara",
            ProvinceCode.FRA: "Franchisia",
        }[self]

    @classmethod
    def from_input(cls, raw: str) -> ProvinceCode:
        """Resolve a province name or code using an explicit allow-list."""
        cleaned = raw.strip().casefold()
        if not cleaned or cleaned not in _PROVINCE_ALIAS_MAP:
            raise ValueError("Unsupported province name or code.")
        return _PROVINCE_ALIAS_MAP[cleaned]


_PROVINCE_ALIAS_MAP.update(
    {
        "bal": ProvinceCode.BAL,
        "ballotia": ProvinceCode.BAL,
        "lib": ProvinceCode.LIB,
        "liberia": ProvinceCode.LIB,
        "vot": ProvinceCode.VOT,
        "votara": ProvinceCode.VOT,
        "fra": ProvinceCode.FRA,
        "franchisia": ProvinceCode.FRA,
    }
)


class PartyCode(str, Enum):
    """Official party codes matching the cloned frontends and Project B seed."""

    RED = "red"
    BLUE = "blue"
    GOLD = "gold"
    GREEN = "green"

    @property
    def display_name(self) -> str:
        return {
            PartyCode.RED: "The Red Party",
            PartyCode.BLUE: "The Blue Party",
            PartyCode.GOLD: "The Gold Party",
            PartyCode.GREEN: "The Green Party",
        }[self]


class CheckInStatus(str, Enum):
    SUCCESS = "success"
    NOT_REGISTERED = "not_registered"
    ALREADY_VOTED = "already_voted"
    WRONG_PROVINCE = "wrong_province"
    VOTING_NOT_OPEN = "voting_not_open"
    VOTING_CLOSED = "voting_closed"


class ElectionStatus(str, Enum):
    NOT_OPEN = "not_open"
    OPEN = "open"
    CLOSED = "closed"


@dataclass(frozen=True, slots=True)
class ElectionState:
    status: ElectionStatus
    opened_at: datetime | None
    closed_at: datetime | None


class BallotCastStatus(str, Enum):
    RECORDED = "recorded"
    ALREADY_RECORDED = "already_recorded"


@dataclass(frozen=True, slots=True)
class VoterId:
    """Validated 13-digit voter identifier kept strictly as text.

    Never converted to int/float so leading zeroes (20 of the 100 sample IDs)
    remain intact through validation and HMAC-SHA256 hashing.
    """

    value: str

    def __post_init__(self) -> None:
        if not isinstance(self.value, str) or not _VOTER_ID_RE.fullmatch(self.value):
            raise ValueError("Voter ID must be exactly 13 decimal digits as text.")

    def __repr__(self) -> str:
        return "VoterId([REDACTED])"

    def __str__(self) -> str:
        return "[REDACTED]"


@dataclass(frozen=True, slots=True)
class AnalystId:
    """8-character alphanumeric analyst identifier (normalized to uppercase)."""

    value: str

    def __post_init__(self) -> None:
        if not isinstance(self.value, str):
            raise ValueError("Analyst ID must be an 8-character alphanumeric string.")
        normalized = self.value.strip().upper()
        if not _ANALYST_ID_RE.fullmatch(normalized):
            raise ValueError("Analyst ID must be exactly 8 alphanumeric characters.")
        object.__setattr__(self, "value", normalized)


@dataclass(frozen=True, slots=True)
class TerminalClaims:
    terminal_id: str
    province: ProvinceCode
    iat: int
    exp: int


@dataclass(frozen=True, slots=True)
class BallotTokenClaims:
    """Anonymous ballot authorization claims.

    Contains NO voter ID, NO voter HMAC, NO terminal ID, and NO analyst ID.
    """

    nonce: str
    province: ProvinceCode
    iat: int
    exp: int

    def __repr__(self) -> str:
        return f"BallotTokenClaims(province={self.province.value}, nonce=[REDACTED])"


@dataclass(frozen=True, slots=True)
class IssuedToken:
    token: str
    expires_at: datetime


@dataclass(frozen=True, slots=True)
class AnalystRecord:
    analyst_id: str
    name: str
    surname: str
    password_hash: str
    failed_attempts: int
    locked_until: datetime | None
    active: bool


@dataclass(frozen=True, slots=True)
class ProvinceVoterCounts:
    province: ProvinceCode
    registered: int
    voters_marked: int


@dataclass(frozen=True, slots=True)
class PartyTallyCount:
    province: ProvinceCode
    party: PartyCode
    votes: int


@dataclass(frozen=True, slots=True)
class ProvinceBallotReconciliation:
    province: ProvinceCode
    ballots: int
    tally_sum: int


@dataclass(frozen=True, slots=True)
class ReconciliationRow:
    province: ProvinceCode
    registered: int
    voters_marked: int
    ballots: int
    tally_sum: int

    @property
    def is_consistent(self) -> bool:
        return (
            self.ballots == self.tally_sum
            and self.ballots <= self.voters_marked
            and self.voters_marked == self.ballots
        )

    @property
    def discrepancy_category(self) -> str | None:
        if self.ballots != self.tally_sum:
            return "ballot_tally_mismatch"
        if self.ballots > self.voters_marked:
            return "ballots_exceed_checkins"
        if self.voters_marked > self.ballots:
            return "unreconciled_checkins"
        return None


@dataclass(frozen=True, slots=True)
class AuditLogEntry:
    seq: int
    event_type: str
    detail: dict[str, object]
    prev_hash: str
    entry_hash: str
    created_at: datetime


@dataclass(frozen=True, slots=True)
class ChainVerificationResult:
    intact: bool
    entries_checked: int
    checked_at: datetime
    broken_at: int | None = None
