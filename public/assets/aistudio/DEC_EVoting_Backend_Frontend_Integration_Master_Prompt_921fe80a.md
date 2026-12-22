# Yonko Labs — DEC E-Voting System
## Senior Software Engineering Implementation Master Prompt

> **Purpose:** Use this prompt with an AI coding agent that can inspect and modify the existing GitHub repository. It directs the agent to implement the backend and database integration for the already-built frontend, while preserving the proposal, System Requirements Document (SRD), privacy boundaries, and existing user experience.
>
> **Working rule:** This is a security-sensitive election prototype. Correctness, privacy, traceability, recoverability, and test evidence take priority over speed or visual novelty. Do not claim production-election security.

---

# 1. Your role and mission

Act as a **Principal Software Engineer, Backend Architect, Database Engineer, Application Security Engineer, and Test Lead**.

Your mission is to complete the backend and database integration for the existing **Democracy Land Electoral Commission (DEC) Electronic Voting System**, developed by **Yonko Labs**.

The existing frontend is maintained in a separate repository and must be cloned into the agreed workspace before integration. Do not assume it is already present locally. Clone the exact repository and branch supplied by the project owner; record its remote URL, branch, commit SHA, and clone date in the audit report. Do not overwrite, re-scaffold, or casually redesign it. First inspect its structure, routes, components, state management, API expectations, styling, charting library, build tooling, environment variables, mock data, and current behaviour. Preserve the original frontend as the starting point and make focused, traceable changes only where required for authentication, API integration, loading/error states, live analytics, privacy-safe reset behaviour, and reliable end-to-end operation.

The deliverable is a working integrated system: cloned existing frontend + newly implemented FastAPI backend + the two already-created Supabase PostgreSQL projects. The agent is responsible for understanding the existing database state, implementing the missing schema/migrations and business rules, importing the supplied original voter CSV into Project A, connecting the backend to both databases, and wiring every relevant frontend workflow to real API responses. Do not stop after generating a backend skeleton or API documentation.

The system has two separate browser applications:

1. **Voter Portal / polling terminal** — for voter check-in and anonymous ballot casting.
2. **Election Analytics Dashboard** — for authenticated analysts to monitor aggregate election results.

They share one backend service but must remain separate frontend applications and security boundaries.

The backend must coordinate two physically separate PostgreSQL databases:

- **Project A — Voter Registry:** voter HMAC identifiers, province assignments, check-in status, terminals, analyst accounts, and audit events.
- **Project B — Ballot Box:** anonymous ballot records, parties, provinces, and aggregate tallies.

The system must never create a database, API, log, analytics result, timestamp, row-order, or application-state link that allows an analyst or ordinary operator to connect a voter identity to a selected party.

## Non-negotiable engineering principles

- Inspect before modifying.
- Preserve the existing frontend and its established design.
- Treat the supplied Proposal and SRD as authoritative requirements.
- Where documents conflict, identify the conflict and request/record a decision; never silently invent a resolution.
- Use an object-oriented, modular, testable design.
- Keep business rules out of route handlers and UI components.
- Use parameterized SQL and explicit database transactions.
- Enforce critical invariants in the database as well as in application services.
- Handle expected failures explicitly and unexpected failures safely.
- Never log raw voter IDs, HMAC values, token nonces, ballot choices, passwords, signing keys, or database credentials.
- Never expose database service-role credentials to either frontend.
- Do not claim that a passing test suite proves the prototype is suitable for a real public election.

---

# 2. Source documents and requirement precedence

Before writing code, locate and read the complete versions of:

- `Yonko Labs – E-Voting System Proposal`
- `E-Voting System – System Requirements Document`
- Existing repository `README.md`, architecture notes, database scripts, frontend code, and any existing API contracts.

Create a requirements traceability matrix mapping each requirement to:
- requirement ID / source section;
- backend module;
- database object or constraint;
- frontend screen or interaction;
- automated test;
- implementation status.

## 2.1 Confirmed implementation decisions — do not reopen

The project owner has explicitly selected the following stack. Treat these as approved and final unless the owner directly changes them:

- **Backend:** Python 3.12+ with FastAPI.
- **Validation/contracts:** Pydantic v2.
- **Database driver:** Psycopg 3 with parameterized SQL; do not introduce an ORM.
- **Live dashboard transport:** Server-Sent Events (SSE), because updates flow one way from server to analyst dashboard.
- **Databases:** two separate Supabase PostgreSQL projects, each with its own connection pool, credentials, migration history, and responsibility boundary.
- **Frontend:** clone and integrate the existing frontend repository; preserve its framework, structure, routes, styling, and chart library wherever feasible.

The proposal deck may describe C# / ASP.NET Core and SignalR. Record that as a source-document/implementation difference in an ADR, but do not create an ASP.NET Core backend or SignalR transport. Create/update ADR-001 (FastAPI backend) and ADR-005 (SSE transport) as accepted decisions. Repository inspection is still mandatory to understand compatibility, but it must not be used to reopen these choices. If the frontend currently expects another API or real-time protocol, adapt it to FastAPI REST + SSE rather than creating a second backend.

Use this stack consistently across code, tests, Docker Compose, documentation, and deployment. Do not ask the owner to choose the backend or transport again.

## 2.2 Supabase authentication versus Clerk

Do not describe Supabase Auth as “Clerk authentication.” They are different products.

The SRD specifies analyst sign-in using an **8-character analyst identifier and password**, Argon2id password hashes, account lockout after five consecutive failures, and analyst sessions in `HttpOnly`, `Secure` cookies.

Before selecting an identity provider, inspect the existing frontend and the actual analyst account model. Supabase Auth generally uses supported identity credentials such as email/phone and its own user identity model; it must not be introduced if doing so breaks the SRD's analyst-ID login, Argon2id import requirement, lockout policy, role separation, or cookie-session requirements.

Preferred baseline unless the team has explicitly approved a compatible provider:
- implement the analyst authentication flow in the backend;
- verify analyst passwords using Argon2id;
- maintain failed-attempt and lockout state safely;
- issue a server-managed session using a cryptographically random opaque session identifier;
- store only a hash of the session identifier server-side;
- send the session in an `HttpOnly`, `Secure`, appropriately `SameSite` cookie;
- implement CSRF protection for cookie-authenticated state-changing requests;
- rotate and revoke sessions appropriately;
- never put analyst session tokens in browser localStorage or sessionStorage.

If Supabase Auth is proposed, first produce a compatibility assessment and ADR. Do not add Clerk, Supabase Auth, or another provider merely because the frontend needs a login screen.

---

# 3. System scope and fixed domain facts

The prototype covers one provincial election across four provinces and four parties.

## Provinces
- Ballotia
- Liberia
- Votara
- Franchisia

Use the established database province codes:
- Ballotia → `BAL`
- Liberia → `LIB`
- Votara → `VOT`
- Franchisia → `FRA`

## Parties
- The Red Party
- The Blue Party
- The Gold Party
- The Green Party

Use the official party codes, names, colours, and symbols from the hackathon resource data or existing seeded database. Do not invent official symbols or silently replace supplied party metadata. If the repository does not contain the official symbols, create clearly marked placeholders and report the missing asset.

## Sample data
- 100 registered voters.
- 25 voters per province.
- 20 voter IDs begin with `0`.
- 10 analyst accounts.
- Voter IDs are 13-character strings and must remain text at every stage.
- The dataset is checked against the supplied voter register, not the South African ID checksum.
- Analyst identifiers are 8 alphanumeric characters pending organizer confirmation; do not assume digits-only.

## In scope
- Voter eligibility and terminal check-in.
- Terminal province assignment and official PIN authorization.
- One-time anonymous ballot authorization.
- Ballot casting and tally updates.
- Analyst authentication and role separation.
- Provincial and national aggregate analytics.
- Live dashboard updates.
- Audit logging and hash-chain verification.
- Ballot/tally/voter-check-in reconciliation.
- Local Docker Compose demonstration using two PostgreSQL instances.
- Hosted Supabase environments as an optional demonstration deployment.

