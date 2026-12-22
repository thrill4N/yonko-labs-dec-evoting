"""
Yonko Labs: DEC E-Voting backend, packaged as one Vercel serverless function.

This follows Katleho's backend (branch `backend-version-1-tests`,
folder `yonko-evoting-backend/app/`) section by section, with the same
names, token formats, audit-chain formula, check-in locking and lockout
rules. Each section below says which of his files it matches. The changes:
  * synchronous, one short-lived connection per request (serverless has no
    long-running pools or background loops), so "publishing" totals happens
    when the dashboard asks for them instead of on a 1-second loop;
  * it reads and writes the Supabase databases as Nkululeko set them up,
    where province and party codes are BAL/LIB/VOT/FRA and RED/BLUE/GOLD/GREEN.
    The API still speaks Ballotia / red, exactly like Katleho's schemas.py.

Two physically separate databases, never in one transaction:
  REGISTRY (Supabase Project A): province, voter (HMAC of ID only), terminal,
            analyst, audit_log (hash chain), election_state
  BALLOT   (Supabase Project B): province, party, ballot (no timestamp, no
            voter link, unique token nonce), tally (votes, published_votes)

Local run:  uvicorn api.index:app --port 8000 --env-file .env
"""


import asyncio
import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator, Literal

import psycopg
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi import APIRouter, Depends, FastAPI, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from psycopg.errors import LockNotAvailable
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field

# ---------------------------------------------------------------------------
# Settings  (matches app/config.py; same environment variable names)
# ---------------------------------------------------------------------------


def _env(name: str, default: str | None = None) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        if default is None:
            raise RuntimeError(f"Missing environment variable {name}")
        return default
    return value


def _db_url(url: str) -> str:
    # Copy-paste into a dashboard can add spaces, quotes or invisible characters,
    # or clip the first letter. Clean those up so the URL is read as a URL.
    url = "".join(ch for ch in url if ch.isprintable() and not ch.isspace())
    url = url.strip("\"'")
    scheme_end = url.find("://")
    if scheme_end != -1 and url[:scheme_end] not in ("postgresql", "postgres"):
        url = "postgresql" + url[scheme_end:]
    # Supabase shows the password as [YOUR-PASSWORD]; drop brackets if pasted inside them.
    if ":[" in url and "]@" in url:
        url = url.replace(":[", ":", 1).replace("]@", "@", 1)
    if "sslmode=" not in url:
        url += ("&" if "?" in url else "?") + "sslmode=require"
    return url


class Settings:
    def __init__(self) -> None:
        self.registry_database_url = _db_url(_env("REGISTRY_DATABASE_URL"))
        self.ballot_database_url = _db_url(_env("BALLOT_DATABASE_URL"))
        self.id_hmac_key = _env("ID_HMAC_KEY")
        self.ballot_signing_key = _env("BALLOT_SIGNING_KEY")
        self.session_secret = _env("SESSION_SECRET")
        if len(self.id_hmac_key) < 32 or len(self.session_secret) < 32:
            raise RuntimeError("ID_HMAC_KEY and SESSION_SECRET must be at least 32 characters")
        self.ballot_token_ttl_seconds = int(_env("BALLOT_TOKEN_TTL_SECONDS", "180"))
        self.checkin_lock_timeout_ms = int(_env("CHECKIN_LOCK_TIMEOUT_MS", "5000"))
        self.terminal_session_hours = 12
        self.analyst_session_hours = 8
        self.analyst_max_failed_attempts = 5
        self.analyst_lock_minutes = 15
        self.cookie_name = "dec_analyst"
        self.cookie_secure = _env("COOKIE_SECURE", "true").lower() != "false"
        self.cookie_samesite = _env("COOKIE_SAMESITE", "lax")
        self.rate_limit_checkin = 60
        self.rate_limit_login = 10
        self.rate_limit_terminal_setup = 10


_settings: Settings | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings()
    return _settings


