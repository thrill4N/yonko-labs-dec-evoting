from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ProvinceName = Literal["Ballotia", "Liberia", "Votara", "Franchisia"]
PartyId = Literal["red", "blue", "gold", "green"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TerminalSetupRequest(StrictModel):
    province: ProvinceName
    pin: str = Field(min_length=4, max_length=32)


class TerminalSetupResponse(BaseModel):
    terminalToken: str


class CheckInRequest(StrictModel):
    # Kept strictly as string to preserve leading zeros (20 of 100 sample IDs).
    idNumber: str = Field(min_length=13, max_length=13, pattern=r"^\d{13}$")


class CheckInSuccessResponse(BaseModel):
    ballotToken: str
    expiresAt: str


class CheckInRejectedResponse(BaseModel):
    reason: Literal[
        "not_registered",
        "already_voted",
        "wrong_province",
        "voting_not_open",
        "voting_closed",
    ]


class ElectionStateDto(BaseModel):
    status: Literal["not_open", "open", "closed"]
    openedAt: str | None = None
    closedAt: str | None = None


class BallotCastRequest(StrictModel):
    ballotToken: str = Field(min_length=16, max_length=1024)
    party: PartyId


class BallotCastResponse(BaseModel):
    recorded: bool = True


class AnalystLoginRequest(StrictModel):
    analystId: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=256)


class AnalystResponse(BaseModel):
    analystId: str


class AnalystLoginInvalidResponse(BaseModel):
    reason: Literal["invalid"] = "invalid"
    attemptsLeft: int


class AnalystLoginLockedResponse(BaseModel):
    reason: Literal["locked"] = "locked"


class PartyVotesDto(BaseModel):
    party: PartyId
    votes: int


class ProvinceResultsDto(BaseModel):
    province: ProvinceName
    registered: int
    votesCast: int
    parties: list[PartyVotesDto]


class ResultsDto(BaseModel):
    provinces: list[ProvinceResultsDto]
    updatedAt: str


class FinalResultsDto(BaseModel):
    closedAt: str
    provinces: list[ProvinceResultsDto]


class ChainStatusDto(BaseModel):
    intact: bool
    entriesChecked: int
    checkedAt: str
    brokenAt: int | None = None


class ReconciliationDto(BaseModel):
    province: ProvinceName
    votersMarked: int
    ballots: int
    tallySum: int


class AuditEventDto(BaseModel):
    time: str
    type: str
    detail: str


class AuditReportDto(BaseModel):
    chain: ChainStatusDto
    reconciliation: list[ReconciliationDto]
    events: list[AuditEventDto]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    registryDb: bool
    ballotBoxDb: bool
