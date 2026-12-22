from __future__ import annotations

import logging
import time
import uuid

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint

from app.config.logging_config import log_event

logger = logging.getLogger("dec.http")


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Applies baseline HTTP security headers and request correlation IDs."""

    def __init__(self, app: object, max_body_bytes: int = 65536) -> None:
        super().__init__(app)  # type: ignore[arg-type]
        self._max_body_bytes = max_body_bytes

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        content_length = request.headers.get("content-length")
        if content_length and content_length.isdigit() and int(content_length) > self._max_body_bytes:
            return JSONResponse(
                status_code=413,
                content={
                    "error": {
                        "code": "PAYLOAD_TOO_LARGE",
                        "message": "Request body exceeds allowed size.",
                    }
                },
            )

        request_id = uuid.uuid4().hex[:16]
        request.state.request_id = request_id
        started = time.perf_counter()

        response = await call_next(request)

        elapsed_ms = round((time.perf_counter() - started) * 1000, 2)
        response.headers["X-Request-Id"] = request_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"

        # Log metadata only — never request bodies, IDs, tokens, or party choices.
        log_event(
            logger,
            logging.INFO,
            "http_request",
            requestId=request_id,
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            latencyMs=elapsed_ms,
        )
        return response
