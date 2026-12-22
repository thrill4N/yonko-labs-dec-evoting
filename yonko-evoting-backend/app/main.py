"""The FastAPI app."""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import get_settings
from .db import create_pools
from .results import Broadcaster, checkpoint_loop, publisher_loop
from .routers import analyst, public, voting

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    pools = create_pools(settings)
    await pools.open()
    app.state.pools = pools
    app.state.broadcaster = Broadcaster()
    tasks = [
        asyncio.create_task(publisher_loop(pools, app.state.broadcaster, settings.publish_interval_seconds)),
        asyncio.create_task(checkpoint_loop(pools, settings.checkpoint_interval_seconds)),
    ]
    try:
        yield
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await pools.close()


def create_app() -> FastAPI:
    settings = get_settings()
    prefix = settings.api_prefix.rstrip("/")
    app = FastAPI(
        title="DEC E-Voting API",
        version="1.0.0",
        description="Yonko Labs prototype. Voters and ballots are kept in two separate databases.",
        lifespan=lifespan,
        docs_url=f"{prefix}/docs",
        redoc_url=None,
        openapi_url=f"{prefix}/openapi.json",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.origins,
        allow_credentials=True,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type", "Authorization"],
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        # Don't send the input back: it could be an ID number or a password.
        errors = [{"loc": list(e.get("loc", ())), "msg": e.get("msg", "")} for e in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": "Invalid request.", "errors": errors})

    for r in (public.router, voting.router, analyst.router):
        app.include_router(r, prefix=prefix)
    return app


app = create_app()
