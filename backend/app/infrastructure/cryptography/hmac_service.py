from __future__ import annotations

import hashlib
import hmac

from app.domain.interfaces import HmacProvider
from app.domain.models import VoterId


class HmacSha256Provider(HmacProvider):
    """Shared keyed HMAC-SHA256 provider used by both CSV import and live check-in.

    Accepts the secret key as UTF-8 bytes so offline imports and runtime API
    always produce identical digests for the same 13-digit voter ID text.
    """

    def __init__(self, secret_key: str) -> None:
        if len(secret_key) < 32:
            raise ValueError("VOTER_HMAC_KEY must be at least 32 characters.")
        self._key_bytes = secret_key.encode("utf-8")

    def compute_voter_hmac(self, voter_id_text: str) -> str:
        validated = VoterId(voter_id_text)
        return hmac.new(
            self._key_bytes,
            validated.value.encode("ascii"),
            hashlib.sha256,
        ).hexdigest()