# ---------------------------------------------------------------------------
# Request bodies  (matches app/schemas.py)
# ---------------------------------------------------------------------------

PROVINCES: tuple[str, ...] = ("Ballotia", "Liberia", "Votara", "Franchisia")
PARTIES: tuple[str, ...] = ("red", "blue", "gold", "green")
Province = Literal["Ballotia", "Liberia", "Votara", "Franchisia"]
Party = Literal["red", "blue", "gold", "green"]

# Codes used in the Supabase tables.
PROVINCE_CODE = {"Ballotia": "BAL", "Liberia": "LIB", "Votara": "VOT", "Franchisia": "FRA"}
PROVINCE_NAME = {code: name for name, code in PROVINCE_CODE.items()}
PARTY_CODE = {p: p.upper() for p in PARTIES}


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class TerminalSetupIn(StrictModel):
    province: Province
    pin: str = Field(pattern=r"^\d{4,8}$")


class CheckInIn(StrictModel):
    # Text, not a number, so IDs starting with 0 keep their zero.
    idNumber: str = Field(pattern=r"^\d{13}$")


class BallotIn(StrictModel):
    ballotToken: str = Field(min_length=20, max_length=512)
    party: Party


class LostTokenIn(StrictModel):
    """Empty on purpose: we only record the terminal's province and the time."""


class AnalystLoginIn(StrictModel):
    analystId: str = Field(pattern=r"^[A-Za-z0-9]{8}$")
    password: str = Field(min_length=1, max_length=256)


# ---------------------------------------------------------------------------
# Hashing, signing and password checks  (matches app/crypto.py)
# ---------------------------------------------------------------------------

_hasher = PasswordHasher()  # Argon2id


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _canonical(payload: dict[str, Any]) -> bytes:
    return json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")


def hash_voter_id(id_number: str) -> str:
    """Voter IDs: we only store a keyed hash, never the real number."""
    key = get_settings().id_hmac_key.encode("utf-8")
    return hmac.new(key, id_number.encode("ascii"), hashlib.sha256).hexdigest()


def hash_secret(secret: str) -> str:
    return _hasher.hash(secret)


def verify_secret(stored_hash: str, secret: str) -> bool:
    try:
        return _hasher.verify(stored_hash, secret)
    except (VerificationError, InvalidHashError):
        return False


DUMMY_HASH = _hasher.hash(secrets.token_hex(16))  # same timing when an analyst ID doesn't exist


class BallotTokenError(Exception):
    pass


class BallotToken:
    """Holds only a random number, the province and an expiry time."""

    def __init__(self, nonce: str, province: str, expires_at: int) -> None:
        self.nonce, self.province, self.expires_at = nonce, province, expires_at

    @property
    def expired(self) -> bool:
        return self.expires_at < time.time()


def _signing_key() -> Ed25519PrivateKey:
    seed = base64.b64decode(get_settings().ballot_signing_key)
    if len(seed) != 32:
        raise RuntimeError("BALLOT_SIGNING_KEY must be base64 of 32 bytes")
    return Ed25519PrivateKey.from_private_bytes(seed)


def issue_ballot_token(province: str) -> tuple[str, BallotToken]:
    ttl = get_settings().ballot_token_ttl_seconds
    token = BallotToken(secrets.token_hex(16), province, int(time.time()) + ttl)
    body = _canonical({"n": token.nonce, "p": token.province, "e": token.expires_at})
    return f"{_b64e(body)}.{_b64e(_signing_key().sign(body))}", token


def verify_ballot_token(raw: str) -> BallotToken:
    """Checks the signature. The caller checks if it has expired."""
    try:
        body_part, sig_part = raw.split(".")
        body, signature = _b64d(body_part), _b64d(sig_part)
        _signing_key().public_key().verify(signature, body)
        data = json.loads(body)
        return BallotToken(str(data["n"]), str(data["p"]), int(data["e"]))
    except (ValueError, KeyError, TypeError, InvalidSignature) as exc:
        raise BallotTokenError("invalid ballot token") from exc