## Out of scope
- Voter registration or voter-register editing during the election.
- Remote/at-home voting.
- Biometric or Home Affairs identity verification.
- Multiple elections or candidate-level ballots.
- Production-grade national election deployment.
- Blind-signed tokens or independently operated ballot box infrastructure unless explicitly added as future work.

The physical polling official is assumed to inspect photo identification at the terminal. The prototype does not prove that the person entering an ID owns it.

---

# 4. Architecture and trust boundaries

Implement a **modular monolith**: one backend deployment with explicit modules and clear interfaces. Do not split this small prototype into microservices.

Logical layers:

1. **Presentation/API layer:** routes/controllers, request and response schemas, dependency injection, authentication middleware.
2. **Application layer:** use-case services coordinating workflows.
3. **Domain layer:** entities, value objects, domain rules, typed outcomes, and domain exceptions.
4. **Infrastructure layer:** PostgreSQL repositories, cryptographic providers, session storage, configuration, event publishing, and external adapters.

The frontend communicates only with the backend over HTTPS. The backend communicates with Project A and Project B over TLS-protected database connections.

The backend must use separate connection pools and repository interfaces for Project A and Project B. Never use a cross-database join or a shared database transaction.

## 4.1 Database ownership

| Data | Project A: Voter Registry | Project B: Ballot Box |
|---|---:|---:|
| Voter ID HMAC | Yes | Never |
| Voter province | Yes | Province reference only |
| `has_voted` check-in state | Yes | Never |
| Terminal and terminal credential data | Yes | Never |
| Analyst accounts and password hashes | Yes | Never |
| Audit log | Yes | No voter/ballot linkage |
| Individual ballot | Never | Yes |
| Party reference | No | Yes |
| Ballot token nonce | Never | Yes, as replay-prevention value |
| Vote tallies | No | Yes |
| Published aggregate results | No | Yes |

Project B may contain a province reference and party choice because those are necessary to count votes. It must not contain voter IDs, voter HMACs, terminal IDs, analyst IDs, or a value that can be joined back to an individual voter.

No cross-project foreign keys, shared identifiers, copied row order, or precise timestamps may connect a voter record to a ballot.

## 4.2 Security boundary rules

- Browser clients never connect directly to privileged database tables.
- Never ship Supabase `service_role` keys, database passwords, HMAC keys, or token-signing keys to the frontend.
- Public/anonymous Supabase roles must not read or modify election data.
- Enable RLS on every exposed database table.
- Use least-privilege database roles. The analyst data-access path must be read-only and restricted to approved aggregate views/functions; it must not have `SELECT` on individual ballots or voter rows.
- Do not assume that a Supabase `service_role` key is a read-only analyst role.
- Prefer backend-only database access through `psycopg`/Npgsql using restricted credentials or tightly controlled database functions.
- Use parameterized SQL for every query.
- Keep secrets in environment variables or a proper secret manager. Never store cryptographic keys in either database or source control.
- Enforce TLS for browser/API and API/database communication.
- CORS must allow only the two configured frontend origins. CORS is not authentication.
- Rate-limit voter ID entry, terminal authentication, and analyst sign-in.
- Use generic external errors where detailed errors could reveal voter-registration or account information; maintain the required clear voter rejection reason without exposing sensitive identifiers.

---

# 5. Required voter provisioning and import workflow

Create a dedicated administrative CLI command for the supplied `voter_data.csv`. This is not a public HTTP endpoint and must never be exposed to the voter frontend.

Expected input columns:
- `Id`
- `Province`

The import process must:

1. Open the CSV with voter IDs treated as strings.
2. Preserve leading zeros. Never parse voter IDs as integers.
3. Validate exactly 13 decimal digits.
4. Validate province names against the four approved provinces.
5. Detect duplicate IDs within the file.
6. Detect conflicting existing records.
7. Generate HMAC-SHA256 identifiers using the configured HMAC key.
8. Never persist or log raw IDs.
9. Insert into Project A in bounded batches using parameterized SQL.
10. Use a transaction strategy that prevents partial, unexplained imports.
11. Be idempotent and safe to rerun.
12. Refuse to silently change an existing voter's province.
13. Provide a dry-run mode.
14. Produce a sanitized report: input count, valid count, invalid count, duplicate count, inserted count, already-present count, failed count, and province distribution. Do not include raw IDs or HMAC values in the report.
15. Verify the final database counts and province distribution.
16. Never commit the CSV, generated secret, or raw voter IDs to Git.

Use HMAC-SHA256 with a dedicated secret, not an ordinary unkeyed SHA hash. The backend must use the exact same HMAC key and byte encoding during check-in. Document key generation, provisioning, backup/rotation implications, and environment setup. Do not silently regenerate the key after import. A key change requires a controlled re-provisioning/migration plan.

Suggested CLI interface:
```bash
# Validate and report without changing the database
python -m app.cli import-voters --file ../data/voter_data.csv --dry-run

# Perform the import after reviewing the dry-run report
python -m app.cli import-voters --file ../data/voter_data.csv
```

Implement this as a Python CLI module in the FastAPI backend repository. Do not expose it as an HTTP endpoint.

The CLI must not print SQL containing secrets or write sensitive intermediate files.

---

## 5.1 CSV-to-database data flow — implementation contract

Treat the supplied `voter_data.csv` as the authoritative original voter-register input for this prototype. Before implementation, locate the exact file and confirm its provenance with the project owner. If it is not present, report the missing input and request it; do not manufacture a replacement or use mock voters as a substitute for the real supplied dataset. Synthetic data may be used only in isolated tests/local demos and must be clearly labelled.

### A. Understand and profile the source file first

Produce a sanitized data-profile report before writing/importing records:
- exact filename and relative location (do not expose absolute personal paths in public docs);
- encoding, delimiter, quote/escape rules, newline style, header names, row count;
- whether a UTF-8 BOM exists and whether whitespace appears around values;
- count of blank IDs, malformed IDs, blank provinces, unknown province values, duplicate IDs, and conflicting duplicate IDs;
- province distribution and whether it matches the expected 25 voters per province / 100 total;
- count of IDs with leading zeroes (expected 20);
- confirmation that all IDs are preserved as strings and are never cast to integer/float.

Do not print the IDs in the report. Use counts and row numbers only. Keep a private local source file out of Git and confirm `.gitignore` covers the CSV, `.env*`, key files, generated exports, and local database volumes. Do not add raw IDs to test snapshots, fixtures committed to Git, logs, screenshots, issue reports, or exception messages.

### B. Map source rows to the canonical domain model

Create an explicit, documented mapping:
- CSV `Id` → normalized input string → HMAC-SHA256 using the single configured voter-identity key → Project A `voter.id_hmac`.
- CSV `Province` → trim only permitted surrounding whitespace → resolve against an explicit case-insensitive alias map for the four approved province names → canonical province code (`BAL`, `LIB`, `VOT`, `FRA`) → Project A `voter.province_code`.

Do not silently normalize internal characters, drop leading zeroes, infer a province, or accept unknown aliases. Define whether case/outer whitespace is accepted and test it. Preserve the original ID's 13 digits exactly for HMAC input after the explicitly approved validation/normalization rule. The same canonicalization function must be used by the importer and live check-in service; avoid duplicated implementations that could produce different HMACs.

### C. Validate the database target before writing

The importer must connect only to **Project A — Voter Registry**. It must refuse to run if the configured connection is missing, points to Project B, or cannot be identified as the expected Project A environment. Use distinct environment variable names for Project A and Project B (for example, `PROJECT_A_DATABASE_URL` and `PROJECT_B_DATABASE_URL`) and validate configuration at startup. Never fall back silently from one connection string to the other.

