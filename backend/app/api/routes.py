from __future__ import annotations

import asyncio
import json
import secrets
from collections.abc import AsyncIterator
from typing import Any, Literal, cast

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse

from app.api.dependencies import (
    AppContainer,
    get_client_key,
    get_container,
    require_analyst,
    require_csrf,
    require_terminal,
)
from app.api.schemas import (
    AnalystLoginInvalidResponse,
    AnalystLoginLockedResponse,
    AnalystLoginRequest,
    AnalystResponse,
    AuditEventDto,
    AuditReportDto,
    BallotCastRequest,
    BallotCastResponse,
    ChainStatusDto,
    CheckInRejectedResponse,
    CheckInRequest,
    CheckInSuccessResponse,
    ElectionStateDto,
    FinalResultsDto,
    HealthResponse,
    PartyVotesDto,
    ProvinceName,
    ProvinceResultsDto,
    ReconciliationDto,
    ResultsDto,
    TerminalSetupRequest,
    TerminalSetupResponse,
)
from app.application.analytics_service import ResultsSnapshot
from app.application.audit_service import AuditReportSnapshot
from app.domain.exceptions import ResultsNotPublishedError
from app.domain.models import (
    CheckInStatus,
    ElectionState,
    ElectionStatus,
    PartyCode,
    ProvinceCode,
    TerminalClaims,
)

router = APIRouter(prefix="/api")


def _to_election_dto(state: ElectionState) -> ElectionStateDto:
    return ElectionStateDto(
        status=state.status.value,
        openedAt=state.opened_at.isoformat() if state.opened_at else None,
        closedAt=state.closed_at.isoformat() if state.closed_at else None,
    )


def _to_results_dto(snapshot: ResultsSnapshot) -> ResultsDto:
    return ResultsDto(
        updatedAt=snapshot.updated_at.isoformat(),
        provinces=[
            ProvinceResultsDto(
                province=cast(ProvinceName, p.province.display_name),
                registered=p.registered,
                votesCast=p.votes_cast,
                parties=[
                    PartyVotesDto(party=pv.party.value, votes=pv.votes)
                    for pv in p.parties
                ],
            )
            for p in snapshot.provinces
        ],
    )


def _to_audit_dto(report: AuditReportSnapshot) -> AuditReportDto:
    return AuditReportDto(
        chain=ChainStatusDto(
            intact=report.chain.intact,
            entriesChecked=report.chain.entries_checked,
            checkedAt=report.chain.checked_at.isoformat(),
            brokenAt=report.chain.broken_at,
        ),
        reconciliation=[
            ReconciliationDto(
                province=cast(ProvinceName, row.province.display_name),
                votersMarked=row.voters_marked,
                ballots=row.ballots,
                tallySum=row.tally_sum,
            )
            for row in report.reconciliation
        ],
        events=[
            AuditEventDto(
                time=str(ev.detail.get("time") or ev.created_at.isoformat()),
                type=ev.event_type,
                detail=str(ev.detail.get("message") or ev.detail.get("reason") or ev.event_type),
            )
            for ev in report.events
        ],
    )


@router.get("/health", response_model=HealthResponse, tags=["Health"])
def health(container: AppContainer = Depends(get_container)) -> Response:
    a_ok = container.project_a_pool.ping()
    b_ok = container.project_b_pool.ping()
    status_text: Literal["ok", "degraded"] = "ok" if (a_ok and b_ok) else "degraded"
    body = HealthResponse(status=status_text, registryDb=a_ok, ballotBoxDb=b_ok)
    return JSONResponse(status_code=200 if (a_ok and b_ok) else 503, content=body.model_dump())


# --- Voter Portal & Terminal Routes ---


@router.post("/terminal/setup", response_model=TerminalSetupResponse, tags=["Terminal"])
def terminal_setup(
    payload: TerminalSetupRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
) -> TerminalSetupResponse:
    province = ProvinceCode.from_input(payload.province)
    issued = container.terminal_service.setup_terminal(
        province=province,
        pin=payload.pin,
        client_key=get_client_key(request),
    )
    return TerminalSetupResponse(terminalToken=issued.token)


