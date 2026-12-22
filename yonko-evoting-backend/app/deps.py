"""Login checks. Terminal routes need the terminal token; analyst routes need the analyst cookie."""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import HTTPException, Request, status

from .config import get_settings
from .crypto import verify_session
from .db import Pools


@dataclass(frozen=True)
class TerminalSession:
    terminal_id: str
    province: str


@dataclass(frozen=True)
class AnalystSession:
    analyst_id: str
    expires_at: int


def get_pools(request: Request) -> Pools:
    return request.app.state.pools


def require_terminal(request: Request) -> TerminalSession:
    auth = request.headers.get("authorization", "")
    scheme, _, token = auth.partition(" ")
    claims = verify_session("terminal", token) if scheme.lower() == "bearer" else None
    if not claims:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Terminal is not set up.")
    return TerminalSession(terminal_id=claims["tid"], province=claims["province"])


def require_analyst(request: Request) -> AnalystSession:
    claims = verify_session("analyst", request.cookies.get(get_settings().cookie_name))
    if not claims:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign in required.")
    return AnalystSession(analyst_id=claims["sub"], expires_at=int(claims["exp"]))