Audience = Literal["terminal", "analyst"]


def _session_mac(audience: Audience, body: bytes) -> bytes:
    # Each role signs with its own key, so a terminal token never works as an analyst login.
    key = hmac.new(get_settings().session_secret.encode(), audience.encode(), hashlib.sha256).digest()
    return hmac.new(key, body, hashlib.sha256).digest()


def issue_session(audience: Audience, claims: dict[str, Any], ttl_seconds: int) -> str:
    payload = {**claims, "aud": audience, "exp": int(time.time()) + ttl_seconds, "jti": secrets.token_hex(8)}
    body = _canonical(payload)
    return f"{_b64e(body)}.{_b64e(_session_mac(audience, body))}"


def verify_session(audience: Audience, raw: str | None) -> dict[str, Any] | None:
    if not raw:
        return None
    try:
        body_part, mac_part = raw.split(".")
        body = _b64d(body_part)
        if not hmac.compare_digest(_b64d(mac_part), _session_mac(audience, body)):
            return None
        payload = json.loads(body)
    except (ValueError, TypeError):
        return None
    if payload.get("aud") != audience or int(payload.get("exp", 0)) < time.time():
        return None
    return payload


# ---------------------------------------------------------------------------
# Database connections  (replaces app/db.py's pools)
# ---------------------------------------------------------------------------


@contextmanager
def connect(which: Literal["registry", "ballot"]) -> Iterator[psycopg.Connection]:
    """One short-lived connection per request. The block is one transaction:
    it commits when the block ends and rolls back on any error.
    prepare_threshold=None keeps it compatible with Supabase's pooler."""
    s = get_settings()
    url = s.registry_database_url if which == "registry" else s.ballot_database_url
    with psycopg.connect(url, connect_timeout=10, prepare_threshold=None, row_factory=dict_row) as conn:
        yield conn


# ---------------------------------------------------------------------------
# Audit log  (matches app/audit.py: same chain formula and genesis hash)
# ---------------------------------------------------------------------------

GENESIS_HASH = "0" * 64
_AUDIT_LOCK_KEY = 0x0DEC_A0D1  # lets only one writer add an entry at a time


def _utc_iso(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).isoformat()


def entry_hash(prev_hash: str, seq: int, created_at: datetime, event_type: str, detail: dict[str, Any]) -> str:
    body = json.dumps(
        {"seq": seq, "time": _utc_iso(created_at), "type": event_type, "detail": detail},
        separators=(",", ":"),
        sort_keys=True,
    )
    return hashlib.sha256((prev_hash + body).encode("utf-8")).hexdigest()


def audit_append(conn: psycopg.Connection, event_type: str, message: str, **fields: Any) -> None:
    """Add an entry inside the caller's transaction. Never a voter ID, a token or a party choice."""
    detail = {"message": message, **fields}
    conn.execute("SELECT pg_advisory_xact_lock(%s)", (_AUDIT_LOCK_KEY,))
    last = conn.execute("SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1").fetchone()
    seq = last["seq"] + 1 if last else 1
    prev_hash = last["hash"] if last else GENESIS_HASH
    created_at = datetime.now(timezone.utc)
    conn.execute(
        # OVERRIDING SYSTEM VALUE: Supabase's seq column is an identity column,
        # but the chain needs the exact seq that went into the hash.
        "INSERT INTO audit_log (seq, created_at, event_type, detail, prev_hash, hash) "
        "OVERRIDING SYSTEM VALUE VALUES (%s, %s, %s, %s, %s, %s)",
        (seq, created_at, event_type, Jsonb(detail), prev_hash,
         entry_hash(prev_hash, seq, created_at, event_type, detail)),
    )


def audit_log(event_type: str, message: str, **fields: Any) -> None:
    """Add an entry in its own transaction."""
    with connect("registry") as conn:
        audit_append(conn, event_type, message, **fields)