@router.post(
    "/checkin",
    response_model=CheckInSuccessResponse | CheckInRejectedResponse,
    tags=["Voting"],
)
def check_in(
    payload: CheckInRequest,
    request: Request,
    terminal: TerminalClaims = Depends(require_terminal),
    container: AppContainer = Depends(get_container),
) -> Response:
    outcome = container.checkin_service.check_in(
        terminal=terminal,
        raw_id_number=payload.idNumber,
        client_key=get_client_key(request),
    )
    if outcome.status is CheckInStatus.SUCCESS and outcome.issued_token is not None:
        return JSONResponse(
            status_code=200,
            content=CheckInSuccessResponse(
                ballotToken=outcome.issued_token.token,
                expiresAt=outcome.issued_token.expires_at.isoformat(),
            ).model_dump(),
        )
    conflict_statuses = {
        CheckInStatus.ALREADY_VOTED,
        CheckInStatus.VOTING_NOT_OPEN,
        CheckInStatus.VOTING_CLOSED,
    }
    return JSONResponse(
        status_code=409 if outcome.status in conflict_statuses else 403,
        content=CheckInRejectedResponse(
            reason=cast(
                Literal[
                    "not_registered",
                    "already_voted",
                    "wrong_province",
                    "voting_not_open",
                    "voting_closed",
                ],
                outcome.status.value,
            )
        ).model_dump(),
    )


@router.post("/ballots", response_model=BallotCastResponse, tags=["Voting"])
def cast_ballot(
    payload: BallotCastRequest,
    terminal: TerminalClaims = Depends(require_terminal),
    container: AppContainer = Depends(get_container),
) -> BallotCastResponse:
    party = PartyCode(payload.party)
    container.ballot_service.cast_ballot(
        ballot_token=payload.ballotToken, party=party, terminal=terminal
    )
    return BallotCastResponse(recorded=True)


@router.post("/audit/lost-token", status_code=204, tags=["Voting"])
def report_lost_token(
    terminal: TerminalClaims = Depends(require_terminal),
    container: AppContainer = Depends(get_container),
) -> Response:
    container.ballot_service.report_lost_token(terminal)
    return Response(status_code=204)


# --- Analyst Authentication Routes ---


@router.post(
    "/analyst/login",
    response_model=AnalystResponse | AnalystLoginInvalidResponse | AnalystLoginLockedResponse,
    tags=["Analyst"],
)
def analyst_login(
    payload: AnalystLoginRequest,
    request: Request,
    container: AppContainer = Depends(get_container),
) -> Response:
    outcome = container.analyst_auth_service.login(
        raw_analyst_id=payload.analystId,
        password=payload.password,
        client_key=get_client_key(request),
    )
    if outcome.ok and outcome.analyst_id and outcome.session_token:
        resp = JSONResponse(
            status_code=200,
            content=AnalystResponse(analystId=outcome.analyst_id).model_dump(),
        )
        resp.set_cookie(
            key=container.settings.session_cookie_name,
            value=outcome.session_token,
            max_age=container.settings.analyst_session_ttl_seconds,
            httponly=True,
            secure=container.settings.cookie_secure,
            samesite=cast(Literal["lax", "strict", "none"], container.settings.cookie_samesite),
            path="/",
        )
        # Double-submit CSRF cookie (JS-readable) paired with HttpOnly session cookie.
        resp.set_cookie(
            key=container.settings.csrf_cookie_name,
            value=secrets.token_urlsafe(24),
            max_age=container.settings.analyst_session_ttl_seconds,
            httponly=False,
            secure=container.settings.cookie_secure,
            samesite=cast(Literal["lax", "strict", "none"], container.settings.cookie_samesite),
            path="/",
        )
        return resp
    if outcome.locked:
        return JSONResponse(status_code=423, content=AnalystLoginLockedResponse().model_dump())
    return JSONResponse(
        status_code=401,
        content=AnalystLoginInvalidResponse(attemptsLeft=outcome.attempts_left).model_dump(),
    )


@router.post("/analyst/logout", status_code=204, tags=["Analyst"])
def analyst_logout(
    request: Request,
    _csrf: None = Depends(require_csrf),
    container: AppContainer = Depends(get_container),
) -> Response:
    raw_cookie = request.cookies.get(container.settings.session_cookie_name)
    container.analyst_auth_service.logout(raw_cookie)
    resp = Response(status_code=204)
    resp.delete_cookie(
        key=container.settings.session_cookie_name,
        path="/",
        httponly=True,
        secure=container.settings.cookie_secure,
        samesite=cast(Literal["lax", "strict", "none"], container.settings.cookie_samesite),
    )
    resp.delete_cookie(
        key=container.settings.csrf_cookie_name,
        path="/",
        httponly=False,
        secure=container.settings.cookie_secure,
        samesite=cast(Literal["lax", "strict", "none"], container.settings.cookie_samesite),
    )
    return resp


