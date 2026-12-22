"""Voter Portal routes: set up a terminal, check in, cast a ballot, report a lost token.

Check-in saves to the voters database. Casting saves to the ballots database.
The only thing passed between them is the ballot token, which says nothing about the voter.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import JSONResponse
from psycopg.errors import LockNotAvailable

from .. import audit
from ..config import get_settings
from ..crypto import (
    BallotTokenError,
    hash_voter_id,
    issue_ballot_token,
    issue_session,
    verify_ballot_token,
    verify_secret,
)
from ..db import Pools
from ..deps import TerminalSession, get_pools, require_terminal
from ..election import read_state
from ..ratelimit import limiter
from ..schemas import BallotIn, CheckInIn, LostTokenIn, TerminalSetupIn

router = APIRouter(tags=["voter portal"])


def _reject(code: int, reason: str) -> JSONResponse:
    return JSONResponse(status_code=code, content={"reason": reason})


@router.post("/terminal/setup")
async def terminal_setup(body: TerminalSetupIn, request: Request, pools: Pools = Depends(get_pools)):
    """A polling official sets the terminal's province using a PIN."""
    settings = get_settings()
    limiter.check("terminal_setup", request, settings.rate_limit_terminal_setup)

    async with pools.registry.connection() as conn:
        cur = await conn.execute(
            "SELECT terminal_id, credential_hash FROM terminal WHERE province_code = %s ORDER BY terminal_id",
            (body.province,),
        )
        terminals = await cur.fetchall()
        await conn.rollback()

    matched: str | None = None
    for t in terminals:
        if await asyncio.to_thread(verify_secret, t["credential_hash"], body.pin):
            matched = t["terminal_id"]
            break

    if matched is None:
        await audit.log(pools.registry, "terminal_setup_failed",
                        f"Wrong official PIN for a {body.province} terminal", province=body.province)
        return JSONResponse(status_code=401, content={"detail": "The PIN was not accepted."})

    await audit.log(pools.registry, "terminal_setup", f"Terminal set to {body.province}",
                    province=body.province, terminalId=matched)
    token = issue_session(
        "terminal", {"tid": matched, "province": body.province}, settings.terminal_session_hours * 3600
    )
    return {"terminalToken": token}


@router.post("/checkin")
async def checkin(
    body: CheckInIn,
    request: Request,
    terminal: TerminalSession = Depends(require_terminal),
    pools: Pools = Depends(get_pools),
):
    """Check the voter can vote, mark them as voted, and give a ballot token."""
    settings = get_settings()
    limiter.check("checkin", request, settings.rate_limit_checkin)
    id_hmac = hash_voter_id(body.idNumber)

    try:
        async with pools.registry.connection() as conn, conn.transaction():
            state = await read_state(conn, lock=True)
            if state["status"] == "not_open":
                return _reject(409, "voting_not_open")
            if state["status"] == "closed":
                return _reject(409, "voting_closed")

            # Don't wait forever if another terminal is holding this voter's row.
            await conn.execute(f"SET LOCAL lock_timeout = {int(settings.checkin_lock_timeout_ms)}")

            # Transactional lock on this voter's row, held until we commit.
            # If two terminals send the same ID at the same time, the second one
            # waits here until the first has finished, then sees has_voted = true.
            # Different IDs lock different rows, so they never wait for each other.
            cur = await conn.execute(
                "SELECT province_code, has_voted FROM voter WHERE id_hmac = %s FOR UPDATE",
                (id_hmac,),
            )
            voter = await cur.fetchone()

            accepted = False
            if voter is None:
                reason, code = "not_registered", 403
            elif voter["has_voted"]:
                reason, code = "already_voted", 409
            elif voter["province_code"] != terminal.province:
                reason, code = "wrong_province", 403
            else:
                # We hold the lock, so this always succeeds. The has_voted check
                # stays as a second guard against double voting.
                cur = await conn.execute(
                    "UPDATE voter SET has_voted = true WHERE id_hmac = %s AND has_voted = false",
                    (id_hmac,),
                )
                accepted = cur.rowcount == 1
                reason, code = "already_voted", 409

            if not accepted:
                # Log only the province and reason, never the ID.
                await audit.append(conn, "checkin_rejected",
                                   f"Check-in rejected in {terminal.province}: {reason.replace('_', ' ')}",
                                   province=terminal.province, reason=reason)
    except LockNotAvailable:
        # The transaction was rolled back, so nothing was saved. Safe to try again.
        return JSONResponse(status_code=503, content={"detail": "This ID is being checked at another terminal. Try again."})

    if not accepted:
        return _reject(code, reason)

    raw, token = issue_ballot_token(terminal.province)
    expires_at = datetime.fromtimestamp(token.expires_at, tz=timezone.utc).isoformat()
    return {"ballotToken": raw, "expiresAt": expires_at}


@router.post("/ballots", status_code=201)
async def cast_ballot(
    body: BallotIn,
    response: Response,
    terminal: TerminalSession = Depends(require_terminal),
    pools: Pools = Depends(get_pools),
):
    """Save the ballot and add it to the tally, both in one transaction."""
    try:
        token = verify_ballot_token(body.ballotToken)
    except BallotTokenError:
        return _reject(403, "invalid_token")
    if token.province != terminal.province:
        return _reject(403, "wrong_province")

    async with pools.ballot.connection() as conn, conn.transaction():
        if not token.expired:
            # token_nonce is unique, so each token can only be used once.
            cur = await conn.execute(
                """
                INSERT INTO ballot (province_code, party_code, token_nonce)
                VALUES (%s, %s, %s)
                ON CONFLICT (token_nonce) DO NOTHING
                """,
                (token.province, body.party, token.nonce),
            )
            if cur.rowcount == 1:
                await conn.execute(
                    "UPDATE tally SET votes = votes + 1 WHERE province_code = %s AND party_code = %s",
                    (token.province, body.party),
                )
                return {"status": "recorded"}

        # The token was already used, or has expired.
        cur = await conn.execute("SELECT party_code FROM ballot WHERE token_nonce = %s", (token.nonce,))
        existing = await cur.fetchone()

    # The same ballot sent again (e.g. after a network error) counts as recorded.
    if existing is not None and existing["party_code"] == body.party:
        response.status_code = status.HTTP_200_OK
        return {"status": "recorded"}
    if existing is not None:
        return _reject(409, "token_used")
    return _reject(410, "token_expired")


@router.post("/audit/lost-token", status_code=204)
async def lost_token(
    _body: LostTokenIn,
    terminal: TerminalSession = Depends(require_terminal),
    pools: Pools = Depends(get_pools),
):
    """Log a lost token with only the province and time."""
    await audit.log(pools.registry, "lost_token", f"Ballot token lost in {terminal.province}",
                    province=terminal.province)
    return Response(status_code=204)
