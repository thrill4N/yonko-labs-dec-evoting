# Democracy Land E-Voting System Prototype

**Team:** Yonko Labs  
**Event:** DEC Hackathon · December 2026  

A prototype electronic voting platform for the **Democracy Land Electoral Commission (DEC)**, covering four provinces and four political parties.

The supported application is one React/TypeScript SPA in `yonko-evoting-frontend/analyst-dashboard`, one FastAPI API in `backend/`, and two physically isolated PostgreSQL databases. The SPA serves the terminal workflow at `/polling` and analyst login/results/audit routes from the same origin. Both roles use the same typed frontend domain and API client; voter identity remains confined to Project A and anonymous ballots to Project B.

The root-level Express/Firebase app and original standalone frontend manifests are legacy prototypes. They are not built or started by Compose. Root Node scripts are explicitly named `legacy:*`; use the unified Compose instructions below for development and deployment.

---

## Team Members

| Member | Role |
| :--- | :--- |
| **Keletso Ramothibe** | Frontend · Requirements · Proposal |
| **Nkululeko Khalishwayo** | Database · Stack · GitHub |
| **Katleho Tsotetsi** | Backend · Architecture |

---

## Deliverables

| Deliverable | Type | Link |
| :--- | :--- | :--- |
| **Proposal (Presentation)** | PowerPoint | [Yonko Labs – E-Voting System Proposal.pptx](https://drive.google.com/file/d/1RLTJ_F6g5pPW-J3cs4nR_d7X2M0uytpk/view?usp=drive_link) |
| **Technology Stack** | PDF | [DEC E-Voting System — Tech Stack Rationale.pdf](https://drive.google.com/file/d/15nE4uzpDhRpOVihwX5wYNPSCPMG7A9pd/view?usp=drive_link) |
| **Software Requirements Document** | Word document | [E-Voting System – System Requirements Document.docx](https://drive.google.com/file/d/1tp8ag81tlMt_85Bk1x6PJADZIjIcusiT/view?usp=drive_link) |
| **Architecture Diagram** | JPG | [System Architecture](https://drive.google.com/file/d/1lEFYkUW0pwmoYn04TmnFcqhzXdeuVJ0o/view?usp=drive_link) |
| **Database ERD** | PDF | [Database ERD](./docs/database%20erd.drawio.pdf) |
| **UML Diagram** | JPG | [UML Diagram](./docs/uml.jpg) |
| **Repository** | Site | [Repository Link](https://github.com/thrill4N/yonko-labs-dec-evoting.git) |
---

## Technology Stack

Every technology choice favours **auditability, simplicity, and strict separation between voters and ballots**.

| Layer | Chosen | Why It Was Chosen | What We Passed On |
| :--- | :--- | :--- | :--- |
| **Frontend** | **One React + TypeScript (Vite) SPA + Recharts** | One deployable app provides role-specific terminal and analyst routes while sharing types, routing, and the API client. | **Next.js:** Server-side rendering adds complexity without helping a private terminal.<br>**Flutter:** The terminal runs in a browser, so a cross-platform UI kit is not needed. |
| **Backend** | **Python 3.12 + FastAPI + Pydantic** | Quick to build and test under hackathon time pressure. Every request is validated against a typed model, and FastAPI auto-generates interactive docs for judges. | **C# ASP.NET Core:** Capable and solid, but Python gets us to a tested prototype sooner. |
| **Data Access** | **psycopg 3 (plain, parameterised SQL)** | Keeps SQL explicit and readable so judges can inspect the exact single atomic statement that prevents double voting. | **An ORM:** Hides the exact concurrency and integrity SQL we want judges to audit. |
| **Database** | **PostgreSQL on Supabase (free tier, 2 projects)** | Voting rules are relational, so the database enforces integrity via keys, unique constraints, and atomic updates. Totals and rankings are simple grouped counts. Two separate projects physically isolate the voter registry from the ballot box. | **Firebase:** Weak at relational grouping and counting.<br>**MongoDB:** Pushes integrity rules into application code instead of the database.<br>**MySQL:** No clear advantage here; Supabase provides managed Postgres for free. |
| **Live Updates** | **Server-Sent Events (SSE)** | Data only needs to flow one way—from the server to the analyst dashboard. | **WebSockets:** Adds two-way channel overhead we do not need. |
| **Architecture & Hosting** | **Single modular API + Docker Compose + free tiers** | Keeps a prototype this size simple without microservice network failures, and costs nothing to run. | **Microservices:** Adds distributed failure modes with no benefit at this scale.<br>**Paid plans:** Unnecessary for 100 sample voters and 10 analysts; free services are warmed up before judging. |

### Core Design Principles
- **Physical isolation over logical separation:** Two separate Supabase projects mean there is no shared ID, row order, or transaction counter linking a voter to a ballot.
- **Database-enforced rules over app-code promises:** PostgreSQL with raw SQL (`psycopg 3`) handles race conditions (such as two terminals submitting the same ID at once) in one atomic `UPDATE`.
- **Minimal attack surface:** One SPA, one-way SSE instead of WebSockets, and one FastAPI API keep the prototype easy to secure, test, and explain.

---

## Key Security & Integrity Highlights

- **No double voting:** One atomic `UPDATE ... WHERE has_voted = false` in the voter registry plus a unique ballot token nonce in the ballot box.
- **Voter confidentiality:** Voter IDs are stored as text (preserving leading zeros) and saved only as keyed HMAC hashes. Analyst DB role is read-only and restricted to aggregate totals.
- **Analyst authentication:** Passwords are hashed with Argon2id, locked after 5 failed attempts, and protected by `HttpOnly`, `Secure` session cookies.
- **Tamper-evident audit log:** Append-only hash chain recording sign-ins, rejections, terminal province changes, and ballot box checkpoints.

## Run the unified local application

Docker Compose starts two isolated PostgreSQL databases, the FastAPI API, and one built SPA served by Nginx. Demo credentials and synthetic seed data are for local development only. Pass the empty `docker-compose.env.example` explicitly so Compose does not auto-load a repository `.env` that may contain external database credentials; this local topology uses only the database services declared below.

```powershell
docker compose --env-file docker-compose.env.example up --build -d
docker compose --env-file docker-compose.env.example exec backend python -m app.cli seed-demo
```

Open `http://localhost:5173`. Polling-terminal setup uses the local demo PIN `1234`; analyst sign-in uses the seeded analyst credentials documented by the local seed command. The terminal route is `/polling`; analyst sign-in is `/login`; analyst pages require the analyst's HttpOnly session cookie. Polling officials authenticate the terminal with the configured PIN and receive a province-bound terminal credential. Voters do not create accounts: check-in verifies voter eligibility, and analyst permissions are enforced server-side.

Stop services with `docker compose --env-file docker-compose.env.example down`; named database volumes remain. `docker compose --env-file docker-compose.env.example down -v` also deletes the local database volumes. The frontend serves `/api` through same-origin Nginx proxying to FastAPI, including analyst cookies and SSE; mock API implementations and the second frontend runtime have been removed.

### Import a reviewed voter CSV

CSV schema is `Id,Province`. The single supported importer is the Python CLI in `backend/`; it validates IDs as text, preserves leading zeroes, HMACs IDs before staging, checks existing assignments, batches transactional inserts into Project A only, and reports aggregate/sanitized outcomes. It never writes voter identity to Project B. It caps file size/row count and requires explicit target confirmation for writes. No voter file is included in the repository.

To validate without database writes, mount a local reviewed CSV read-only into a one-off backend container:

```powershell
docker compose --env-file docker-compose.env.example run --rm --no-deps -v "C:\path\to\voter_data.csv:/imports/voters.csv:ro" backend python -m app.cli import-voters --file /imports/voters.csv --dry-run
```

After reviewing the sanitized dry-run report and confirming that the configured target is the intended Project A database, commit explicitly:

```powershell
docker compose --env-file docker-compose.env.example run --rm -v "C:\path\to\voter_data.csv:/imports/voters.csv:ro" backend python -m app.cli import-voters --file /imports/voters.csv --confirm-target local-project-a
```

The Compose file is intentionally local-demo-only and uses its two isolated Postgres services. For a separate hosted deployment or direct backend/CLI run, use `backend/.env.example` as the configuration template, supply separate Project A/Project B connection values, distinct cryptographic keys, and an exact target label through the deployment environment. Do not expose `.env` values or import the attached production dataset during local checks.

## Database / authentication boundaries

- Project A stores HMACed voter identifiers, terminal registry, analysts/sessions, election lifecycle, and audit events.
- Project B stores anonymous ballots and tallies; it does not receive voter identifiers.
- Analysts authenticate with analyst ID/password and an HttpOnly, CSRF-protected session. Polling terminals authenticate with the official PIN and a short-lived terminal token scoped to a province. These are separate roles in one auth implementation, not separate apps or interchangeable credentials.
- The legacy root Express/Firebase prototype is not a supported runtime. Its Firebase analyst sign-in was superseded by the single database-backed analyst session flow. The supported migration is to seed/migrate analyst accounts to Project A and have authorized analysts use the analyst ID/password login.
