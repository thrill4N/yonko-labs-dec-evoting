from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.config.logging_config import log_event
from app.domain.exceptions import DomainError

logger = logging.getLogger("dec.errors")


def _request_id(request: Request) -> str:
    return str(getattr(request.state, "request_id", "unknown"))


def register_exception_handlers(app: FastAPI) -> None:
    """Centralized exception mapping preventing stack traces, SQL, or secret leakage."""

    @app.exception_handler(DomainError)
    async def handle_domain_error(request: Request, exc: DomainError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "detail": exc.message,
                "error": {
                    "code": exc.error_code,
                    "message": exc.message,
                    "requestId": _request_id(request),
                },
            },
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        request: Request, _exc: RequestValidationError
    ) -> JSONResponse:
        # Never echo submitted field values (which may contain voter IDs or passwords).
        return JSONResponse(
            status_code=422,
            content={
                "detail": "One or more input fields are invalid.",
                "error": {
                    "code": "INVALID_INPUT",
                    "message": "One or more input fields are invalid.",
                    "requestId": _request_id(request),
                },
            },
        )

    @app.exception_handler(Exception)
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        req_id = _request_id(request)
        log_event(
            logger,
            logging.ERROR,
            "unhandled_exception",
            requestId=req_id,
            exceptionType=type(exc).__name__,
        )
        return JSONResponse(
            status_code=500,
            content={
                "detail": "An unexpected error occurred.",
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected error occurred.",
                    "requestId": req_id,
                },
            },
        )
