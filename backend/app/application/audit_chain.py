from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone

GENESIS_PREV_HASH = "0" * 64
AUDIT_SCHEMA_VERSION = 1


def canonicalize_detail(detail: dict[str, object]) -> str:
    """Deterministic compact JSON serialization for tamper-evident hashing."""
    return json.dumps(detail, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def compute_audit_hash(
    prev_hash: str,
    event_type: str,
    detail: dict[str, object],
    version: int = AUDIT_SCHEMA_VERSION,
) -> str:
    """Compute SHA-256 over the unambiguous pipe-delimited canonical representation.

    Matches Project A SQL genesis seed byte-for-byte.
    """
    payload = f"{prev_hash}|{event_type}|{canonicalize_detail(detail)}|{version}"
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def coarsen_utc_timestamp(dt: datetime | None = None, bucket_minutes: int = 5) -> str:
    """Bucket timestamps to reduce timing-correlation between check-in and ballot events."""
    now = (dt or datetime.now(timezone.utc)).astimezone(timezone.utc)
    floored_minute = (now.minute // bucket_minutes) * bucket_minutes
    return now.replace(minute=floored_minute, second=0, microsecond=0).isoformat()
