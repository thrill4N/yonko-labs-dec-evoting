# Yonko Labs: E-Voting System frontends

Fundedzani Hackathon #1, team Yonko Labs (Keletso Ramothibe, Nkululeko Khalishwayo, Katleho Tsotetsi).

Two separate React + TypeScript (Vite) apps:

| Folder | App | Dev port | Screens |
|---|---|---|---|
| `voter-portal/` | Voting terminal used at the polling station | 5173 | Terminal setup, Official menu, Enter ID, Rejected, Ballot, Confirm, Retry, Done |
| `analyst-dashboard/` | Results dashboard for analysts (Recharts) | 5174 | Sign-in, National overview, Province view, Audit & integrity |

## Run

Needs Node 18 or later.

```bash
cd voter-portal        # or analyst-dashboard
npm install
cp .env.example .env   # VITE_USE_MOCK=true runs without a backend
npm run dev
```

`npm run build` type-checks and builds to `dist/`.

Set `VITE_USE_MOCK=false` to talk to the FastAPI backend. In dev, Vite proxies `/api` to `http://localhost:8000`, so the backend should serve its routes under `/api` (or change `VITE_API_BASE`).

## One link for both apps

The two apps are still separate builds, so a voter's browser never downloads analyst code, but they deploy together on one domain:

- `/`: Voter Portal. The polling official sets the province and PIN, then picks **Cast vote** or **View analytics**. "Official menu" on the Enter ID screen returns to that choice.
- `/analytics/`: Analyst Dashboard (its own sign-in still applies).

From this folder:

```bash
npm run install:all   # installs both apps
npm run build         # builds both, then combines them into dist/
npm run preview       # serves dist/ on http://localhost:4173 like the host will
```

**Vercel:** import the repo, set Root Directory to `yonko-evoting-frontend`. `vercel.json` already sets the install and build commands, the `dist` output and the page-refresh rewrites.
**Netlify:** set Base directory to `yonko-evoting-frontend`; `netlify.toml` does the rest.
Set `VITE_USE_MOCK=false` and `VITE_API_BASE=<backend URL>` in the host's environment variables once the backend is live.

In development each app runs on its own port (5173 and 5174) and the menu links point there automatically. GitHub Actions (`.github/workflows/frontend.yml`) runs the same combined build on every push that touches this folder.

## Backend (FastAPI)

`api/index.py` is the backend we deploy: Python 3.12, FastAPI, Pydantic and psycopg 3 with plain parameterised SQL. On Vercel it runs as one serverless function at `/api`, on the same domain as both apps, so the analyst cookie never crosses sites. Interactive docs: `/api/docs`.

It follows Katleho's backend (branch `backend-version-1-tests`, folder `yonko-evoting-backend/app/`) section by section: the same setting names, request rules, Ed25519 ballot tokens, role-separated session tokens, audit-chain formula, check-in row lock and analyst lockout. Each section of the file names the module it matches. The differences are only what serverless needs (one short-lived connection per request instead of pools and background loops) and the Supabase codes (`BAL`, `RED`, …) that Nkululeko's tables use.

| Database | Tables | Holds |
|---|---|---|
| Registry (Supabase Project A) | `province`, `voter`, `terminal`, `analyst`, `audit_log`, `election_state` | HMAC of each ID (never the ID), has-voted flag, Argon2id-hashed terminal PINs and analyst passwords, hash-chained audit log, open/closed switch |
| Ballot box (Supabase Project B) | `province`, `party`, `ballot`, `tally` | Ballots with no timestamp and no voter link (unique token nonce), running and published totals |

How a vote flows:

1. **Terminal setup:** the official's PIN is checked against that province's terminal row (Argon2id); the terminal gets a signed session token.
2. **Check-in** locks the voter's row (`SELECT … FOR UPDATE`, with a lock timeout), checks it, then sets `has_voted = true`. Two terminals sending the same ID at once can't both win. The reply never says which province an ID belongs to, and rejections are logged with province and reason only.
3. The voter gets an **Ed25519-signed token** holding a random nonce, the province and a 3-minute expiry. Nothing else crosses from the registry to the ballot box.
4. **Casting** inserts the ballot and adds to the tally in one transaction. Re-sending the same ballot is accepted once; using the token for a different party is refused.
5. **Analysts** see `published_votes`, copied from `votes` in batches when the dashboard refreshes, so a vote can't be matched to the moment it was cast.

### Set up

1. Run `db/registry_election_state.sql` in Project A's SQL editor.
2. Load voters, analysts and the 4 province terminals: `ID_HMAC_KEY=… python scripts/seed_db.py hackathon_Data.xlsx --terminal-pin <PIN> > seed.sql`, run `seed.sql` in Project A, then delete it. The dataset and the SQL stay out of git.
3. Add the variables from `.env.example` to Vercel (Project Settings > Environment Variables).

Run locally: `pip install -r requirements.txt uvicorn`, put the variables in `.env`, then `uvicorn api.index:app --port 8000 --env-file .env` and `npm run dev` in each app with `VITE_USE_MOCK=false`.

## Opening and closing voting