def verify_chain() -> dict[str, Any]:
    """Check every entry from the start. Stops at the first broken one."""
    checked, broken_at = 0, None
    expected_prev, expected_seq = GENESIS_HASH, 1
    with connect("registry") as conn:
        for row in conn.execute("SELECT seq, created_at, event_type, detail, prev_hash, hash FROM audit_log ORDER BY seq"):
            checked += 1
            recomputed = entry_hash(row["prev_hash"] or "", row["seq"], row["created_at"], row["event_type"], row["detail"])
            if row["seq"] != expected_seq or row["prev_hash"] != expected_prev or row["hash"] != recomputed:
                broken_at = row["seq"]
                break
            expected_prev, expected_seq = row["hash"], expected_seq + 1
    report: dict[str, Any] = {"intact": broken_at is None, "entriesChecked": checked,
                              "checkedAt": datetime.now(timezone.utc).isoformat()}
    if broken_at is not None:
        report["brokenAt"] = broken_at
    return report


def recent_events(limit: int = 100) -> list[dict[str, str]]:
    with connect("registry") as conn:
        rows = conn.execute(
            "SELECT created_at, event_type, detail FROM audit_log ORDER BY seq DESC LIMIT %s", (limit,)
        ).fetchall()
    return [{"time": _utc_iso(r["created_at"]), "type": r["event_type"], "detail": str(r["detail"].get("message", ""))}
            for r in rows]


# ---------------------------------------------------------------------------
# Opening and closing voting  (matches app/election.py: not_open -> open -> closed)
# ---------------------------------------------------------------------------


def _shape(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "status": row["status"],
        "openedAt": row["opened_at"].isoformat() if row["opened_at"] else None,
        "closedAt": row["closed_at"].isoformat() if row["closed_at"] else None,
    }


def read_state(conn: psycopg.Connection, *, lock: bool = False) -> dict[str, Any]:
    # With lock=True, closing has to wait until check-ins in progress are finished.
    sql = "SELECT status, opened_at, closed_at FROM election_state WHERE id = 1"
    row = conn.execute(sql + (" FOR SHARE" if lock else "")).fetchone()
    if row is None:
        raise RuntimeError("election_state is empty: run db/registry_election_state.sql")
    return _shape(row)


def transition(to: str, analyst_id: str) -> dict[str, Any] | None:
    """Returns the new state, or None if that change is not allowed now."""
    if to == "open":
        sql = "UPDATE election_state SET status = 'open', opened_at = now() WHERE id = 1 AND status = 'not_open'"
        event, message = "election_opened", "Voting opened at all stations"
    else:
        sql = "UPDATE election_state SET status = 'closed', closed_at = now() WHERE id = 1 AND status = 'open'"
        event, message = "election_closed", "Voting closed at all stations"
    with connect("registry") as conn:
        row = conn.execute(sql + " RETURNING status, opened_at, closed_at").fetchone()
        if row is None:
            return None
        audit_append(conn, event, f"{message} (analyst {analyst_id})", analystId=analyst_id)
        return _shape(row)


# ---------------------------------------------------------------------------
# Results  (matches app/results.py)
# ---------------------------------------------------------------------------


def publish_now() -> bool:
    """Make the latest counts visible to analysts. Totals move in batches
    (whenever a dashboard asks, about every 2 s), not one vote at a time, so
    nobody can match a vote to the moment it was cast."""
    with connect("ballot") as conn:
        cur = conn.execute("UPDATE tally SET published_votes = votes WHERE published_votes <> votes")
        return cur.rowcount > 0


def _turnout() -> dict[str, dict[str, int]]:
    with connect("registry") as conn:
        rows = conn.execute(
            "SELECT province_code, count(*) AS registered, count(*) FILTER (WHERE has_voted) AS voters_marked "
            "FROM voter GROUP BY province_code"
        ).fetchall()
    return {PROVINCE_NAME[r["province_code"]]: {"registered": r["registered"], "voters_marked": r["voters_marked"]} for r in rows}