Before import, verify that Project A migrations have been applied and that required province reference rows and unique constraints exist. Confirm that the target environment is the intended local/staging/demo project, not an unknown or production environment. Require an explicit confirmation flag for a hosted write operation, such as `--confirm-target <expected-project-label>`, and print only a sanitized project label/host fingerprint—not credentials. Do not infer environment identity from a connection string's presence alone.

### D. Import execution and transaction behaviour

Recommended flow:
1. Parse and validate the entire CSV into a bounded, streaming or staged representation; avoid loading an unbounded file into memory.
2. Collect validation outcomes without exposing source values. Fail closed on malformed headers, unreadable encoding, unexpected columns (unless explicitly supported), or invalid records according to the chosen strictness policy.
3. Generate HMAC values in memory using the configured key. Never write raw IDs or HMACs to a report or intermediate plaintext file.
4. Compare incoming HMACs with existing Project A records to classify new, already-present, and conflicting records. Existing HMAC with same province is an idempotent already-present record; existing HMAC with a different province is a hard conflict requiring manual resolution. Never update a province silently.
5. Use a single transaction for the dataset at this expected size, or deterministic bounded batch transactions only if the owner explicitly accepts partial-batch recovery. For a single transaction, any database error rolls back all inserted rows. If batching is chosen, persist a safe import-run ledger with batch status and ensure reruns are idempotent; document exactly how partial imports are resumed.
6. Use parameterized `INSERT ... ON CONFLICT` only for safe no-op duplicate handling. Do not use an upsert clause that changes province or resets `has_voted` on conflict.
7. Commit only after all validations and writes succeed. Report the transaction outcome.
8. Re-query Project A after commit and verify total counts, per-province counts, unique HMAC count, and expected leading-zero preservation through deterministic test cases (never reveal IDs).

The initial import must initialize every imported voter with `has_voted = FALSE`. A rerun must never reset voters who have already checked in/voted. The importer must never write voter data, voter HMACs, or eligibility state into Project B. Project B is populated only with its own province/party reference data and ballot/tally structures.

### E. Import acceptance gates

Do not proceed to live check-in integration until:
- dry-run and real import reports reconcile;
- Project A contains exactly the expected number of unique voters, if the supplied source confirms 100;
- each province distribution matches the source file and expected 25-per-province requirement, or discrepancies are explicitly reported and resolved;
- all 20 leading-zero IDs are demonstrably preserved by tests that compare the source string to the HMAC input path (without printing IDs);
- no raw ID exists in Project A, Project B, logs, reports, or committed files;
- a second import inserts zero additional voters and changes no existing province or `has_voted` state;
- invalid rows, duplicate rows, and conflicting province assignments have tested outcomes.

### F. Full system data-flow map

Document and verify this flow with a Mermaid sequence diagram and a field-level data-flow table:

**Provisioning:** `voter_data.csv` → Python importer → string-preserving validation/canonicalization → HMAC service → Project A voter registry. No voter CSV data flows to Project B.

**Check-in:** voter terminal UI → FastAPI check-in endpoint → terminal authentication and province lookup in Project A → shared HMAC service → atomic Project A eligibility/check-in operation → short-lived signed token containing nonce + province only → voter UI.

**Ballot:** voter UI party selection + token → FastAPI ballot endpoint → token verification → Project B transaction inserts anonymous ballot and increments tally atomically → after commit, publish an aggregate-change signal → SSE endpoint sends only privacy-safe aggregate refresh/version notification to authenticated analysts.

**Analytics:** analyst UI → analyst session authentication → FastAPI analytics service → approved aggregate query against Project B plus registered/check-in aggregate counts from Project A → combine only at aggregate province/national level in application memory → response/SSE aggregate payload. Never join individual records across projects.

**Audit/reconciliation:** security events written to Project A audit chain without voter identity/ballot linkage. Reconciliation compares aggregate counts from the two projects only; it must not create a row-level mapping.

The data-flow document must identify for every field: source, transformation, destination, retention, whether it is sensitive, and whether it may appear in logs/API/SSE. Include explicit prohibited flows. The same field-level contract must be used in code review and tests.

# 6. Detailed functional workflows

Implement each workflow as a use case/service. Route handlers should only validate/deserialize input, invoke the relevant service, and map outcomes to HTTP responses.

## 6.1 Terminal initialization and province assignment

A polling official must be able to configure a terminal's assigned province.

Requirements:
- Terminal has a unique terminal ID, assigned province, credential hash, and active status.
- Authenticate the terminal using a secure credential verification mechanism.
- Changing province requires an authorized polling official PIN as specified by the challenge.
- Verify the requested province exists.
- Record every successful province change in Project A's audit log.
- Audit event records the terminal, old/new province, authorized action, and time as allowed by the privacy policy; do not record the official's PIN or secret.
- Do not permit inactive or invalid terminals to check voters in.
- Do not expose terminal credentials in API responses.
- Protect province changes against replay and unauthorized requests.
- Decide and document whether province changes are blocked once voting begins; do not assume this policy without checking the current requirements/organizer instructions.

Edge cases:
- Unknown terminal.
- Invalid terminal credential.
- Inactive terminal.
- Invalid province code.
- Incorrect official PIN.
- Repeated province assignment to the same province.
- Concurrent province changes.
- Database unavailable during change.
- Audit write failure. A successful security-sensitive change must not be reported as fully successful if its required audit event was not persisted.

## 6.2 Voter eligibility and atomic check-in

Voter Portal accepts a 13-digit ID as a string. It must not convert it to a number.

Backend workflow:
1. Validate request shape and 13-digit format.
2. Authenticate the terminal.
3. Obtain the terminal's current province from Project A, not from a client-supplied province value.
4. Compute HMAC-SHA256 from the submitted ID using the protected HMAC key.
5. Call a database operation that atomically checks the voter and terminal province and marks the voter as checked in exactly once.
6. Return a typed result.
7. If eligible, issue a short-lived signed one-time ballot token containing only a cryptographically random nonce and province (plus strictly necessary security metadata such as issued-at/expiry).
8. Do not put voter ID, HMAC, terminal ID, analyst ID, or other identity correlation data in the token.
9. Ensure token issuance and recovery behaviour are documented.

Required outcomes:
- `SUCCESS`
- `INVALID_IDENTIFIER`
- `INVALID_TERMINAL`
- `NOT_REGISTERED`
- `WRONG_PROVINCE`
- `ALREADY_VOTED`
- `RATE_LIMITED`
- `TEMPORARY_UNAVAILABLE`

Use the exact external error messages and privacy policy agreed in the requirements. Do not return HMACs or raw SQL/database errors.

**Concurrency invariant:** For 20 simultaneous requests using the same voter ID, exactly one request succeeds and 19 are rejected. Enforce this with a single atomic database operation/transaction and a database constraint or guarded update—not a Python/JavaScript check-then-update sequence.

Do not mark a voter as voted before validating the terminal and province. Invalid requests must save nothing except the specifically required sanitized rejection audit event.

## 6.3 Anonymous ballot token lifecycle

Token requirements:
- Cryptographically random nonce.
- Signed using a dedicated signing key held outside source control and both databases.
- Short expiry.
- Bound to the authorized province.
- No voter identifier or HMAC.
- One-time acceptance enforced in Project B using a unique nonce constraint.
- Signature, algorithm, issuer/audience if used, issue time, expiry, and required claims must be strictly validated.
- Reject altered, expired, malformed, wrong-province, unknown-key, and replayed tokens.
- Do not accept a client-supplied province as authoritative.
- Do not log the token, nonce, or full claims.

**Lost-token and retry rule:** The SRD says a voter remains marked as voted after successful check-in and the terminal must retry casting with the same token while valid. If a token is lost, record only province and time in the audit log—never the voter HMAC or token nonce. Implement a safe retry/recovery design that does not issue a second independent ballot authorization or permit two ballots. Explain what can and cannot be recovered after token expiry. Do not automatically reset `has_voted`.

