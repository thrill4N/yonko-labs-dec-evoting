# Yonko Labs: E-Voting System backend

One modular **FastAPI** service (Python 3.12, Pydantic, psycopg 3 with plain parameterised SQL) over **two physically separate PostgreSQL databases**:

| Database | Holds | Never holds |
|---|---|---|
| **Project A: voter registry** | `voter` (HMAC of ID, province, `has_voted`), `terminal`, `analyst`, `audit_log`, `election_state` | a ballot, a party choice, a raw ID |
| **Project B: ballot box** | `ballot` (random UUID, province, party, unique token nonce), `tally` | a voter hash, a timestamp, an insertion counter |

No code path opens both databases in one transaction. The only thing that passes from check-in to casting is an Ed25519-signed ballot token holding a random number, the province and an expiry.

## Run it (Docker, no cloud credentials)

```bash
cd yonko-evoting-backend
cp .env.example .env
python -m app.keys          # paste the three lines it prints over the placeholders in .env
docker compose up --build
```

- API docs: <http://localhost:8000/api/docs>
- Health (also wakes paused free-tier databases): <http://localhost:8000/api/health>
- Postgres: registry on `localhost:5441`, ballot box on `localhost:5442` (change with `REGISTRY_DB_PORT` / `BALLOT_DB_PORT`)

`docker compose up` creates both schemas and loads demo data. To start a fresh, unopened election with no votes:

```bash
docker compose run --rm migrate python -m app.seed --demo --reset --yes
```

Then run the frontends with `VITE_USE_MOCK=false` (see `../yonko-evoting-frontend/README.md`); Vite proxies `/api` to port 8000.

### Demo data (`--demo`)

| What | Value |
|---|---|
| Terminal PIN | `1234` (one terminal per province) |
| Analysts | `AN4829K1` and `AN000002` … `AN000010`, password `demo-pass` |
| Voters | 100 IDs, 25 per province. Voter *n* has ID `000000000000n` for n ≤ 20 (leading zeros) or `90000000000nn` for n > 20; province is Ballotia, Liberia, Votara, Franchisia in turn. |

So `0000000000001` and `9000000000021` vote in **Ballotia**, `0000000000002` in **Liberia**, `0000000000003` in **Votara**, `0000000000004` in **Franchisia**. Any ID not in that list is "not registered".

### The real dataset

Export the two sheets to CSV (kept out of git by `.gitignore`) and load them:

```bash
python -m app.seed --voters voters.csv --analysts analysts.csv --terminal-pin <official PIN>
```

IDs are read as text. If a spreadsheet has already dropped leading zeros, add `--pad-ids`. IDs are HMAC-hashed and passwords Argon2id-hashed on import; plain values are never stored.

## Run it without Docker

```bash
python -m venv .venv && .venv/Scripts/activate      # Linux/macOS: source .venv/bin/activate
pip install -r requirements-dev.txt
# point REGISTRY_DATABASE_URL / BALLOT_DATABASE_URL in .env at two PostgreSQL databases
python -m app.migrate
python -m app.seed --demo
python -m app --reload                                # http://127.0.0.1:8000/api/docs
```

On Windows use `python -m app` rather than calling `uvicorn` directly: psycopg's async driver needs the selector event loop, which `python -m app` sets up.

## Supabase (hosted)

1. Create **two** Supabase projects. Copy each one's connection string (with `?sslmode=require`) into `REGISTRY_DATABASE_URL` and `BALLOT_DATABASE_URL`.
2. Set `ANALYTICS_DB_PASSWORD` and run `python -m app.migrate`. This creates the schema, enables RLS on every table, and creates the read-only `dec_analytics` role. Set the two `*_ANALYTICS_DATABASE_URL` values to log in as that role.
3. `python -m app.seed --voters … --analysts … --terminal-pin …`
4. Set `ALLOWED_ORIGINS` to the frontend origin(s). If the frontend and API are on different sites, set `COOKIE_SAMESITE=none` (cookies stay `Secure`).
5. Before judging, hit `/api/health` so both projects are awake (NFR-3.2).

## Tests

The tests run against a real PostgreSQL server: they create and drop their own `dec_test_*` databases.

```bash
docker compose up -d registry-db       # or set TEST_ADMIN_URL to any superuser connection
pytest -q
```

They cover the SRD's quality requirements: 20 simultaneous check-ins with one ID give exactly 1 success and 19 rejections. Expired, altered and reused tokens are rejected. Sending the same ballot 10 times stores one ballot. All rejection reasons are tested, as are IDs with leading zeros. They also check that terminal and analyst credentials can't open each other's routes and that the analyst lockout works. Editing one audit row breaks the chain. Reconciliation is checked, the analytics role can read only aggregates, and RLS is on for every table. CI runs them on every push that changes the backend (`.github/workflows/backend.yml`), then starts the full Docker stack and runs `scripts/smoke_test.py` against it.

