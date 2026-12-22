from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from datetime import datetime, timezone
from typing import Any

from app.domain.exceptions import (
    ExpiredBallotTokenError,
    InvalidBallotTokenError,
    TerminalUnauthorizedError,
)
from app.domain.interfaces import BallotTokenProvider, TerminalTokenProvider
from app.domain.models import BallotTokenClaims, IssuedToken, ProvinceCode, TerminalClaims


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64url_decode(encoded: str) -> bytes:
    padding = "=" * (-len(encoded) % 4)
    return base64.urlsafe_b64decode((encoded + padding).encode("ascii"))


class _SignedEnvelopeCodec:
    """Minimal HS256-equivalent compact token codec using stdlib hmac.

    Avoids algorithm-confusion bugs by accepting only a single fixed signing
    algorithm and comparing signatures in constant time.
    """

    def __init__(self, signing_key: str, purpose: str) -> None:
        if len(signing_key) < 32:
            raise ValueError("Token signing key must be at least 32 characters.")
        self._key_bytes = signing_key.encode("utf-8")
        self._purpose = purpose

    def encode(self, claims: dict[str, Any]) -> str:
        payload = {"typ": self._purpose, **claims}
        encoded_payload = _b64url_encode(
            json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        )
        signature = hmac.new(
            self._key_bytes,
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).digest()
        return f"{encoded_payload}.{_b64url_encode(signature)}"

    def decode(self, token: str) -> dict[str, Any]:
        parts = token.split(".")
        if len(parts) != 2 or not parts[0] or not parts[1]:
            raise ValueError("Malformed token.")
        encoded_payload, encoded_sig = parts
        expected_sig = hmac.new(
            self._key_bytes,
            encoded_payload.encode("ascii"),
            hashlib.sha256,
        ).digest()
        provided_sig = _b64url_decode(encoded_sig)
        if not hmac.compare_digest(expected_sig, provided_sig):
            raise ValueError("Invalid token signature.")
        payload = json.loads(_b64url_decode(encoded_payload).decode("utf-8"))
        if not isinstance(payload, dict) or payload.get("typ") != self._purpose:
            raise ValueError("Unexpected token purpose.")
        return payload


class SignedBallotTokenProvider(BallotTokenProvider):
    """Issues short-lived anonymous ballot tokens containing ONLY nonce, province, iat, exp."""

    def __init__(self, signing_key: str, ttl_seconds: int = 300) -> None:
        self._codec = _SignedEnvelopeCodec(signing_key, purpose="dec-ballot")
        self._ttl_seconds = ttl_seconds

    def issue(self, province: ProvinceCode) -> IssuedToken:
        now = int(time.time())
        exp = now + self._ttl_seconds
        nonce = secrets.token_urlsafe(24)
        # Strictly NO voter ID, HMAC, terminal ID, or analyst ID in the token.
        token = self._codec.encode(
            {
                "nonce": nonce,
                "province": province.value,
                "iat": now,
                "exp": exp,
            }
        )
        return IssuedToken(token=token, expires_at=datetime.fromtimestamp(exp, tz=timezone.utc))

    def verify(self, token: str) -> BallotTokenClaims:
        try:
            payload = self._codec.decode(token)
            nonce = payload["nonce"]
            province = ProvinceCode(payload["province"])
            iat = int(payload["iat"])
            exp = int(payload["exp"])
            if not isinstance(nonce, str) or len(nonce) < 16 or iat > exp:
                raise ValueError("Invalid ballot token claims.")
        except Exception as exc:
            raise InvalidBallotTokenError() from exc

        if int(time.time()) > exp:
            raise ExpiredBallotTokenError()

        return BallotTokenClaims(nonce=nonce, province=province, iat=iat, exp=exp)


class SignedTerminalTokenProvider(TerminalTokenProvider):
    """Issues and verifies signed polling-terminal session tokens."""

    def __init__(self, signing_key: str, ttl_seconds: int = 28800) -> None:
        self._codec = _SignedEnvelopeCodec(signing_key, purpose="dec-terminal")
        self._ttl_seconds = ttl_seconds

    def issue(self, terminal_id: str, province: ProvinceCode) -> IssuedToken:
        now = int(time.time())
        exp = now + self._ttl_seconds
        token = self._codec.encode(
            {
                "tid": terminal_id,
                "province": province.value,
                "iat": now,
                "exp": exp,
            }
        )
        return IssuedToken(token=token, expires_at=datetime.fromtimestamp(exp, tz=timezone.utc))

    def verify(self, token: str) -> TerminalClaims:
        try:
            payload = self._codec.decode(token)
            terminal_id = str(payload["tid"])
            province = ProvinceCode(payload["province"])
            iat = int(payload["iat"])
            exp = int(payload["exp"])
            if not terminal_id or int(time.time()) > exp:
                raise ValueError("Terminal token expired or invalid.")
        except Exception as exc:
            raise TerminalUnauthorizedError() from exc
        return TerminalClaims(terminal_id=terminal_id, province=province, iat=iat, exp=exp)
