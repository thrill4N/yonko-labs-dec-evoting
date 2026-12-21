# Yonko Labs: E-Voting System frontends

Fundedzani Hackathon #1, team Yonko Labs (Keletso Ramothibe, Nkululeko Khalishwayo, Katleho Tsotetsi).

Two separate React + TypeScript (Vite) apps:

| Folder | App | Dev port | Screens |
|---|---|---|---|
| `voter-portal/` | Voting terminal used at the polling station | 5173 | Terminal setup, Enter ID, Rejected, Ballot, Confirm, Retry, Done |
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

Event `type` values shown with friendly labels: `terminal_setup`, `analyst_login`, `analyst_locked`, `lost_token`, `chain_verified`.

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