## How the rules are enforced

| Rule | Where |
|---|---|
| One vote per person | Check-in locks the voter's row with `SELECT … FOR UPDATE` inside one transaction ([app/routers/voting.py](app/routers/voting.py)). If two terminals send the same ID at once, the second waits for the first to commit, then sees it has already voted. Different IDs lock different rows and never wait for each other. A waiting request gives up after `CHECKIN_LOCK_TIMEOUT_MS` (default 5 s) with `503`, saving nothing. The `UPDATE` still requires `has_voted = false` as a second guard, and a trigger stops anyone un-marking a voter. |
| One ballot per token | `UNIQUE (token_nonce)` + `INSERT … ON CONFLICT DO NOTHING`. Ballot and tally update commit in one transaction. Re-sending the same ballot is answered "recorded". Reusing a token for a different party gets `409`. |
| Ballot can't be traced to a voter | Separate databases. The ballot row has no timestamp or voter data, and its UUID is random. Tallies reach analysts in batches (`published_votes`, every `PUBLISH_INTERVAL_SECONDS`), so the dashboard can't be used to time a ballot. |
| Voting window | The `election_state` row is read `FOR SHARE` during check-in, so a close waits for in-flight check-ins. Triggers allow only `not_open → open → closed`. A token issued before closing can still be cast until it expires (default 3 min). |
| Roles | Terminal bearer tokens and the analyst cookie are signed with different derived keys, so neither credential passes the other role's check. |
| Analyst sign-in | Argon2id. 5 failures lock the account for `ANALYST_LOCK_MINUTES`. Unknown IDs count down the same way and take the same time. HttpOnly, Secure, SameSite cookie. Rate limits on sign-in, PIN entry and check-in. |
| Aggregates only | Results, reconciliation and audit reads use the `dec_analytics` role. It can `SELECT` only the `v_*` views, not `voter`, `ballot`, `analyst` or `tally`. |
| Tamper-evident audit | Each entry stores `sha256(prev_hash + entry)`, and triggers block `UPDATE`/`DELETE`. Entries hold the province, the reason and analyst IDs, never a voter ID, hash, token nonce or party. |
| Reconciliation | For every province, ballots must equal the tally sum, and neither may exceed the number of voters marked. Checkpoints are written to the audit log every `CHECKPOINT_INTERVAL_SECONDS` when the counts change, and at close. A gap sets `alert: true`. |

## API

All routes are under `/api` and match the contract in `../yonko-evoting-frontend/README.md`.

| Route | Auth | Notes |
|---|---|---|
| `GET /election/status` | none | |
| `GET /results/final` | none | `403` until voting closes |
| `GET /health` | none | pings both databases |
| `POST /terminal/setup` | PIN | `{province, pin}` → `{terminalToken}` |
| `POST /checkin` | terminal | `{idNumber}` → `{ballotToken, expiresAt}` or `{reason}` (`403` not_registered / wrong_province, `409` already_voted / voting_not_open / voting_closed) |
| `POST /ballots` | terminal | `{ballotToken, party}` → `201`, `200` (same ballot re-sent), `410` expired, `409` token used, `403` invalid |
| `POST /audit/lost-token` | terminal | `204`, logs province and time only |
| `POST /analyst/login` | none | `200` and cookie · `401 {reason, attemptsLeft}` · `423 {reason: "locked"}` |
| `POST /analyst/logout`, `GET /analyst/me` | analyst | |
| `GET /results`, `GET /results/stream` (SSE, event `totals`) | analyst | |
| `GET /audit`, `POST /audit/verify` | analyst | chain check, reconciliation, latest 100 events |
| `POST /election/open`, `POST /election/close` | analyst | `409` if the move isn't allowed |

## Layout

```
app/
  main.py          app, CORS allow-list, security headers, background publisher
  config.py        settings from the environment
  crypto.py        ID HMAC, Ed25519 ballot tokens, session tokens, Argon2id
  db.py            the four connection pools (2 databases × service / analytics role)
  audit.py         hash-chained append, verification
  results.py       aggregates, reconciliation, batched publish + SSE broadcaster
  election.py      the open/close switch
  routers/         voting.py (terminal), analyst.py, public.py
  migrate.py       python -m app.migrate
  seed.py          python -m app.seed
  keys.py          python -m app.keys
sql/               registry.sql, ballot.sql, analytics_role.sql
tests/
```

## Known limits

- Run **one** API process: the rate limiter and the SSE broadcaster live in memory. Scaling out would need a shared store (e.g. Postgres `LISTEN/NOTIFY` or Redis).
- Signing out clears the cookie but doesn't revoke the token server-side. Sessions expire after `ANALYST_SESSION_HOURS`.
- The server operator could still correlate timing. Blind-signed tokens and a separately operated ballot box are listed as future work in the SRD.
