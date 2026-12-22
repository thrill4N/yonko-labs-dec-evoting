from __future__ import annotations

from argon2 import PasswordHasher as Argon2LibHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from app.domain.interfaces import PasswordHasher


class Argon2PasswordHasher(PasswordHasher):
    """Argon2id implementation for analyst passwords and official setup PINs."""

    def __init__(self) -> None:
        self._hasher = Argon2LibHasher(
            time_cost=3,
            memory_cost=65536,
            parallelism=2,
            hash_len=32,
            salt_len=16,
        )

    def hash(self, plaintext: str) -> str:
        return self._hasher.hash(plaintext)

    def verify(self, stored_hash: str, plaintext: str) -> bool:
        if not stored_hash or not plaintext:
            return False
        try:
            return bool(self._hasher.verify(stored_hash, plaintext))
        except (VerifyMismatchError, InvalidHashError):
            return False
