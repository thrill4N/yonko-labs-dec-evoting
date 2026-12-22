"""Database connection pools. The voters and ballots databases are never used in one transaction."""

from __future__ import annotations

from dataclasses import dataclass

from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from .config import Settings


@dataclass
class Pools:
    registry: AsyncConnectionPool  # voters database
    ballot: AsyncConnectionPool  # ballots database
    registry_ro: AsyncConnectionPool  # voters database, read-only
    ballot_ro: AsyncConnectionPool  # ballots database, read-only

    async def open(self) -> None:
        for pool in self._all():
            await pool.open(wait=True, timeout=30)

    async def close(self) -> None:
        for pool in self._all():
            await pool.close()

    def _all(self) -> list[AsyncConnectionPool]:
        return [self.registry, self.ballot, self.registry_ro, self.ballot_ro]


def _pool(url: str, name: str, max_size: int) -> AsyncConnectionPool:
    return AsyncConnectionPool(
        url,
        name=name,
        min_size=1,
        max_size=max_size,
        open=False,
        kwargs={"row_factory": dict_row, "autocommit": False},
    )


def create_pools(settings: Settings) -> Pools:
    return Pools(
        registry=_pool(settings.registry_database_url, "registry", 20),
        ballot=_pool(settings.ballot_database_url, "ballot", 20),
        registry_ro=_pool(settings.registry_analytics_url, "registry_ro", 5),
        ballot_ro=_pool(settings.ballot_analytics_url, "ballot_ro", 5),
    )
