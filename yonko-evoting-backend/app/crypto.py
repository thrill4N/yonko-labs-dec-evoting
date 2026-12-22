"""Hashing, signing and password checks."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from dataclasses import dataclass
from typing import Any, Literal

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from .config import get_settings

_hasher = PasswordHasher()  # uses Argon2id


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _canonical(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")


# Voter IDs: we only store a keyed hash, never the real number.
def hash_voter_id(id_number: str) -> str:
    key = get_settings().id_hmac_key.encode("utf-8")
    return hmac.new(key, id_number.encode("ascii"), hashlib.sha256).hexdigest()


# Passwords and PINs
def hash_secret(secret: str) -> str:
    return _hasher.hash(secret)


def verify_secret(stored_hash: str, secret: str) -> bool:
    try:
        return _hasher.verify(stored_hash, secret)
    except (VerificationError, InvalidHashError):
        return False


# Used when an analyst ID does not exist, so the reply takes the same time.
DUMMY_HASH = _hasher.hash(secrets.token_hex(16))


# Ballot tokens: hold only a random number, the province and an expiry time.
class BallotTokenError(Exception):
    pass


@dataclass(frozen=True)
class BallotToken:
    nonce: str
    province: str
    expires_at: int

    @property
    def expired(self) -> bool:
        return self.expires_at < time.time()


def _signing_key() -> Ed25519PrivateKey:
    seed = base64.b64decode(get_settings().ballot_signing_key)
    if len(seed) != 32:
        raise ValueError("BALLOT_SIGNING_KEY must be base64 of 32 bytes")
    return Ed25519PrivateKey.from_private_bytes(seed)


def issue_ballot_token(province: str) -> tuple[str, BallotToken]:
    ttl = get_settings().ballot_token_ttl_seconds
    token = BallotToken(nonce=secrets.token_hex(16), province=province, expires_at=int(time.time()) + ttl)
    body = _canonical({"n": token.nonce, "p": token.province, "e": token.expires_at})
    signature = _signing_key().sign(body)
    return f"{_b64e(body)}.{_b64e(signature)}", token


def verify_ballot_token(raw: str) -> BallotToken:
    """Checks the signature. The caller checks if it has expired."""
    try:
        body_part, sig_part = raw.split(".")
        body, signature = _b64d(body_part), _b64d(sig_part)
        _signing_key().public_key().verify(signature, body)
        data = json.loads(body)
        token = BallotToken(nonce=str(data["n"]), province=str(data["p"]), expires_at=int(data["e"]))
    except (ValueError, KeyError, TypeError, InvalidSignature) as exc:
        raise BallotTokenError("invalid ballot token") from exc
    return token


# Login tokens for terminals and analysts.
Audience = Literal["terminal", "analyst"]


def _session_mac(audience: Audience, body: bytes) -> bytes:
    # Each role signs with its own key, so a terminal token never works as an
    # analyst login, and the other way round.
    key = hmac.new(get_settings().session_secret.encode(), audience.encode(), hashlib.sha256).digest()
    return hmac.new(key, body, hashlib.sha256).digest()


def issue_session(audience: Audience, claims: dict[str, Any], ttl_seconds: int) -> str:
    payload = {**claims, "aud": audience, "exp": int(time.time()) + ttl_seconds, "jti": secrets.token_hex(8)}
    body = _canonical(payload)
    return f"{_b64e(body)}.{_b64e(_session_mac(audience, body))}"


def verify_session(audience: Audience, raw: str | None) -> dict[str, Any] | None:
    if not raw:
        return None
    try:
        body_part, mac_part = raw.split(".")
        body = _b64d(body_part)
        if not hmac.compare_digest(_b64d(mac_part), _session_mac(audience, body)):
            return None
        payload = json.loads(body)
    except (ValueError, TypeError):
        return None
    if payload.get("aud") != audience or int(payload.get("exp", 0)) < time.time():
        return None
    return payload
