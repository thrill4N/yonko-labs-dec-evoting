from __future__ import annotations

import json
import logging
import sys
from datetime import datetime, timezone
from typing import Any

# Fields that must never appear in emitted application logs (SRD NFR-1.2, FR-5.3).
_REDACTED_KEYS = frozenset(
    {
        "idnumber",
        "id_number",
        "id_hmac",
        "hmac",
        "ballottoken",
        "ballot_token",
        "terminaltoken",
        "terminal_token",
        "token_nonce",
        "nonce",
        "password",
        "password_hash",
        "pin",
        "authorization",
        "cookie",
        "set-cookie",
        "voter_hmac_key",
        "ballot_token_signing_key",
        "party",
        "party_code",
    }
)


def _sanitize_value(key: str, value: Any) -> Any:
    if key.lower() in _REDACTED_KEYS:
        return "[REDACTED]"
    if isinstance(value, dict):
        return {k: _sanitize_value(str(k), v) for k, v in value.items()}
    return value


class SanitizedJsonFormatter(logging.Formatter):
    """Formats log records as single-line JSON with sensitive keys redacted."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "ts": datetime.now(timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        extra = getattr(record, "fields", None)
        if isinstance(extra, dict):
            for key, value in extra.items():
                payload[key] = _sanitize_value(key, value)
        if record.exc_info:
            # Never emit tracebacks with local variable frames in production JSON logs.
            payload["exceptionType"] = record.exc_info[0].__name__ if record.exc_info[0] else "Error"
        return json.dumps(payload, separators=(",", ":"), sort_keys=True)


def configure_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(SanitizedJsonFormatter())
    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level.upper())


def log_event(logger: logging.Logger, level: int, message: str, **fields: Any) -> None:
    logger.log(level, message, extra={"fields": fields})
