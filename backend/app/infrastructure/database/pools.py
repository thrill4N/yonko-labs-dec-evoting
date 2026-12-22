from __future__ import annotations

import logging
from contextlib import contextmanager
from typing import Iterator

from psycopg import Connection, OperationalError
from psycopg_pool import ConnectionPool, PoolTimeout

from app.domain.exceptions import DatabaseUnavailableError

logger = logging.getLogger(__name__)


class DatabasePool:
    """Bounded Psycopg 3 connection pool for ONE physical PostgreSQL database.

    Project A and Project B each get their own isolated DatabasePool instance;
    cross-database joins and shared transactions are impossible by design.
    """

    def __init__(
        self,
        name: str,
        conninfo: str,
        min_size: int = 1,
        max_size: int = 10,
        statement_timeout_ms: int = 5000,
    ) -> None:
        self._name = name
        self._statement_timeout_ms = statement_timeout_ms
        self._pool = ConnectionPool(
            conninfo=conninfo,
            min_size=min_size,
            max_size=max_size,
            timeout=5.0,
            open=False,
            kwargs={
                "autocommit": False,
                "options": f"-c statement_timeout={statement_timeout_ms}",
            },
        )

    @property
    def name(self) -> str:
        return self._name

    def open(self) -> None:
        self._pool.open()

    def close(self) -> None:
        self._pool.close()

    @contextmanager
    def connection(self) -> Iterator[Connection[tuple[object, ...]]]:
        try:
            with self._pool.connection() as conn:
                try:
                    yield conn
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
        except (OperationalError, PoolTimeout) as exc:
            logger.error("Database pool unavailable", extra={"fields": {"pool": self._name}})
            raise DatabaseUnavailableError() from exc

    def ping(self) -> bool:
        try:
            with self.connection() as conn, conn.cursor() as cur:
                cur.execute("SELECT 1")
                return cur.fetchone() is not None
        except DatabaseUnavailableError:
            return False
