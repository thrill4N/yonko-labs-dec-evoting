"""Test setup. Creates two test databases on a real PostgreSQL server and deletes them at the end.

Set TEST_ADMIN_URL to change the server (default: localhost:5441 from Docker Compose).
"""

from __future__ import annotations

import asyncio
import base64
import os
import secrets
import sys
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest

ADMIN_URL = os.environ.get("TEST_ADMIN_URL", "postgresql://dec:registry-local@localhost:5441/registry")
REGISTRY_DB = "dec_test_registry"
BALLOT_DB = "dec_test_ballot"
# Must match the running app's password, because roles are shared across the server.
ANALYTICS_PASSWORD = os.environ.get("ANALYTICS_DB_PASSWORD", "analytics-local")


def _db_url(name: str, user: str | None = None, password: str | None = None) -> str:
    parts = urlsplit(ADMIN_URL)
    netloc = parts.netloc
    if user:
        host = netloc.split("@", 1)[-1]
        netloc = f"{user}:{password}@{host}"
    return urlunsplit((parts.scheme, netloc, f"/{name}", parts.query, ""))


os.environ.update({
    "REGISTRY_DATABASE_URL": _db_url(REGISTRY_DB),
    "BALLOT_DATABASE_URL": _db_url(BALLOT_DB),
    "REGISTRY_ANALYTICS_DATABASE_URL": _db_url(REGISTRY_DB, "dec_analytics", ANALYTICS_PASSWORD),
    "BALLOT_ANALYTICS_DATABASE_URL": _db_url(BALLOT_DB, "dec_analytics", ANALYTICS_PASSWORD),
    "ANALYTICS_DB_PASSWORD": ANALYTICS_PASSWORD,
    "ID_HMAC_KEY": secrets.token_urlsafe(48),
    "BALLOT_SIGNING_KEY": base64.b64encode(secrets.token_bytes(32)).decode(),
    "SESSION_SECRET": secrets.token_urlsafe(48),
    "PUBLISH_INTERVAL_SECONDS": "0.1",
    "CHECKPOINT_INTERVAL_SECONDS": "3600",
    "RATE_LIMIT_CHECKIN": "0",
    "RATE_LIMIT_LOGIN": "0",
    "RATE_LIMIT_TERMINAL_SETUP": "0",
    "CHECKIN_LOCK_TIMEOUT_MS": "1000",
})

from app import migrate, seed  # noqa: E402
from app.main import app  # noqa: E402
from app.ratelimit import limiter  # noqa: E402


if sys.platform == "win32":
    # On Windows the database driver needs this event loop type.
    @pytest.fixture(scope="session")
    def event_loop_policy():
        return asyncio.WindowsSelectorEventLoopPolicy()


@pytest.fixture(scope="session", autouse=True)
def databases():
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        for db in (REGISTRY_DB, BALLOT_DB):
            conn.execute(f'DROP DATABASE IF EXISTS "{db}" WITH (FORCE)')
            conn.execute(f'CREATE DATABASE "{db}"')
    migrate.main()
    seed.load(os.environ["REGISTRY_DATABASE_URL"], seed.demo_voters(), seed.demo_analysts(), seed.DEMO_TERMINAL_PIN)
    yield
    with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
        for db in (REGISTRY_DB, BALLOT_DB):
            conn.execute(f'DROP DATABASE IF EXISTS "{db}" WITH (FORCE)')


@pytest.fixture(autouse=True)
def fresh_election(databases):
    """Each test starts with voting not open, no votes and an empty audit log."""
    seed.reset(os.environ["REGISTRY_DATABASE_URL"], os.environ["BALLOT_DATABASE_URL"])
    seed.load(os.environ["REGISTRY_DATABASE_URL"], seed.demo_voters(), [], None)
    limiter.reset()
    from app.routers import analyst

    analyst._unknown_failures.clear()


@pytest.fixture
async def client():
    import httpx

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        # Use https so the Secure cookie is sent back.
        async with httpx.AsyncClient(transport=transport, base_url="https://test/api") as c:
            yield c


def registry_sql(query: str, params: tuple = ()) -> list[tuple]:
    with psycopg.connect(os.environ["REGISTRY_DATABASE_URL"]) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else []


def ballot_sql(query: str, params: tuple = ()) -> list[tuple]:
    with psycopg.connect(os.environ["BALLOT_DATABASE_URL"]) as conn:
        cur = conn.execute(query, params)
        return cur.fetchall() if cur.description else []