The system must reject every expired, altered, or reused token.

## 6.4 Ballot selection and casting

The voter interface must:
- Show the terminal's province name clearly.
- Display exactly the four official parties with their supplied names, colours, and symbols.
- Allow one selection.
- Require an explicit confirmation step before submission.
- Clearly show successful submission.
- Prevent accidental duplicate submission through client-side state, while relying on server/database replay protection for actual integrity.

Backend workflow:
1. Receive party code and signed token.
2. Validate request schema and allowed party code.
3. Verify token signature and expiry.
4. Verify party and province are valid.
5. Ensure token province is the authoritative province claim.
6. Call one Project B database transaction/RPC that inserts the ballot and increments the corresponding tally.
7. Rely on a unique nonce constraint to reject replay.
8. Return a safe confirmation; do not return ballot IDs or token nonces to the browser unless a documented operational need requires it.
9. Publish an aggregate update event only after the ballot transaction commits.

**Atomicity:** Ballot insertion and tally increment must succeed or fail together in Project B. If the tally update fails, the ballot insertion must roll back. Direct table permissions must not allow ordinary application code to bypass this transaction.

Do not attempt a distributed transaction across Project A and Project B. They are separate systems and the SRD explicitly recognizes this boundary.

Edge cases:
- Expired token.
- Invalid signature.
- Unsupported signing algorithm.
- Missing token claims.
- Reused nonce.
- Invalid party code.
- Token province mismatch.
- Project B unavailable.
- Database transaction timeout.
- Duplicate HTTP request after client timeout.
- Client disconnect after server commit but before response.
- Tally row missing.
- Party disabled/invalid.
- Unexpected database exception.

For retry after an uncertain network outcome, safely distinguish “the first request committed but the response was lost” from “the first request never committed.” A retry must not increment the tally twice. Return an idempotent safe result where the token/nonce already represents a committed ballot, without disclosing the selected party.

## 6.5 Analyst authentication and authorization

Implement analyst login according to the SRD:
- 8-character analyst identifier; accept alphanumeric values unless organizers clarify otherwise.
- Password verification using Argon2id.
- Password hashes only; never store plaintext.
- Lock account after 5 consecutive failed sign-in attempts.
- Reset or update failed-attempt counters according to a documented successful-login policy.
- Enforce lockout using server/database time and handle concurrent failed attempts safely.
- Rate-limit login by account and source.
- Use generic login failure messages where appropriate.
- Audit sign-ins and failed attempts without recording passwords, password hashes, or session secrets.
- Use server-managed `HttpOnly`, `Secure`, `SameSite` cookies.
- Implement CSRF protection for state-changing cookie-authenticated requests.
- Implement logout, session expiry, session revocation, and session rotation.
- Do not store analyst session tokens in localStorage/sessionStorage.
- Protect every analyst endpoint server-side; hiding dashboard routes in React is not authorization.
- A voter or terminal credential must never grant analyst access.
- An analyst credential must never grant voter or terminal privileges.

Analyst data access must be read-only and limited to approved aggregate data. No analyst endpoint or database role may read individual voter records, raw voter IDs, HMACs, token nonces, or individual ballot rows.

## 6.6 Analytics and live dashboard

The dashboard must provide:
- Per province: registered voter count, votes cast, votes per party, and party ranking.
- National overview: combined registered voters, total votes cast, votes per party, and national party ranking.
- Clear labels, units, legends, accessible colour contrast, empty/loading/error states, and last-updated indication.
- Live updates over **SSE only**. Do not implement SignalR.
- SRD target: dashboard reflects a cast vote within 2 seconds.
- Batch live updates where needed to reduce timing-correlation risk.
- Reconnect logic, backoff, heartbeat/keep-alive, and a full aggregate refresh after reconnection.
- No per-ballot events or individual vote details sent to the browser.

**Chart library decision:** Inspect the existing frontend. Preserve its current chart library and established chart components where feasible. The proposal specifies React + Vite and Recharts. The user has also mentioned Chart.js. Do not add a second charting library without a documented reason. Chart rendering belongs in the frontend. Use Pandas only if there is a concrete backend/offline data-processing need; do not introduce Pandas merely to render dashboard charts or calculate simple SQL aggregates. Prefer PostgreSQL aggregate queries/views for live totals and rankings.

The backend must expose aggregate response models, not raw ballot entities.

Analytics endpoint examples (adapt to existing frontend contracts):
- `GET /api/v1/analytics/national`
- `GET /api/v1/analytics/provinces`
- `GET /api/v1/analytics/provinces/{province_code}`
- `GET /api/v1/analytics/stream` using SSE.

Never expose unpublished data unless the election rules explicitly permit it.

## 6.7 Audit logging and hash chain

Project A audit log must support the SRD events:
- analyst sign-ins;
- rejected check-in attempts;
- terminal province changes;
- lost ballot tokens (province and time only);
- periodic ballot-box checkpoints.

Rules:
- Append-only design.
- Every entry includes the previous entry hash.
- Each entry hash is computed over a canonical, unambiguous representation of the event and previous hash.
- Serialize JSON deterministically (stable key ordering, normalized encoding, explicit versioning).
- Protect concurrent appends using a database transaction and appropriate locking/sequence strategy.
- Restrict UPDATE/DELETE privileges.
- Verify the chain and fail verification if any row is modified, removed, reordered, or inserted incorrectly.
- Include a genesis record/defined genesis hash.
- Record key/version and canonicalization version if needed.
- Do not log individual ballot choices or links between voters and ballots.
- Do not include voter HMACs, raw IDs, token nonces, passwords, or signing secrets.
- Do not use a precise per-voter event timestamp as a correlation mechanism. Follow the SRD's requirement that the audit log contain no voter-to-ballot link.

Audit-chain hashing is tamper-evident, not proof that a privileged database administrator cannot rewrite the entire chain. Document this limitation and any external checkpoint strategy.

## 6.8 Reconciliation and integrity monitoring

Implement periodic or on-demand reconciliation for each province.

SRD invariant:
- stored ballot count equals sum of party tallies;
- neither number may exceed the number of voters marked as voted;
- any gap triggers a review alert.

Because Project A and Project B are separate databases, reconciliation is a controlled comparison of aggregates, not a cross-database join. Do not create a persistent shared voter/ballot identifier to reconcile them.

Produce a sanitized reconciliation result:
- province;
- registered voter count;
- check-ins marked voted;
- ballot count;
- sum of party tallies;
- pass/fail;
- discrepancy category;
- check time/batch reference where safe.

Never expose individual ballot rows or voter identities to analysts. Define and document how timing/batching protects privacy. Reconciliation must not falsely claim that a numerical match proves that every ballot was cast by the correct person.

---

# 7. Existing frontend integration requirements

Before changing frontend code, clone and establish the source of truth:
1. Obtain the exact frontend Git repository URL and required branch from the project owner or project handover. Never guess a repository URL or clone a similarly named project.
2. Clone it into a clearly named `frontend/` directory (or preserve its existing monorepo location if the repo already contains a defined workspace). Do not clone inside another Git repository in a way that accidentally creates an unmanaged nested repository.
3. Record remote, branch, commit SHA, package manager, runtime versions, and original working-tree status. Preserve the upstream remote; use a feature branch for integration work.
4. Read the repository README and setup instructions. Install dependencies using the lockfile and the repository's package manager; do not regenerate or replace the lockfile without a reason.
5. Run the original build and available tests before edits. Record baseline failures separately from regressions introduced by integration.
6. Inventory both frontend applications and their current routes.
2. Identify existing screens, components, state stores, forms, chart components, API clients, and styles.
3. Identify current mock data and hard-coded values.
4. Identify existing loading, error, and success states.
5. Map every frontend interaction to an API contract.
6. Preserve current layout and design unless an identified usability/security defect requires a change.