def _tallies(column: Literal["votes", "published_votes"]) -> dict[tuple[str, str], int]:
    with connect("ballot") as conn:
        rows = conn.execute(f"SELECT province_code, party_code, {column} AS n FROM tally").fetchall()
    return {(PROVINCE_NAME[r["province_code"]], r["party_code"].lower()): r["n"] for r in rows}


def build_results(*, published: bool = True) -> dict[str, Any]:
    turnout = _turnout()
    tallies = _tallies("published_votes" if published else "votes")
    provinces = []
    for province in PROVINCES:
        parties = [{"party": p, "votes": tallies.get((province, p), 0)} for p in PARTIES]
        provinces.append({
            "province": province,
            "registered": turnout.get(province, {}).get("registered", 0),
            "votesCast": sum(p["votes"] for p in parties),
            "parties": parties,
        })
    return {"provinces": provinces, "updatedAt": datetime.now(timezone.utc).isoformat()}


def reconciliation() -> list[dict[str, Any]]:
    """For each province: voters marked, ballots stored and the tally total."""
    turnout = _turnout()
    tallies = _tallies("votes")
    with connect("ballot") as conn:
        ballots = {PROVINCE_NAME[r["province_code"]]: r["ballots"] for r in conn.execute(
            "SELECT province_code, count(*) AS ballots FROM ballot GROUP BY province_code")}
    return [{
        "province": p,
        "votersMarked": turnout.get(p, {}).get("voters_marked", 0),
        "ballots": ballots.get(p, 0),
        "tallySum": sum(n for (prov, _), n in tallies.items() if prov == p),
    } for p in PROVINCES]


# ---------------------------------------------------------------------------
# Rate limiting  (matches app/ratelimit.py; per serverless instance)
# ---------------------------------------------------------------------------

_hits: dict[str, list[float]] = {}


def rate_limit(bucket: str, request: Request, per_minute: int) -> None:
    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    key, now = f"{bucket}:{ip}", time.time()
    recent = [t for t in _hits.get(key, []) if now - t < 60]
    if len(recent) >= per_minute:
        raise _TooMany()
    _hits[key] = recent + [now]


class _TooMany(Exception):
    pass


# ---------------------------------------------------------------------------
# Who is calling  (matches app/deps.py)
# ---------------------------------------------------------------------------


class TerminalSession:
    def __init__(self, terminal_id: str, province: str) -> None:
        self.terminal_id, self.province = terminal_id, province


class AnalystSession:
    def __init__(self, analyst_id: str) -> None:
        self.analyst_id = analyst_id


class _Unauthorised(Exception):
    pass


def require_terminal(request: Request) -> TerminalSession:
    auth = request.headers.get("authorization", "")
    claims = verify_session("terminal", auth.removeprefix("Bearer ").strip() or None)
    if not claims:
        raise _Unauthorised()
    return TerminalSession(claims["tid"], claims["province"])


def require_analyst(request: Request) -> AnalystSession:
    claims = verify_session("analyst", request.cookies.get(get_settings().cookie_name))
    if not claims:
        raise _Unauthorised()
    return AnalystSession(claims["sub"])


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

app = FastAPI(title="DEC E-Voting API", docs_url="/api/docs", openapi_url="/api/openapi.json")
router = APIRouter(prefix="/api")


@app.exception_handler(_Unauthorised)
async def _unauthorised(_: Request, __: Exception) -> JSONResponse:
    return JSONResponse(status_code=401, content={"detail": "Not signed in."})


@app.exception_handler(_TooMany)
async def _too_many(_: Request, __: Exception) -> JSONResponse:
    return JSONResponse(status_code=429, content={"detail": "Too many attempts. Please wait a minute."})


@app.exception_handler(psycopg.OperationalError)
async def _db_down(_: Request, __: Exception) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": "The database is not reachable right now."})


@app.exception_handler(RuntimeError)
async def _misconfigured(_: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=500, content={"detail": str(exc)})  # names a missing setting, never its value


def _reject(code: int, reason: str) -> JSONResponse:
    return JSONResponse(status_code=code, content={"reason": reason})


