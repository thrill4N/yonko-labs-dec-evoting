from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.dependencies import build_container
from app.api.exception_handlers import register_exception_handlers
from app.api.middleware import SecurityHeadersMiddleware
from app.api.routes import router
from app.config.logging_config import configure_logging
from app.config.settings import Settings


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory for the Yonko Labs DEC E-Voting FastAPI backend."""
    cfg = settings or Settings()  # type: ignore[call-arg]
    configure_logging()
    container = build_container(cfg)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        container.sse_broker.bind_loop(asyncio.get_running_loop())
        container.project_a_pool.open()
        container.project_b_pool.open()
        try:
            yield
        finally:
            container.project_a_pool.close()
            container.project_b_pool.close()

    app = FastAPI(
        title="DEC Electronic Voting System API",
        version="1.0.0",
        description="Yonko Labs modular OOP backend coordinating physically separated Project A and Project B PostgreSQL databases.",
        lifespan=lifespan,
    )
    app.state.container = container

    # Strict CORS allow-list covering only the two deployed frontends.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization", "X-CSRF-Token"],
    )
    app.add_middleware(SecurityHeadersMiddleware, max_body_bytes=cfg.max_request_body_bytes)

    register_exception_handlers(app)
    app.include_router(router)
    return app