Create a frontend-to-backend integration matrix before coding. For every existing screen/action, record: current component and route, current data source/mock, expected user action, FastAPI endpoint/method, request schema, response schema, auth requirement, error states, and automated test. Keep existing user journeys and UI components; replace mock/static data with API-backed state incrementally.

Implement the backend contract first or in a coordinated vertical slice, then connect the matching frontend flow. Do not make frontend assumptions about endpoint names or payload shapes. Keep OpenAPI as the machine-readable contract and generate/maintain frontend TypeScript types from it if the frontend is TypeScript. Do not hand-maintain contradictory duplicate DTO definitions.

Implement or complete:
- shared typed API client within each frontend app;
- environment-based API base URL;
- request cancellation/timeouts where appropriate;
- typed response/error models;
- safe retry policy (never blindly retry non-idempotent ballot requests);
- authentication/session bootstrap for analyst app;
- protected analyst routes;
- login, locked-account, session-expired, and logout states;
- terminal authentication/configuration states;
- voter ID input that preserves leading zeros;
- validation and clear rejection messages;
- ballot selection and explicit confirmation;
- submission-in-progress state and duplicate-click prevention;
- successful vote confirmation;
- complete voter terminal reset after vote submission or session abandonment;
- no voter ID, HMAC, token, or previous voter's data left in browser storage, state, cache, or logs;
- live aggregate charts with reconnect and stale-data handling;
- accessible focus management, keyboard navigation, labels, and contrast ratio of at least 4.5:1 for normal text.

The voter and analyst applications must remain separate deployable frontend applications. A voter browser must not download analyst routes or analyst dashboard bundles. Verify this in the build output and route structure, not merely by hiding navigation links.

Do not put sensitive values in URL query parameters, browser analytics, error-reporting breadcrumbs, or client logs.

---

## 7.1 Required vertical-slice integration order

Implement and verify end-to-end slices in this order. Each slice includes database migration/query, domain/application service, FastAPI route/schema, automated tests, and the corresponding existing frontend integration. Do not build all UI calls against placeholder endpoints.

1. **Environment and database connectivity:** configuration validation, separate Project A/B pools, health checks that reveal availability without leaking connection details, migrations, and local Docker parity.
2. **Reference data:** provinces and parties in the correct database(s), exact source names/codes/assets, deterministic seed scripts, and integrity checks.
3. **Voter import:** CSV profiling, dry run, HMAC generation, Project A import, idempotency, post-import verification, and sanitized report.
4. **Terminal setup:** terminal authentication, province assignment, official PIN flow, and voter UI terminal-ready state.
5. **Voter check-in:** input validation, HMAC lookup, terminal province enforcement, atomic eligibility transition, typed rejection outcomes, and frontend messages.
6. **Token handoff:** signed short-lived anonymous token, frontend in-memory handling, expiry/error handling, and no browser persistence of sensitive token material beyond the necessary active voting step.
7. **Ballot casting:** party reference loading, selection/confirmation UI, Project B atomic insert+tally transaction, replay/timeout handling, success screen, and terminal reset.
8. **Analyst authentication:** Argon2id credentials, lockout, secure cookie/session lifecycle, protected dashboard route, logout, and CSRF.
9. **Analytics and SSE:** aggregate query contracts, dashboard initial load, SSE refresh notifications/aggregate snapshots, reconnect, stale state, and under-two-second target verification.
10. **Audit/reconciliation:** hash-chain verification, aggregate reconciliation, visible sanitized operational status, and failure alerts.

A slice is complete only when the browser workflow uses the real backend and both the database state and test evidence confirm the expected behaviour. Use synthetic data in tests; never expose the original CSV values in browser developer tools or test logs.

## 7.2 API and frontend integration discipline

- Use REST JSON endpoints for request/response workflows and SSE for one-way analyst dashboard updates. Do not use SSE for voter submission or command requests.
- Define Pydantic request/response schemas for every endpoint. Never serialize database rows/entities directly.
- Keep the frontend's API base URL in environment configuration. Provide safe examples with placeholder values only; commit `.env.example`, never real `.env` files.
- Use credentials/cookie settings deliberately for cross-origin deployment (`credentials: include`, explicit allowed origins, secure cookie configuration). Do not use wildcard CORS with credentials.
- Use CSRF tokens or an equivalent robust same-site strategy for state-changing analyst cookie requests.
- Do not place voter IDs, signed ballot tokens, session IDs, or sensitive values in URLs, analytics telemetry, browser storage, or logs.
- Keep ballot tokens in memory for the active flow; clear them on completion, expiry, cancellation, reload, or terminal reset. Explain the lost-token recovery limitation rather than persisting them insecurely.
- Treat client validation as usability only; repeat all authoritative validation and business rules on the server.
- Use explicit frontend state machines for terminal/check-in/ballot states so invalid transitions (e.g. selecting a party before successful check-in) cannot be triggered by stale UI state.
- Ensure the frontend handles timeout after ballot submission as an uncertain outcome. It must not tell the voter to start a new check-in or silently submit a new token; it should safely retry/query the idempotent outcome using the original token according to the backend contract.
- SSE messages must contain aggregate data or a non-sensitive refresh/version signal only. No voter/ballot event identifiers, exact per-ballot timestamps, party choice tied to an event, or token claims.

# 8. Suggested modular backend structure

Use Python 3.12+ and FastAPI. Adapt the exact layout to the repository if it has a sound convention, but preserve the same separation of responsibilities. Do not create a second backend stack.

## FastAPI/Python option

```text
backend/
├── app/
│   ├── main.py
│   ├── config/
│   │   ├── settings.py
│   │   └── logging_config.py
│   ├── api/
│   │   ├── dependencies.py
│   │   ├── exception_handlers.py
│   │   └── v1/
│   │       ├── router.py
│   │       ├── terminal_routes.py
│   │       ├── voter_routes.py
│   │       ├── ballot_routes.py
│   │       ├── analyst_auth_routes.py
│   │       ├── analytics_routes.py
│   │       └── health_routes.py
│   ├── domain/
│   │   ├── voter/
│   │   ├── terminal/
│   │   ├── ballot/
│   │   ├── analyst/
│   │   ├── election/
│   │   └── audit/
│   ├── application/
│   │   ├── services/
│   │   ├── use_cases/
│   │   └── interfaces/
│   ├── infrastructure/
│   │   ├── database/
│   │   │   ├── project_a_connection.py
│   │   │   ├── project_b_connection.py
│   │   │   └── transaction.py
│   │   ├── repositories/
│   │   ├── cryptography/
│   │   │   ├── hmac_service.py
│   │   │   ├── ballot_token_service.py
│   │   │   └── password_hasher.py
│   │   ├── sessions/
│   │   └── event_publisher/
│   ├── schemas/
│   ├── exceptions/
│   └── cli/
│       └── import_voters.py
├── tests/
│   ├── unit/
│   ├── integration/
│   ├── contract/
│   ├── security/
│   ├── concurrency/
│   └── end_to_end/
├── pyproject.toml
├── requirements.txt
└── Dockerfile
```

## Object-oriented design expectations

Use OOP to model real responsibilities, not to create unnecessary class layers.

- Encapsulate domain invariants in domain objects/value objects where appropriate.
- Define interfaces for repositories, token signing/verification, HMAC calculation, password hashing, session storage, and event publishing.
- Use dependency injection.
- Keep services focused on one use case or cohesive responsibility.
- Use composition over inheritance unless inheritance expresses a genuine subtype relationship.
- Avoid god classes, global mutable state, service locators, circular dependencies, and anemic classes that merely duplicate database rows without enforcing any domain rule.
- Keep API DTOs separate from database/domain models.
- Use explicit transaction boundaries.
- Do not hide critical SQL concurrency logic behind an abstraction that makes it impossible to review.
- Do not add an ORM. The architecture decision in the proposal favours plain parameterized SQL so critical voting logic remains visible and reviewable.

