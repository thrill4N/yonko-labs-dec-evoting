# ADR-004: Anonymous Signed One-Time Ballot Token

- **Status:** Accepted
- **Decision:** Use a dedicated HS256-equivalent compact signed envelope containing **only** `typ`, `nonce` (24-byte CSPRNG URL-safe token), `province`, `iat`, and `exp`.
- **Idempotency:** Project B enforces `UNIQUE (token_nonce)` inside `cast_ballot_atomic`. Network retries return safe `already_recorded` (`200`) without double-counting or disclosing the party choice.
- **Lost-token policy:** Logged in Project A with province and coarsened 5-minute time bucket only (no voter ID, HMAC, or nonce).
