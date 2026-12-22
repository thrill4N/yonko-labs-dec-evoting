from __future__ import annotations

from urllib.parse import urlparse

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Validated runtime configuration for the DEC E-Voting backend.

    Enforces physical database separation and distinct cryptographic keys at
    startup so misconfigured deployments fail fast before accepting traffic.
    """

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = Field(default="local")
    project_a_target_label: str = Field(default="local-project-a")
    project_b_target_label: str = Field(default="local-project-b")

    project_a_database_url: str = Field(..., min_length=10)
    project_b_database_url: str = Field(..., min_length=10)

    voter_hmac_key: str = Field(..., min_length=32)
    ballot_token_signing_key: str = Field(..., min_length=32)
    terminal_token_signing_key: str = Field(..., min_length=32)

    official_pin_hash: str = Field(..., min_length=16)

    allowed_origins: str = Field(default="http://localhost:5173")
    cookie_secure: bool = Field(default=True)
    cookie_samesite: str = Field(default="lax")
    session_cookie_name: str = Field(default="dec_analyst_session")
    csrf_cookie_name: str = Field(default="dec_csrf")

    ballot_token_ttl_seconds: int = Field(default=300, ge=30, le=900)
    terminal_token_ttl_seconds: int = Field(default=28800, ge=300, le=86400)
    analyst_session_ttl_seconds: int = Field(default=3600, ge=300, le=86400)
    analyst_max_failed_attempts: int = Field(default=5, ge=3, le=10)
    analyst_lockout_minutes: int = Field(default=15, ge=1, le=1440)
    sse_batch_interval_seconds: float = Field(default=0.5, ge=0.1, le=5.0)

    db_pool_min_size: int = Field(default=1, ge=1, le=20)
    db_pool_max_size: int = Field(default=10, ge=1, le=50)
    db_statement_timeout_ms: int = Field(default=5000, ge=500, le=30000)
    max_request_body_bytes: int = Field(default=65536, ge=1024, le=1048576)

    rate_limit_checkin_per_min: int = Field(default=30, ge=1, le=600)
    rate_limit_login_per_min: int = Field(default=20, ge=1, le=300)
    rate_limit_terminal_per_min: int = Field(default=15, ge=1, le=120)

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @model_validator(mode="after")
    def validate_security_boundaries(self) -> Settings:
        if self.project_a_database_url == self.project_b_database_url:
            raise ValueError("Project A and Project B must use physically separate databases.")

        parsed_a = urlparse(self.project_a_database_url)
        parsed_b = urlparse(self.project_b_database_url)
        if (parsed_a.hostname, parsed_a.port, parsed_a.path) == (
            parsed_b.hostname,
            parsed_b.port,
            parsed_b.path,
        ):
            raise ValueError(
                "Project A and Project B resolve to the same database host/port/database name."
            )

        keys = {
            self.voter_hmac_key,
            self.ballot_token_signing_key,
            self.terminal_token_signing_key,
        }
        if len(keys) < 3:
            raise ValueError(
                "Voter HMAC, ballot token signing, and terminal token signing keys must be distinct."
            )

        if "*" in self.cors_origins:
            raise ValueError("Wildcard CORS origin is prohibited with cookie credentials.")

        if self.cookie_samesite not in {"lax", "strict", "none"}:
            raise ValueError("COOKIE_SAMESITE must be one of: lax, strict, none.")

        return self