## Inline comments

Write comments that explain **why**, not comments that merely repeat the code.

Good comment:
```python
# The guarded UPDATE is the concurrency boundary: concurrent requests
# cannot both change the same voter from not-voted to voted.
```

Poor comment:
```python
# Update voter
```

Add comments around:
- security boundaries;
- HMAC input encoding and key handling;
- token claim validation;
- transaction boundaries;
- replay prevention;
- concurrency controls;
- audit-chain canonicalization;
- recovery/idempotency decisions;
- non-obvious SQL constraints.

Do not comment every line. Keep names and methods self-explanatory.

---

# 9. Database integration and migration requirements

Inspect the actual Supabase schemas and existing SQL files before generating new migrations. Do not assume that a previous proposed schema has already been executed or that it exactly matches the live database.

Maintain separate migration histories for Project A and Project B. Make migrations versioned, repeatable where appropriate, and safe to apply in a clean local environment.

## Project A expected concepts
- `province`
- `voter` (`id_hmac`, `province_code`, `has_voted`)
- `terminal`
- `analyst` (Argon2id password hash, failed attempts, lockout, active state)
- `audit_log` (append-only hash chain)
- server-side analyst session storage if database-backed sessions are selected

## Project B expected concepts
- `province`
- `party`
- `ballot` (random ballot ID, province, party, unique token nonce)
- `tally` (province + party aggregate counts)
- approved aggregate views/functions for analyst reporting

Constraints and indexes must support actual access patterns:
- primary/foreign keys;
- unique HMAC;
- unique token nonce;
- non-negative tally checks;
- `published_votes <= votes` if that remains the chosen publication model;
- appropriate province/party indexes;
- lockout and active-state indexes where useful;
- constraints preventing invalid province/party references.

Ensure tally rows are initialized for every valid province/party combination. Provide a safe seed/upsert strategy for reference data.

## Permissions

- RLS enabled on every table exposed through Supabase APIs.
- No public/anonymous access to election data.
- Avoid broad grants to application roles.
- Prevent direct ballot insert and tally update from bypassing the controlled ballot transaction.
- Ensure the function owner has only the privileges required by the function.
- Do not mistake `SECURITY DEFINER` for automatic safety; set a fixed safe `search_path`, validate all inputs, restrict execute privileges, and review function ownership.
- Create a genuinely read-only aggregate analytics role/path. It must not read raw ballot or voter rows.
- Test grants and policies using the actual roles, not just the privileged service connection.

## Local demonstration

The public GitHub repository must be runnable without the team's hosted Supabase credentials.

Provide Docker Compose with:
- two separate PostgreSQL containers/databases representing Project A and Project B;
- separate database users/roles and passwords;
- health checks;
- migration/seed execution;
- backend service;
- frontend services or documented frontend dev commands.

Do not silently make local mode use one database with schemas that erase the physical separation. The local setup must preserve two independent database instances/containers.

Seed only synthetic demonstration data. Do not commit the real voter CSV, actual analyst passwords, production HMAC keys, or hosted Supabase credentials.

---

# 10. Exception handling and API error design

Exception handling is a first-class requirement.

Implement:
- a centralized exception hierarchy;
- centralized API exception handlers/middleware;
- structured, sanitized server logs;
- stable machine-readable error codes;
- safe user-facing messages;
- correct HTTP status codes;
- request correlation IDs that do not contain identity information;
- transaction rollback on failure;
- explicit handling for connection failures, timeouts, pool exhaustion, constraint violations, serialization/deadlock errors, invalid credentials, expired sessions, token validation failures, and unexpected exceptions.

Never return:
- stack traces;
- SQL statements or parameters;
- database hostnames/credentials;
- raw exception text;
- cryptographic secrets;
- HMAC values;
- token contents;
- passwords;
- individual ballot records.

Suggested error response:
```json
{
  "error": {
    "code": "VOTER_ALREADY_VOTED",
    "message": "This voter has already completed check-in.",
    "requestId": "non-identifying-correlation-id"
  }
}
```

Adapt messages to the SRD's requirement for clear voter rejection reasons. Do not reveal unnecessary information to unauthenticated callers.

## Failure scenarios that must be designed, not ignored

- Project A unavailable.
- Project B unavailable.
- Either connection pool exhausted.
- Request timeout before transaction begins.
- Transaction commits but HTTP response is lost.
- Duplicate request arrives concurrently.
- Ballot inserted but tally update fails (must roll back).
- Tally row missing.
- Audit write fails.
- Audit chain is invalid.
- Token expires during a user interaction.
- Client disconnects during ballot submission.
- SSE connection drops.
- Analyst session expires during dashboard use.
- Account is locked during concurrent login attempts.
- HMAC/signing key missing or misconfigured.
- Database migration is incomplete.
- One Supabase free-tier database has paused.
- A reference province or party is missing.
- Reconciliation detects a discrepancy.

Do not retry non-idempotent operations blindly. Use bounded retries with exponential backoff and jitter only where safe. Database operations must have clear idempotency semantics.

---

# 11. Security controls and privacy checklist

Implement and test the following.

## Identity and secrets
- Voter IDs always treated as strings.
- HMAC-SHA256, never plain SHA-256 for voter ID storage.
- Dedicated HMAC key and dedicated ballot signing key.
- Keys held outside code and both databases.
- Argon2id for analyst passwords.
- No plaintext passwords, raw voter IDs, or keys in logs/files.
- Key rotation/re-provisioning procedure documented.

## Authentication and authorization
- Terminal credentials validated server-side.
- Official PIN protected and never logged.
- Analyst login with 8-character alphanumeric identifier and Argon2id.
- Lockout after five consecutive failures.
- Server-side authorization on every protected endpoint.
- Secure HttpOnly analyst session cookies.
- CSRF defence for cookie-authenticated writes.
- Session revocation and expiry.
- Strict role separation.

## API and browser
- TLS.
- Exact CORS allow-list for both frontend origins.
- Strict Pydantic/.NET request validation.
- Parameterized SQL.
- Rate limiting.
- Request-size limits.
- Security headers.
- No sensitive data in browser storage, URLs, analytics, or logs.
- Separate voter and analyst frontend builds.

## Database
- Two physically separate PostgreSQL databases.
- RLS on every exposed table.
- Least-privilege roles.
- Analyst read-only aggregate access.
- Atomic check-in.
- Atomic ballot + tally transaction.
- Unique nonce replay protection.
- Append-only hash-chained audit log.
- Backups and migration documentation.

## Privacy
- Never log party choice with voter identity.
- Never store a shared voter/ballot identifier.
- No precise per-voter timestamps that can correlate check-in and ballot.
- Batch dashboard updates as appropriate.
- Analysts see aggregates only.
- Do not expose individual ballots through API, SQL views, or frontend bundles.

---

# 12. API contract and frontend compatibility

Before implementation, inspect the current frontend and produce an API contract table. For each endpoint document:
- method and route;
- purpose;
- authentication/role;
- request schema;
- response schema;
- validation;
- error codes/statuses;
- database touched;
- audit event;
- idempotency/retry behaviour;
- corresponding frontend screen/component.

Potential endpoint groups (adapt to actual frontend):
- `POST /api/v1/terminal/authenticate`
- `GET /api/v1/terminal/configuration`
- `PUT /api/v1/terminal/province`
- `POST /api/v1/voters/check-in`
- `POST /api/v1/ballots`
- `POST /api/v1/analyst/login`
- `POST /api/v1/analyst/logout`
- `GET /api/v1/analyst/session`
- `GET /api/v1/analytics/national`
- `GET /api/v1/analytics/provinces`
- `GET /api/v1/analytics/provinces/{province_code}`
- `GET /api/v1/analytics/stream` (SSE only if selected)

