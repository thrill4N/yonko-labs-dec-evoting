# ADR-001: Python 3.12 + FastAPI Backend (No ORM)

- **Status:** Accepted
- **Decision:** Build the single modular-monolith backend with Python 3.12+, FastAPI, Pydantic v2, and Psycopg 3 using plain parameterized SQL.
- **Note on source conflict:** Early proposal drafts mentioned C# / ASP.NET Core. That stack is superseded per the SRD (Section 7) and project owner decision.
- **Rationale:** Explicit SQL keeps atomic double-vote prevention (`checkin_voter_atomic`), replay protection (`cast_ballot_atomic`), and least-privilege grants transparent and directly auditable.