@router.get("/health")
def health() -> dict:
    """Also wakes paused free-tier databases."""
    with connect("registry") as a, connect("ballot") as b:
        a.execute("SELECT 1")
        b.execute("SELECT 1")
    return {"ok": True}


@router.get("/election/status")
def election_status() -> dict:
    with connect("registry") as conn:
        return read_state(conn)


@router.get("/results/final")
def final_results():
    """Public, but only once voting has closed."""
    with connect("registry") as conn:
        state = read_state(conn)
    if state["status"] != "closed":
        return JSONResponse(status_code=403, content={"detail": "Results are published once voting has closed."})
    publish_now()
    return {**build_results(), "closedAt": state["closedAt"]}


# ----- Voter Portal  (matches app/routers/voting.py) -----------------------


@router.post("/terminal/setup")
def terminal_setup(body: TerminalSetupIn, request: Request):
    """A polling official sets the terminal's province using a PIN."""
    rate_limit("terminal_setup", request, get_settings().rate_limit_terminal_setup)
    with connect("registry") as conn:
        terminals = conn.execute(
            "SELECT terminal_id, credential_hash FROM terminal WHERE province_code = %s AND is_active ORDER BY terminal_id",
            (PROVINCE_CODE[body.province],),
        ).fetchall()
    matched = next((t["terminal_id"] for t in terminals if verify_secret(t["credential_hash"], body.pin)), None)
    if matched is None:
        audit_log("terminal_setup_failed", f"Wrong official PIN for a {body.province} terminal", province=body.province)
        return JSONResponse(status_code=401, content={"detail": "The PIN was not accepted."})
    audit_log("terminal_setup", f"Terminal set to {body.province}", province=body.province, terminalId=matched)
    token = issue_session("terminal", {"tid": matched, "province": body.province},
                          get_settings().terminal_session_hours * 3600)
    return {"terminalToken": token}


@router.post("/checkin")
def checkin(body: CheckInIn, request: Request, terminal: TerminalSession = Depends(require_terminal)):
    """Check the voter can vote, mark them as voted, and give a ballot token."""
    s = get_settings()
    rate_limit("checkin", request, s.rate_limit_checkin)
    id_hmac = hash_voter_id(body.idNumber)
    try:
        with connect("registry") as conn:
            state = read_state(conn, lock=True)
            if state["status"] == "not_open":
                return _reject(409, "voting_not_open")
            if state["status"] == "closed":
                return _reject(409, "voting_closed")

            # Don't wait forever if another terminal is holding this voter's row.
            conn.execute(f"SET LOCAL lock_timeout = {int(s.checkin_lock_timeout_ms)}")
            # Transactional lock on this voter's row, held until we commit. If two
            # terminals send the same ID at once, the second waits here until the
            # first has finished, then sees has_voted = true.
            voter = conn.execute(
                "SELECT province_code, has_voted FROM voter WHERE id_hmac = %s FOR UPDATE", (id_hmac,)
            ).fetchone()

            accepted = False
            if voter is None:
                reason, code = "not_registered", 403
            elif voter["has_voted"]:
                reason, code = "already_voted", 409
            elif voter["province_code"] != PROVINCE_CODE[terminal.province]:
                reason, code = "wrong_province", 403  # the reply never says which province
            else:
                cur = conn.execute(
                    "UPDATE voter SET has_voted = true WHERE id_hmac = %s AND has_voted = false", (id_hmac,)
                )
                accepted = cur.rowcount == 1
                reason, code = "already_voted", 409

            if not accepted:
                # Log only the province and reason, never the ID.
                audit_append(conn, "checkin_rejected",
                             f"Check-in rejected in {terminal.province}: {reason.replace('_', ' ')}",
                             province=terminal.province, reason=reason)
    except LockNotAvailable:
        return JSONResponse(status_code=503, content={"detail": "This ID is being checked at another terminal. Try again."})

    if not accepted:
        return _reject(code, reason)
    raw, token = issue_ballot_token(terminal.province)
    return {"ballotToken": raw, "expiresAt": datetime.fromtimestamp(token.expires_at, tz=timezone.utc).isoformat()}