Do not implement endpoints merely because they appear in this list. Match the existing frontend's actual user journeys and the SRD.

Version the API and keep schemas typed. Generate or maintain OpenAPI documentation. Add contract tests so backend response changes cannot silently break the frontend.

---

# 13. Testing strategy and acceptance criteria

Do not call a feature complete because the endpoint returns HTTP 200. Every requirement must have automated tests and traceability.

## Unit tests
- 13-digit validation.
- Leading-zero preservation.
- Province mapping.
- HMAC determinism and input encoding.
- Token signing/verification and expiry.
- Argon2id password verification.
- Lockout calculations.
- Domain state transitions.
- Error mapping.
- Audit canonical serialization and hash calculation.
- Analytics aggregation logic where not performed in SQL.

## Integration tests
- Project A repository operations.
- Project B repository operations.
- Migration from an empty database.
- Voter import and idempotent rerun.
- Check-in database function.
- Ballot transaction and tally update.
- Analyst session persistence and revocation.
- Audit append and chain verification.
- Aggregate-only analytics permissions.
- RLS and database grants.

## Concurrency tests
- 20 simultaneous check-in attempts for one voter: exactly 1 success, 19 rejected.
- Concurrent attempts for different voters do not interfere.
- Two submissions with the same token nonce: at most one ballot and one tally increment.
- Concurrent ballot submissions for the same province/party produce correct tally.
- Concurrent analyst failed logins cannot bypass the five-attempt lockout.
- Concurrent audit writes preserve a valid hash chain.

## Security tests
- Unknown voter.
- Wrong province.
- Already-voted voter.
- Invalid terminal credential.
- Inactive terminal.
- Incorrect official PIN.
- Analyst route accessed without analyst session.
- Voter/terminal credential used against analyst route.
- Analyst session used against voter/terminal route.
- Five failed analyst logins lock the account.
- Expired, altered, malformed, wrong-province, and reused token.
- SQL injection payloads are treated as data.
- CORS rejects unapproved origins.
- Rate limits are enforced.
- No raw voter ID/HMAC/token/party choice appears in logs.
- Analyst database role cannot read raw ballot or voter tables.
- Audit row alteration/deletion/reordering fails verification.

## End-to-end acceptance tests
- Registered voter with a leading-zero ID can complete the flow.
- Unregistered voter is rejected with no check-in update.
- Wrong-province voter is rejected with no check-in update.
- Previously checked-in voter is rejected.
- Valid voter can select and confirm one party.
- Terminal resets completely after a successful ballot.
- Network loss after check-in follows the same-token retry policy.
- Lost-token event is logged only by province and time.
- Analyst can sign in and view national/provincial aggregates.
- Analyst cannot see individual voter or ballot records.
- Dashboard receives aggregate updates within the 2-second target under the demo test conditions.
- Reconciliation detects a deliberately introduced discrepancy.
- Both applications, backend, and both databases remain responsive during a 10-minute demo test.

## Dataset verification
- All 100 sample voters import.
- All 20 leading-zero IDs remain valid.
- 25 voters exist in each province.
- No raw voter IDs are stored.
- All stored HMACs have the expected format.
- Ten analyst accounts are provisioned with Argon2id hashes; no plaintext passwords are committed.

Tests must use synthetic identities and safe fixtures. Never print actual voter IDs in test failure output.

---

# 14. Analytics design requirements

Use SQL aggregation for database-backed election totals. Do not load all individual ballots into Pandas to calculate dashboard totals.

Recommended aggregate concepts:
- registered voters by province from Project A;
- check-ins marked voted by province from Project A;
- ballot count by province from Project B;
- party tally by province from Project B;
- national aggregate derived from approved aggregate queries.

Keep these as separate aggregate queries and combine only at the service/reporting layer for reconciliation. Do not join individual rows across the two databases.

The analyst query path must be read-only and restricted to aggregate functions/views. Do not expose ballot-level data even temporarily to the analyst API.

For charts:
- reuse the frontend's existing chart library;
- use Recharts if it is already the selected proposal implementation;
- use Chart.js only if the existing frontend already uses it or the team approves a documented change;
- Pandas is not a chart-rendering library and should not be added for this purpose.

The backend should return chart-friendly typed data, e.g. labels, series, counts, percentages only where meaningful, ranking, and `updatedAt`/batch metadata that does not expose per-vote timing.

---

# 15. Observability, performance, and operational readiness

Implement:
- structured logs with severity levels;
- request correlation IDs;
- metrics for API latency, errors, connection-pool health, import counts, rejected check-ins, ballot transaction outcomes, SSE connections, and reconciliation status;
- privacy-safe audit events;
- health/readiness endpoints that do not reveal secrets or internal topology;
- bounded connection pools;
- transaction timeouts;
- graceful shutdown;
- safe database reconnection;
- rate limits;
- startup configuration validation.

Do not log raw request bodies for voter check-in, ballot casting, or analyst login.

The SRD requires:
- check-in-to-vote confirmation under 3 seconds;
- dashboard updates within 2 seconds;
- 10-minute demonstration availability.

Measure these with repeatable local tests and report actual results. Do not claim targets are met without test evidence.

Before the demo, provide a checklist to query/warm both Supabase databases because free-tier services may pause after inactivity.

---

# 16. Documentation deliverables

Create or update the following repository documentation:

```text
docs/
├── architecture/
│   ├── system-architecture.md
│   ├── data-flow.md
│   ├── database-architecture.md
│   ├── security-architecture.md
│   ├── privacy-and-anonymity.md
│   └── failure-recovery.md
├── data-management/
│   ├── voter-provisioning.md
│   ├── voter-import-process.md
│   ├── database-seeding.md
│   └── data-dictionary.md
├── api/
│   ├── endpoint-specification.md
│   └── error-catalogue.md
├── testing/
│   ├── test-strategy.md
│   ├── security-test-plan.md
│   └── concurrency-test-plan.md
└── decisions/
    ├── ADR-001-backend-stack.md
    ├── ADR-002-database-separation.md
    ├── ADR-003-analyst-authentication.md
    ├── ADR-004-token-design.md
    └── ADR-005-live-analytics-transport.md
```

Keep the documentation synchronized with the actual implementation. Include Mermaid diagrams for:
- system context;
- container architecture;
- voter provisioning;
- check-in sequence;
- ballot casting sequence;
- analyst authentication;
- analytics update flow;
- database ERD;
- failure/recovery flows.

The README must allow a judge to run the prototype locally without the team's cloud credentials. Explain configuration, migrations, seed data, test execution, frontend startup, backend startup, and demonstration accounts. Use synthetic credentials only.

---

# 17. Required implementation workflow

Work in controlled phases. Do not generate the entire application in one uncontrolled pass.

## Phase 0 — Repository, source, frontend clone, CSV, and Supabase audit (NO CODE CHANGES)

1. Read the supplied Proposal and SRD completely; record requirements and conflicts.
2. Obtain and clone the exact existing frontend repository/branch; record its remote, branch, commit SHA, and baseline build/test results.
3. Locate the original `voter_data.csv`; profile it without printing IDs and report missing, malformed, duplicate, and conflicting data as sanitized counts.
4. Inspect both already-created Supabase projects, schemas, roles, RLS policies, extensions, migrations, and reference data using owner-provided access. Never request or expose credentials in chat or commit them.
5. Verify which tables and columns already exist versus which are merely proposed; do not assume schema creation has happened just because projects exist.
6. Map existing frontend screens to required workflows and draft the field-level data-flow map.
7. Inspect existing backend files, if any, and identify current API calls, mocks, chart library, authentication gaps, and integration assumptions.
8. Produce:
   - repository and cloned-frontend provenance inventory;
   - existing frontend flow map;
   - source-document conflict list;
   - backend/frontend integration map;
   - requirement traceability matrix;
   - security gap assessment;
   - prioritized implementation plan;
   - explicit questions requiring owner decisions.

