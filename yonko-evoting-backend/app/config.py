"""Settings come from environment variables or the .env file."""

from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    registry_database_url: str  # voters database
    ballot_database_url: str  # ballots database
    # Read-only login for analyst views. If empty, the normal URLs are used.
    registry_analytics_database_url: str | None = None
    ballot_analytics_database_url: str | None = None

    # Secret keys. Make new ones with: python -m app.keys
    id_hmac_key: str = Field(min_length=32)
    ballot_signing_key: str
    session_secret: str = Field(min_length=32)

    api_prefix: str = "/api"
    # Websites allowed to call the API, separated by commas.
    allowed_origins: str = "http://localhost:5173,http://localhost:5174"

    ballot_token_ttl_seconds: int = Field(default=180, ge=60, le=300)
    # How long a check-in waits for another terminal using the same ID.
    checkin_lock_timeout_ms: int = Field(default=5000, ge=100, le=30000)
    terminal_session_hours: int = 12
    analyst_session_hours: int = 8

    analyst_max_failed_attempts: int = 5
    analyst_lock_minutes: int = 15

    cookie_name: str = "dec_analyst"
    cookie_secure: bool = True
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    # Max requests per minute from one address.
    rate_limit_checkin: int = 60
    rate_limit_login: int = 10
    rate_limit_terminal_setup: int = 10

    # How often new totals are sent to the dashboard.
    publish_interval_seconds: float = 1.0
    checkpoint_interval_seconds: float = 60.0
    sse_heartbeat_seconds: float = 15.0

    @property
    def origins(self) -> list[str]:
        return [o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def registry_analytics_url(self) -> str:
        return self.registry_analytics_database_url or self.registry_database_url

    @property
    def ballot_analytics_url(self) -> str:
        return self.ballot_analytics_database_url or self.ballot_database_url


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