One election-wide switch, controlled by analysts from the dashboard sidebar (each action asks for confirmation and is written to the audit log):

- **Not opened yet:** stations can be set up, but Cast vote shows "Voting hasn't opened yet".
- **Open:** stations in every province accept voters. Results are visible to analysts only.
- **Closed (final):** every station shows "The voting period has closed" with the final results (votes per party, turnout, winner per province). A voter who already had a ballot on screen can still finish it, because a ballot token issued before closing stays valid until it expires.

Stations check the status every 5 seconds. In demo mode, open the dashboard and a station in two tabs of the same browser: they share the demo data, so opening or closing voting switches the station at once, and votes cast at the station appear in the dashboard. **Reset demo** in the sidebar starts a fresh, unopened election with no votes.

## Demo inputs (mock mode)

**Voter portal**
- Terminal PIN: `1234` (any province)
- `0000000000000`: not on the register
- `1111111111111`: already voted (and any ID already used in this session)
- `2222222222222`: registered in another province
- Any other 13-digit number: eligible
- Choosing **The Gold Party** fails the first send, to show the Retry screen; the second attempt succeeds with the same token.

**Analyst dashboard**
- Sign in with `AN4829K1` / `demo-pass`. Five wrong passwords lock the account (reload the page to reset the mock).
- A simulated vote arrives every 2.5 s, so the charts update live.

These are demo values only. Never commit the real analyst passwords or voter IDs from the dataset.

## Privacy choices in the UI

- ID numbers are kept as strings (20 of the 100 IDs start with 0) and are never written to browser storage.
- The wrong-province message doesn't say where the ID *is* registered, so typing someone else's ID reveals nothing.
- The Done screen doesn't show the chosen party and resets after 10 s; the ballot token is dropped once used.
- A lost-token report carries only the terminal (province) and time.
- Analyst sessions are HttpOnly cookies set by the server; the dashboard never handles a token.

## API contract the backend must meet

### Voter portal (terminal token sent as `Authorization: Bearer <terminalToken>`)

| Method & path | Body | Response |
|---|---|---|
| `POST /terminal/setup` | `{province, pin}` | `200 {terminalToken}` · else `{detail}` |
| `POST /checkin` | `{idNumber}` | `200 {ballotToken, expiresAt}` · or `{reason: "not_registered" \| "already_voted" \| "wrong_province"}` |
| `POST /ballots` | `{ballotToken, party}` | `200/201` recorded · `410` token expired · other = rejected |
| `POST /audit/lost-token` | `{}` | `204` |
| `GET /election/status` (no auth) | | `{status: "not_open" \| "open" \| "closed", openedAt, closedAt}` |
| `GET /results/final` (no auth) | | Same shape as `/results` plus `closedAt`; `403` until voting has closed |

`/checkin` must refuse with `409 {reason: "voting_not_open"}` or `409 {reason: "voting_closed"}` when voting isn't open. `/ballots` must keep accepting a token issued before closing until it expires. Enforce both on the server: the screens follow the switch, but the API is what actually stops late votes.

`party` is one of `red`, `blue`, `gold`, `green`. Re-sending the same `ballotToken` after a network error must be safe: the unique nonce means at most one ballot is stored.

### Analyst dashboard (cookie session, `credentials: include`)

| Method & path | Response |
|---|---|
| `POST /analyst/login` `{analystId, password}` | `200 {analystId}` · `401 {reason:"invalid", attemptsLeft}` · `423 {reason:"locked"}` |
| `POST /analyst/logout` | `204` |
| `GET /analyst/me` | `200 {analystId}` · `401` |
| `GET /results` | `{provinces:[{province, registered, votesCast, parties:[{party, votes}]}], updatedAt}` |
| `GET /results/stream` | SSE; event name `totals`, data = same shape as `/results`. The dashboard falls back to polling every 5 s if the stream drops. |
| `GET /audit` | `{chain:{intact, entriesChecked, checkedAt, brokenAt?}, reconciliation:[{province, votersMarked, ballots, tallySum}], events:[{time, type, detail}]}` |
| `POST /audit/verify` | Same shape as `/audit`, after re-walking the hash chain |
| `GET /election/status` | `{status, openedAt, closedAt}` |
| `POST /election/open` | Opens voting if it is `not_open`; returns the new status. Audit-logged. |
| `POST /election/close` | Closes voting if it is `open` (final, cannot reopen); returns the new status. Audit-logged. |

Event `type` values shown with friendly labels: `terminal_setup`, `analyst_login`, `analyst_locked`, `lost_token`, `chain_verified`, `election_opened`, `election_closed`.

## Where things live

```
voter-portal/src/
  api/client.ts   typed API + switch between real and mock
  api/mock.ts     in-browser demo backend
  App.tsx         screen state machine and retry logic (same token, 3 tries, backoff)
  screens/        one file per screen
analyst-dashboard/src/
  api/            typed API (SSE + polling fallback) and mock
  auth.tsx        session check and route guard
  hooks/useLiveResults.ts
  components/     Shell, KPIs, PartyBarChart, ShareDonut (Recharts)
  pages/          Login, Overview, Province, Audit
```
