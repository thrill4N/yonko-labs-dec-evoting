"""Request bodies. Extra or wrongly typed fields are refused."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

PROVINCES: tuple[str, ...] = ("Ballotia", "Liberia", "Votara", "Franchisia")
PARTIES: tuple[str, ...] = ("red", "blue", "gold", "green")

Province = Literal["Ballotia", "Liberia", "Votara", "Franchisia"]
Party = Literal["red", "blue", "gold", "green"]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class TerminalSetupIn(StrictModel):
    province: Province
    pin: str = Field(pattern=r"^\d{4,8}$")


class CheckInIn(StrictModel):
    # Text, not a number, so IDs starting with 0 keep their zero.
    idNumber: str = Field(pattern=r"^\d{13}$")


class BallotIn(StrictModel):
    ballotToken: str = Field(min_length=20, max_length=512)
    party: Party


class LostTokenIn(StrictModel):
    """Empty on purpose: we only record the terminal's province and the time."""


class AnalystLoginIn(StrictModel):
    analystId: str = Field(pattern=r"^[A-Za-z0-9]{8}$")
    password: str = Field(min_length=1, max_length=256)
