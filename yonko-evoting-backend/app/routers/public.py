"""Routes that need no login."""

from __future__ import annotations

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from .. import election
from ..db import Pools
from ..deps import get_pools
from ..results import build_results

router = APIRouter(tags=["public"])


@router.get("/election/status")
async def election_status(pools: Pools = Depends(get_pools)):
    return await election.get_state(pools.registry)


@router.get("/results/final")
async def final_results(pools: Pools = Depends(get_pools)):
    """Only available after voting has closed."""
    state = await election.get_state(pools.registry)
    if state["status"] != "closed":
        return JSONResponse(status_code=403, content={"detail": "Final results are published when voting closes."})
    results = await build_results(pools, published=False)
    return {**results, "closedAt": state["closedAt"]}


@router.get("/health")
async def health(pools: Pools = Depends(get_pools)):
    """Checks both databases. Also wakes up free-tier databases that have gone to sleep."""
    status = {}
    for name, pool in (("registry", pools.registry), ("ballot", pools.ballot)):
        try:
            async with pool.connection() as conn:
                await conn.execute("SELECT 1")
                await conn.rollback()
            status[name] = "ok"
        except Exception:
            status[name] = "unavailable"
    ok = all(v == "ok" for v in status.values())
    return JSONResponse(status_code=200 if ok else 503, content={"ok": ok, "databases": status})
