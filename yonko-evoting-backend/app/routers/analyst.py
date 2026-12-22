"""Analyst Dashboard routes: sign in, results, audit, and opening/closing voting.

Analysts only ever see totals, never a voter or a single ballot.
"""

from __future__ import annotations

import asyncio
import json
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse

from .. import audit, election
from ..config import get_settings
from ..crypto import DUMMY_HASH, issue_session, verify_secret
from ..db import Pools
from ..deps import AnalystSession, get_pools, require_analyst
from ..ratelimit import limiter
from ..results import build_results, publish_now, reconciliation, write_checkpoint
from ..schemas import AnalystLoginIn

router = APIRouter(tags=["analyst dashboard"])

# Failed tries for analyst IDs that don't exist. They count down like real
# IDs, so nobody can tell which IDs are real.
_unknown_failures: dict[str, int] = {}


def _invalid(attempts_left: int) -> JSONResponse:
    return JSONResponse(status_code=401, content={"reason": "invalid", "attemptsLeft": max(attempts_left, 0)})


def _locked() -> JSONResponse:
    return JSONResponse(status_code=423, content={"reason": "locked"})


@router.post("/analyst/login")
async def login(body: AnalystLoginIn, request: Request, pools: Pools = Depends(get_pools)):
    """Check the password. Lock the account after 5 wrong tries."""
    settings = get_settings()
    limiter.check("login", request, settings.rate_limit_login)
    max_attempts = settings.analyst_max_failed_attempts
    analyst_id = body.analystId.upper()

    async with pools.registry.connection() as conn, conn.transaction():
        cur = await conn.execute(
            "SELECT password_hash, failed_attempts, locked_until FROM analyst WHERE analyst_id = %s FOR UPDATE",
            (analyst_id,),
        )
        row = await cur.fetchone()

        if row is None:
            await asyncio.to_thread(verify_secret, DUMMY_HASH, body.password)
            if len(_unknown_failures) > 10_000:
                _unknown_failures.clear()
            n = _unknown_failures[analyst_id] = _unknown_failures.get(analyst_id, 0) + 1
            return _locked() if n >= max_attempts else _invalid(max_attempts - n)

        now = datetime.now(timezone.utc)
        if row["locked_until"] is not None and row["locked_until"] > now:
            return _locked()

        if await asyncio.to_thread(verify_secret, row["password_hash"], body.password):
            await conn.execute(
                "UPDATE analyst SET failed_attempts = 0, locked_until = NULL WHERE analyst_id = %s", (analyst_id,)
            )
            await audit.append(conn, "analyst_login", f"Analyst {analyst_id} signed in", analystId=analyst_id)
            ok = True
        else:
            ok = False
            # If an old lock has ended, start counting from zero again.
            previous = 0 if row["locked_until"] is not None else row["failed_attempts"]
            failed = previous + 1
            if failed >= max_attempts:
                await conn.execute(
                    "UPDATE analyst SET failed_attempts = %s, locked_until = %s WHERE analyst_id = %s",
                    (failed, now + timedelta(minutes=settings.analyst_lock_minutes), analyst_id),
                )
                await audit.append(conn, "analyst_locked",
                                   f"Analyst {analyst_id} locked after {failed} failed sign-ins",
                                   analystId=analyst_id)
            else:
                await conn.execute(
                    "UPDATE analyst SET failed_attempts = %s, locked_until = NULL WHERE analyst_id = %s",
                    (failed, analyst_id),
                )
                await audit.append(conn, "analyst_login_failed", f"Failed sign-in for analyst {analyst_id}",
                                   analystId=analyst_id)

    if not ok:
        return _locked() if failed >= max_attempts else _invalid(max_attempts - failed)

    ttl = settings.analyst_session_hours * 3600
    resp = JSONResponse({"analystId": analyst_id})
    resp.set_cookie(
        settings.cookie_name,
        issue_session("analyst", {"sub": analyst_id}, ttl),
        max_age=ttl,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )
    return resp