@router.post("/ballots", status_code=201)
def cast_ballot(body: BallotIn, response: Response, terminal: TerminalSession = Depends(require_terminal)):
    """Save the ballot and add it to the tally, both in one transaction."""
    try:
        token = verify_ballot_token(body.ballotToken)
    except BallotTokenError:
        return _reject(403, "invalid_token")
    if token.province != terminal.province:
        return _reject(403, "wrong_province")

    province, party = PROVINCE_CODE[token.province], PARTY_CODE[body.party]
    with connect("ballot") as conn:
        if not token.expired:
            # token_nonce is unique, so each token can only be used once.
            cur = conn.execute(
                "INSERT INTO ballot (province_code, party_code, token_nonce) VALUES (%s, %s, %s) "
                "ON CONFLICT (token_nonce) DO NOTHING",
                (province, party, token.nonce),
            )
            if cur.rowcount == 1:
                conn.execute(
                    "UPDATE tally SET votes = votes + 1 WHERE province_code = %s AND party_code = %s",
                    (province, party),
                )
                return {"status": "recorded"}
        # The token was already used, or has expired.
        existing = conn.execute("SELECT party_code FROM ballot WHERE token_nonce = %s", (token.nonce,)).fetchone()

    # The same ballot sent again (e.g. after a network error) counts as recorded.
    if existing is not None and existing["party_code"] == party:
        response.status_code = 200
        return {"status": "recorded"}
    if existing is not None:
        return _reject(409, "token_used")
    return _reject(410, "token_expired")


@router.post("/audit/lost-token", status_code=204)
def lost_token(terminal: TerminalSession = Depends(require_terminal)):
    """Log a lost token with only the province and time."""
    audit_log("lost_token", f"Ballot token lost in {terminal.province}", province=terminal.province)
    return Response(status_code=204)


# ----- Analyst Dashboard  (matches app/routers/analyst.py) -----------------

# Failed tries for analyst IDs that don't exist. They count down like real IDs,
# so nobody can tell which IDs are real.
_unknown_failures: dict[str, int] = {}


def _invalid(attempts_left: int) -> JSONResponse:
    return JSONResponse(status_code=401, content={"reason": "invalid", "attemptsLeft": max(attempts_left, 0)})


def _locked() -> JSONResponse:
    return JSONResponse(status_code=423, content={"reason": "locked"})


@router.post("/analyst/login")
def login(body: AnalystLoginIn, request: Request):
    """Check the password. Lock the account after 5 wrong tries."""
    s = get_settings()
    rate_limit("login", request, s.rate_limit_login)
    max_attempts = s.analyst_max_failed_attempts
    analyst_id = body.analystId.upper()

    with connect("registry") as conn:
        row = conn.execute(
            "SELECT password_hash, failed_attempts, locked_until FROM analyst WHERE analyst_id = %s AND is_active FOR UPDATE",
            (analyst_id,),
        ).fetchone()
        if row is None:
            verify_secret(DUMMY_HASH, body.password)
            if len(_unknown_failures) > 10_000:
                _unknown_failures.clear()
            n = _unknown_failures[analyst_id] = _unknown_failures.get(analyst_id, 0) + 1
            return _locked() if n >= max_attempts else _invalid(max_attempts - n)

        now = datetime.now(timezone.utc)
        if row["locked_until"] is not None and row["locked_until"] > now:
            return _locked()

        if verify_secret(row["password_hash"], body.password):
            conn.execute("UPDATE analyst SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE analyst_id = %s", (analyst_id,))
            audit_append(conn, "analyst_login", f"Analyst {analyst_id} signed in", analystId=analyst_id)
            ok, failed = True, 0
        else:
            ok = False
            # If an old lock has ended, start counting from zero again.
            failed = (0 if row["locked_until"] is not None else row["failed_attempts"]) + 1
            if failed >= max_attempts:
                conn.execute(
                    "UPDATE analyst SET failed_attempts = %s, locked_until = %s, updated_at = now() WHERE analyst_id = %s",
                    (failed, now + timedelta(minutes=s.analyst_lock_minutes), analyst_id),
                )
                audit_append(conn, "analyst_locked", f"Analyst {analyst_id} locked after {failed} failed sign-ins",
                             analystId=analyst_id)
            else:
                conn.execute(
                    "UPDATE analyst SET failed_attempts = %s, locked_until = NULL, updated_at = now() WHERE analyst_id = %s",
                    (failed, analyst_id),
                )
                audit_append(conn, "analyst_login_failed", f"Failed sign-in for analyst {analyst_id}", analystId=analyst_id)

    if not ok:
        return _locked() if failed >= max_attempts else _invalid(max_attempts - failed)
    ttl = s.analyst_session_hours * 3600
    resp = JSONResponse({"analystId": analyst_id})
    resp.set_cookie(s.cookie_name, issue_session("analyst", {"sub": analyst_id}, ttl), max_age=ttl,
                    httponly=True, secure=s.cookie_secure, samesite=s.cookie_samesite, path="/")
    return resp


