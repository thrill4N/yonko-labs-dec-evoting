# Firestore Security Specification — DEC E-Voting App

## Boundary Separation
- **Firestore** stores **only** authenticated analyst/admin user profile metadata under `/users/{userId}`.
- **Supabase PostgreSQL (Project A & Project B)** store **all** election state (voter registry hashes, terminals, audit hash chain, ballots, and party tallies). Firestore never stores voter IDs, voter HMACs, ballot choices, or token nonces.

## Data Invariants
1. **Default-Deny Catch-All:** Any path outside `/users/{userId}` is unconditionally denied (`allow read, write: if false;`).
2. **Verified Identity:** Every read and write requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Strict Document IDs:** `userId` must satisfy `^[A-Za-z0-9_-]{1,128}$`.
4. **No Blanket Collection Reads:** `list` on `/users` is restricted to the bootstrapped administrator only. Regular users can only `get` their own document (`/users/{request.auth.uid}`).
5. **No Self-Privilege Escalation:**
   - On `create`, a user may only assign `role == 'analyst'` (unless their verified email matches the bootstrapped admin email `nkululekofreed11@gmail.com`).
   - On `update`, `uid`, `email`, `role`, and `createdAt` are immutable for non-admin owners.
6. **Strict Schema Validation:** Only exact keys `uid`, `email`, `displayName`, `role`, `createdAt`, and optional `lastSeenAt` are allowed; string lengths and types are bounded.
7. **Timestamp Integrity:** `createdAt` and `lastSeenAt` must be valid Firestore timestamps matching `request.time` on write.

## Verification Checklist
- Unauthenticated `get`/`list`/`create`/`update`/`delete` on `/users/{uid}` -> DENIED.
- Authenticated user with unverified email -> DENIED.
- Authenticated user A reading `/users/{userB}` -> DENIED.
- Authenticated user A creating `/users/{userA}` with `role: 'admin'` -> DENIED.
- Authenticated user A updating `/users/{userA}` to add extra unexpected field -> DENIED.
- Authenticated user A updating `/users/{userA}` to change `role` -> DENIED.
- Authenticated user A deleting `/users/{userA}` -> DENIED (profiles retained for auditability; admin only).
- Authenticated user reading/writing any undeclared path `/ballots/...` or `/voters/...` -> DENIED.
