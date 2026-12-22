"""Create or update the tables in both databases: python -m app.migrate

Safe to run more than once. If ANALYTICS_DB_PASSWORD is set, the read-only role can log in with it.
"""

from __future__ import annotations

import os
from pathlib import Path

import psycopg
from psycopg import sql

from .config import get_settings

SQL_DIR = Path(__file__).resolve().parent.parent / "sql"


def run(url: str, *scripts: str) -> None:
    with psycopg.connect(url, autocommit=True) as conn:
        for name in scripts:
            conn.execute((SQL_DIR / name).read_text(encoding="utf-8"))
        password = os.environ.get("ANALYTICS_DB_PASSWORD")
        if password:
            conn.execute(sql.SQL("ALTER ROLE dec_analytics WITH LOGIN PASSWORD {}").format(sql.Literal(password)))


def main() -> None:
    settings = get_settings()
    run(settings.registry_database_url, "registry.sql", "analytics_role.sql")
    print("registry (Project A): schema ready")
    run(settings.ballot_database_url, "ballot.sql", "analytics_role.sql")
    print("ballot box (Project B): schema ready")


if __name__ == "__main__":
    main()