@router.post("/analyst/logout", status_code=204)
def logout():
    s = get_settings()
    resp = Response(status_code=204)
    resp.delete_cookie(s.cookie_name, path="/", httponly=True, secure=s.cookie_secure, samesite=s.cookie_samesite)
    return resp


@router.get("/analyst/me")
def me(analyst: AnalystSession = Depends(require_analyst)):
    return {"analystId": analyst.analyst_id}


@router.get("/results")
def results(_: AnalystSession = Depends(require_analyst)):
    publish_now()
    return build_results()


def _sse(event: str, data: object) -> str:
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


@router.get("/results/stream")
async def results_stream(request: Request, _: AnalystSession = Depends(require_analyst)):
    """Live totals using Server-Sent Events. Each connection lasts about 25 s
    (serverless time limit); the browser reconnects by itself and the dashboard
    polls in between. Katleho's server version pushes from a 1-second loop."""

    async def events():
        last: list[Any] | None = None
        deadline = time.time() + 25
        yield "retry: 2000\n\n"
        while time.time() < deadline and not await request.is_disconnected():
            await asyncio.to_thread(publish_now)
            data = await asyncio.to_thread(build_results)
            fingerprint = [(p["province"], [x["votes"] for x in p["parties"]]) for p in data["provinces"]]
            if fingerprint != last:
                yield _sse("totals", data)
                last = fingerprint
            await asyncio.sleep(2)

    return StreamingResponse(events(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def _audit_report(chain: dict | None = None) -> dict:
    return {"chain": chain or verify_chain(), "reconciliation": reconciliation(), "events": recent_events()}


@router.get("/audit")
def audit_report(_: AnalystSession = Depends(require_analyst)):
    return _audit_report()


@router.post("/audit/verify")
def audit_verify(analyst: AnalystSession = Depends(require_analyst)):
    chain = verify_chain()
    audit_log("chain_verified",
              f"Audit chain checked by analyst {analyst.analyst_id}: {'intact' if chain['intact'] else 'BROKEN'}",
              analystId=analyst.analyst_id, intact=chain["intact"])
    return _audit_report(chain)


@router.post("/election/open")
def election_open(analyst: AnalystSession = Depends(require_analyst)):
    state = transition("open", analyst.analyst_id)
    if state is None:
        with connect("registry") as conn:
            return JSONResponse(status_code=409, content=read_state(conn))
    return state


@router.post("/election/close")
def election_close(analyst: AnalystSession = Depends(require_analyst)):
    state = transition("closed", analyst.analyst_id)
    if state is None:
        with connect("registry") as conn:
            return JSONResponse(status_code=409, content=read_state(conn))
    return state


app.include_router(router)