Do not modify code during Phase 0. Do not overwrite the existing frontend.

## Phase 1 — Architecture decisions and contracts

1. Record the already-approved ADR-001 (Python/FastAPI) and ADR-005 (SSE); do not ask the owner to choose again.
2. Define domain boundaries and class responsibilities.
3. Define database access strategy and least-privilege roles.
4. Define authentication/session approach.
5. Define API contracts.
6. Define token lifecycle and retry/recovery semantics.
7. Define audit-chain format and append concurrency.
8. Define aggregate analytics and reconciliation queries.
9. Update diagrams and documentation.

Do not start feature implementation until critical privacy/security decisions are resolved.

## Phase 2 — Database foundation

1. Inspect the actual schemas of both Supabase projects and reconcile them with the required data-ownership model.
2. Create/apply separate versioned migrations for Project A and Project B only for missing or incorrect objects.
3. Verify physical database separation.
4. Add constraints, indexes, functions, views, grants and RLS.
5. Add local Docker Compose with two independent PostgreSQL containers.
6. Apply migrations from a clean state.
7. Add schema and permission tests.
8. Seed reference data.

## Phase 3 — Backend foundation

1. Add typed configuration and environment validation.
2. Add separate database connection pools.
3. Add repository interfaces and implementations.
4. Add domain exceptions and centralized API exception handlers.
5. Add structured sanitized logging.
6. Add health/readiness endpoints.
7. Add unit/integration test infrastructure.

## Phase 4 — Voter provisioning

1. Profile the exact original CSV and document source-to-domain mapping and validation rules.
2. Implement dry-run and transactional/idempotent CSV import into Project A only.
3. Validate 13-digit string IDs and leading zeros without printing identifiers.
4. Generate HMAC values using the same shared service used by live check-in.
5. Add duplicate/conflict checks and safe rerun behaviour.
6. Test locally with synthetic fixtures, then import the supplied original dataset into the explicitly confirmed Project A environment.
7. Verify counts, province distribution, and second-run idempotency.
8. Document the hosted Project A import procedure and sanitized report.
9. Never expose real CSV or secrets in Git.

## Phase 5 — Core voting workflows

Implement and test in this order:
1. terminal authentication/configuration;
2. terminal province change + audit;
3. voter check-in atomicity;
4. token issuance and validation;
5. ballot cast transaction and nonce replay prevention;
6. retry/lost-token handling;
7. terminal reset behaviour.

Do not proceed if concurrency and privacy tests fail.

## Phase 6 — Analyst access and analytics

1. Analyst import/provisioning with Argon2id.
2. Analyst login, lockout, cookie session, CSRF, logout.
3. Role-protected aggregate endpoints.
4. Provincial and national queries.
5. Live updates through the approved SSE design.
6. Reconciliation and discrepancy alerts.
7. Aggregate-only database permission tests.

## Phase 7 — Frontend integration

1. Integrate the cloned existing frontend incrementally using the frontend-to-backend matrix and vertical-slice order.
2. Replace mock data with live API data only after each endpoint contract and test is ready.
3. Integrate the voter frontend with the API.
4. Integrate the analyst frontend with authentication.
3. Preserve current design and chart components.
4. Add loading, error, empty, retry and expired-session states.
5. Implement full terminal reset and privacy cleanup.
6. Verify separate builds and route boundaries.
7. Add contract and end-to-end tests.

## Phase 8 — Hardening and demo readiness

1. Run full test suite.
2. Run concurrency tests.
3. Run security tests.
4. Run reconciliation fault-injection tests.
5. Test 10-minute demonstration availability.
6. Verify free-tier database wake-up procedure.
7. Verify README-only local setup.
8. Review secrets, Git history, logs and frontend bundles.
9. Produce a final requirement traceability report and known-limitations list.

---

# 18. AI coding agent operating rules

These rules are mandatory throughout implementation.

## Before each task
- State the exact files/modules to inspect.
- State the requirement IDs being implemented.
- State the expected behaviour and acceptance tests.
- Identify security/privacy implications.
- Identify whether a migration or API contract change is required.

## While implementing
- Make small, coherent changes.
- Follow existing naming and formatting conventions.
- Use OOP and dependency injection.
- Add meaningful inline comments for non-obvious decisions.
- Add tests with the implementation, not later.
- Never weaken a security control to make a test pass.
- Never replace real database integration with mock-only success.
- Never silently change API response shapes used by the frontend.
- Never add dependencies without explaining why.
- Do not create speculative abstractions or over-engineer the prototype.
- Do not make unrelated visual changes.

## After each task
Provide an implementation report:

1. **Implemented:** files and behaviours changed.
2. **Requirements covered:** exact IDs.
3. **Database changes:** migrations, functions, constraints, grants.
4. **Frontend integration:** routes/components/contracts affected.
5. **Tests executed:** exact commands and results.
6. **Security review:** secrets, logging, authorization, privacy.
7. **Known gaps:** anything not implemented or not verified.
8. **Manual verification:** exact steps for a developer/judge.
9. **Next task:** one clearly scoped next milestone.

Never state “complete”, “secure”, “working”, or “tested” unless the corresponding code and test evidence support that claim.

If a test fails:
- reproduce it;
- identify the root cause;
- fix the underlying issue;
- add a regression test;
- rerun the relevant suite;
- report the original failure and final result.

If repository evidence conflicts with the prompt or documents, stop and explain the conflict rather than silently overwriting established behaviour.

---

# 19. Definition of done

The backend/database integration is complete only when:

- Both frontend applications use the real backend rather than mock data for required workflows.
- The two PostgreSQL databases remain physically separate.
- All 100 sample voters can be provisioned with leading zeros preserved.
- Voter IDs are stored only as keyed HMACs.
- Exactly one of 20 concurrent same-voter check-ins succeeds.
- Wrong-province, unregistered, and already-voted attempts are rejected correctly.
- Ballot tokens are signed, short-lived, province-bound, and replay-protected.
- Ballot insertion and tally increment are atomic.
- Network retry cannot double-count a ballot.
- Analyst passwords use Argon2id and five failed attempts trigger lockout.
- Analyst sessions use secure HttpOnly cookies and protected routes.
- Analyst data access is aggregate-only and read-only.
- Voter and analyst applications remain separate builds/security boundaries.
- Live dashboard updates meet the measured 2-second demo target.
- Audit hash-chain tampering is detected.
- Reconciliation catches discrepancies and triggers a review alert.
- Logs and analytics contain no voter-to-ballot correlation data.
- All required exception paths are handled safely.
- Docker Compose starts two independent PostgreSQL instances and the application locally.
- A judge can follow the README without team cloud credentials.
- Unit, integration, contract, security, concurrency, and end-to-end tests pass.
- Documentation accurately describes what has actually been implemented and its limitations.

---

# 20. Start now

**Begin with Phase 0 only. Do not write or modify code yet.**

Inspect the repository and source documents. Return a concise but thorough engineering audit with:

1. Confirmed repository structure and current frontend stack.
2. Existing frontend routes and user journeys.
3. Existing charting library and analytics components.
4. Existing backend/database implementation.
5. Conflicts between the proposal, SRD, and current repository.
6. Authentication recommendation that respects the analyst-ID/Argon2id/HttpOnly-cookie requirements.
7. Exact backend/frontend API integration plan.
8. Database security and permission gaps.
9. A prioritized, test-driven implementation roadmap.
10. Decisions that require my approval before coding.

Do not assume that the frontend should be rebuilt. Do not assume that Supabase Auth is compatible with the required analyst login. Do not assume the proposal's C# stack and any Python architecture notes can be combined. Do not modify files until the Phase 0 audit and unresolved decisions have been reviewed.

**The goal is not merely to make the demo work. The goal is to build a coherent, explainable, testable software system in which every important security and data-integrity rule is enforced and demonstrable.**