@router.post("/analyst/logout", status_code=204)
async def logout():
    settings = get_settings()
    resp = Response(status_code=204)
    resp.delete_cookie(settings.cookie_name, path="/", httponly=True,
                       secure=settings.cookie_secure, samesite=settings.cookie_samesite)
    return resp


@router.get("/analyst/me")
async def me(analyst: AnalystSession = Depends(require_analyst)):
    return {"analystId": analyst.analyst_id}


@router.get("/results")
async def results(_: AnalystSession = Depends(require_analyst), pools: Pools = Depends(get_pools)):
    return await build_results(pools)


def _sse(event: str, data: object) -> str:
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


@router.get("/results/stream")
async def results_stream(
    request: Request,
    analyst: AnalystSession = Depends(require_analyst),
    pools: Pools = Depends(get_pools),
):
    """Live updates using Server-Sent Events: totals, audit log changes and the election switch."""
    broadcaster = request.app.state.broadcaster
    heartbeat = get_settings().sse_heartbeat_seconds

    async def events():
        queue = broadcaster.subscribe()
        try:
            yield "retry: 3000\n\n"
            # Send the newest data straight away, so the page never starts out of date.
            yield _sse("totals", broadcaster.latest.get("totals") or await build_results(pools))
            for name in ("election", "audit"):
                if name in broadcaster.latest:
                    yield _sse(name, broadcaster.latest[name])
            while not await request.is_disconnected() and time.time() < analyst.expires_at:
                try:
                    event, data = await asyncio.wait_for(queue.get(), timeout=heartbeat)
                    yield _sse(event, data)
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
        finally:
            broadcaster.unsubscribe(queue)

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "Connection": "keep-alive"},
    )


async def _audit_report(pools: Pools, chain: dict | None = None) -> dict:
    return {
        "chain": chain or await audit.verify_chain(pools.registry_ro),
        "reconciliation": await reconciliation(pools),
        "events": await audit.recent_events(pools.registry_ro),
    }


@router.get("/audit")
async def audit_report(_: AnalystSession = Depends(require_analyst), pools: Pools = Depends(get_pools)):
    return await _audit_report(pools)


@router.post("/audit/verify")
async def audit_verify(analyst: AnalystSession = Depends(require_analyst), pools: Pools = Depends(get_pools)):
    chain = await audit.verify_chain(pools.registry_ro)
    outcome = "intact" if chain["intact"] else f"BROKEN at entry {chain['brokenAt']}"
    await audit.log(
        pools.registry, "chain_verified",
        f"Audit chain verified by analyst {analyst.analyst_id}: {outcome}, {chain['entriesChecked']} entries",
        analystId=analyst.analyst_id, intact=chain["intact"], entriesChecked=chain["entriesChecked"],
    )
    return await _audit_report(pools, chain)


@router.post("/election/open")
async def election_open(
    request: Request, analyst: AnalystSession = Depends(require_analyst), pools: Pools = Depends(get_pools)
):
    state = await election.transition(pools.registry, "open", analyst.analyst_id)
    if state is None:
        return JSONResponse(status_code=409, content={"detail": "Voting can only be opened once, before it starts."})
    request.app.state.broadcaster.publish("election", state)  # tell other dashboards now
    return state


@router.post("/election/close")
async def election_close(
    request: Request, analyst: AnalystSession = Depends(require_analyst), pools: Pools = Depends(get_pools)
):
    state = await election.transition(pools.registry, "closed", analyst.analyst_id)
    if state is None:
        return JSONResponse(status_code=409, content={"detail": "Voting can only be closed while it is open."})
    # Send the final totals now and write a closing checkpoint.
    broadcaster = request.app.state.broadcaster
    broadcaster.publish("election", state)
    await publish_now(pools)
    broadcaster.publish("totals", await build_results(pools))
    await write_checkpoint(pools, reason="voting closed")
    return state