@router.get("/analyst/me", response_model=AnalystResponse, tags=["Analyst"])
def analyst_me(analyst_id: str = Depends(require_analyst)) -> AnalystResponse:
    return AnalystResponse(analystId=analyst_id)


# --- Election Lifecycle Routes ---


@router.get("/election/status", response_model=ElectionStateDto, tags=["Election"])
def get_election_status(container: AppContainer = Depends(get_container)) -> ElectionStateDto:
    return _to_election_dto(container.election_service.get_state())


@router.post("/election/open", response_model=ElectionStateDto, tags=["Election"])
def open_election(
    _analyst_id: str = Depends(require_analyst),
    _csrf: None = Depends(require_csrf),
    container: AppContainer = Depends(get_container),
) -> ElectionStateDto:
    return _to_election_dto(container.election_service.open_election())


@router.post("/election/close", response_model=ElectionStateDto, tags=["Election"])
def close_election(
    _analyst_id: str = Depends(require_analyst),
    _csrf: None = Depends(require_csrf),
    container: AppContainer = Depends(get_container),
) -> ElectionStateDto:
    return _to_election_dto(container.election_service.close_election())


@router.get("/results/final", response_model=FinalResultsDto, tags=["Election"])
def get_final_results(container: AppContainer = Depends(get_container)) -> FinalResultsDto:
    state = container.election_service.get_state()
    if state.status is not ElectionStatus.CLOSED or state.closed_at is None:
        raise ResultsNotPublishedError()
    snapshot = _to_results_dto(container.analytics_service.get_results())
    return FinalResultsDto(closedAt=state.closed_at.isoformat(), provinces=snapshot.provinces)


# --- Analytics & Live SSE Stream Routes (Analyst-Only) ---


@router.get("/results", response_model=ResultsDto, tags=["Analytics"])
def get_results(
    _analyst_id: str = Depends(require_analyst),
    container: AppContainer = Depends(get_container),
) -> ResultsDto:
    return _to_results_dto(container.analytics_service.get_results())


@router.get("/results/stream", tags=["Analytics"])
async def stream_results(
    request: Request,
    _analyst_id: str = Depends(require_analyst),
    container: AppContainer = Depends(get_container),
) -> StreamingResponse:
    async def event_generator() -> AsyncIterator[str]:
        # Emit an initial aggregate snapshot immediately on subscribe.
        initial = _to_results_dto(container.analytics_service.get_results()).model_dump()
        yield f"event: totals\ndata: {json.dumps(initial, separators=(',', ':'))}\n\n"

        subscription = container.sse_broker.subscribe()
        while True:
            if await request.is_disconnected():
                break
            try:
                await asyncio.wait_for(subscription.__anext__(), timeout=15.0)
                snapshot = _to_results_dto(container.analytics_service.get_results()).model_dump()
                yield f"event: totals\ndata: {json.dumps(snapshot, separators=(',', ':'))}\n\n"
            except TimeoutError:
                # SSE keep-alive comment prevents idle proxy disconnects.
                yield ": keepalive\n\n"
            except StopAsyncIteration:
                break

    headers: dict[str, Any] = {
        "Cache-Control": "no-cache",
        "X-Accel-Buffering": "no",
    }
    return StreamingResponse(event_generator(), media_type="text/event-stream", headers=headers)


# --- Audit & Reconciliation Routes (Analyst-Only) ---


@router.get("/audit", response_model=AuditReportDto, tags=["Audit"])
def get_audit_report(
    _analyst_id: str = Depends(require_analyst),
    container: AppContainer = Depends(get_container),
) -> AuditReportDto:
    return _to_audit_dto(container.audit_service.build_report(verify_and_log=False))


@router.post("/audit/verify", response_model=AuditReportDto, tags=["Audit"])
def verify_audit_chain(
    _analyst_id: str = Depends(require_analyst),
    _csrf: None = Depends(require_csrf),
    container: AppContainer = Depends(get_container),
) -> AuditReportDto:
    return _to_audit_dto(container.audit_service.build_report(verify_and_log=True))
