# ADR-003: Analyst Authentication (Argon2id + Server-Side Opaque Cookie Sessions)

- **Status:** Accepted
- **Decision:** Authenticate analysts directly in the backend with 8-character alphanumeric IDs, Argon2id password hashes, atomic 5-failure lockout, and SHA-256-hashed opaque session IDs sent in `HttpOnly`, `Secure`, `SameSite` cookies.
- **Rationale:** Preserves exact SRD requirements (FR-3.1, FR-3.2, NFR-1.3, NFR-2.6) without breaking analyst-ID login semantics via an incompatible email/phone identity provider.
