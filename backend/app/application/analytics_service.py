from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone

from app.domain.interfaces import BallotBoxRepository, VoterRegistryRepository
from app.domain.models import PartyCode, ProvinceCode


@dataclass(frozen=True, slots=True)
class PartyAggregate:
    party: PartyCode
    votes: int


@dataclass(frozen=True, slots=True)
class ProvinceAggregate:
    province: ProvinceCode
    registered: int
    votes_cast: int
    parties: list[PartyAggregate]


@dataclass(frozen=True, slots=True)
class ResultsSnapshot:
    provinces: list[ProvinceAggregate]
    updated_at: datetime


class AnalyticsService:
    """Combines aggregate-only counts from Project A and Project B in memory.

    Never joins individual rows across databases; only province-level totals
    leave either database repository.
    """

    def __init__(
        self,
        voter_repo: VoterRegistryRepository,
        ballot_repo: BallotBoxRepository,
    ) -> None:
        self._voter_repo = voter_repo
        self._ballot_repo = ballot_repo

    def get_results(self) -> ResultsSnapshot:
        voter_counts = {row.province: row for row in self._voter_repo.get_province_counts()}
        tally_rows = self._ballot_repo.get_party_tallies()

        by_province: dict[ProvinceCode, dict[PartyCode, int]] = {
            p: {party: 0 for party in PartyCode} for p in ProvinceCode
        }
        for row in tally_rows:
            by_province[row.province][row.party] = row.votes

        provinces: list[ProvinceAggregate] = []
        for code in ProvinceCode:
            parties_map = by_province[code]
            party_list = [PartyAggregate(party=party, votes=parties_map[party]) for party in PartyCode]
            total_votes = sum(item.votes for item in party_list)
            reg_info = voter_counts.get(code)
            provinces.append(
                ProvinceAggregate(
                    province=code,
                    registered=reg_info.registered if reg_info else 0,
                    votes_cast=total_votes,
                    parties=party_list,
                )
            )

        return ResultsSnapshot(provinces=provinces, updated_at=datetime.now(timezone.utc))
