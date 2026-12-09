from typing import Annotated, Literal, Self

from fastapi import APIRouter, Depends, Request
from pydantic import Field, field_validator, model_validator
from sqlalchemy import select

from app.analysis.citations import visible_summary
from app.core.auth import timestamp, transaction, utc
from app.core.errors import ProblemError
from app.core.practice import begin_write, database_now, not_found, owned_session, save_result
from app.core.preconditions import require_idempotency_key
from app.core.requests import (
    ContractRoute,
    PaginationQuery,
    RequestModel,
    ResourceId,
    no_query,
    pagination_query,
)
from app.core.schemas import OutputModel, PageMeta, Timestamp
from app.db.analysis import reserved_slots
from app.db.attempt import PracticeAttempt
from app.db.pagination import page_rows

router = APIRouter(route_class=ContractRoute)
Rating = Literal["easy", "normal", "hard"]
AnalysisStatus = Literal["succeeded", "failed"]


class FeedbackCard(RequestModel):
    title: str = Field(min_length=1, max_length=40)
    message: str = Field(min_length=1, max_length=200)

    @field_validator("title", "message", mode="wrap")
    @classmethod
    def display_text(cls, value, handler):
        return OutputModel.display_text(value, handler)


class SoundGraph(RequestModel):
    interval_ms: int = Field(ge=10, le=1000)
    levels: list[Annotated[int, Field(ge=0, le=100)]] = Field(min_length=1, max_length=600)


class AttemptAnalysisSummary(RequestModel):
    feedback_cards: list[FeedbackCard] = Field(min_length=1, max_length=5)
    sound_graph: SoundGraph | None


class PracticeAttemptCreateRequest(RequestModel):
    practice_duration_ms: int = Field(ge=1000, le=300000)
    self_rating: Rating | None = None
    analysis_status: AnalysisStatus
    analysis_summary: AttemptAnalysisSummary | None

    @model_validator(mode="after")
    def summary_matches_status(self) -> Self:
        if (self.analysis_status == "succeeded") != (self.analysis_summary is not None):
            raise ValueError("성공한 분석에만 요약이 필요합니다.")
        return self


class PracticeAttemptOutput(OutputModel):
    id: ResourceId
    session_id: ResourceId
    ordinal: int = Field(ge=1, le=100)
    practice_duration_ms: int = Field(ge=1000, le=300000)
    self_rating: Rating | None
    analysis_status: AnalysisStatus
    analysis_summary: AttemptAnalysisSummary | None
    recorded_at: Timestamp


class PracticeAttemptList(OutputModel):
    items: list[PracticeAttemptOutput] = Field(max_length=100)
    page: PageMeta


def attempt_output(row):
    values = (
        row
        if isinstance(row, dict)
        else {name: getattr(row, name) for name in PracticeAttemptOutput.model_fields}
    )
    return PracticeAttemptOutput(
        **{
            **values,
            "analysis_summary": visible_summary(values["analysis_summary"]),
            "recorded_at": timestamp(values["recorded_at"]),
        }
    )


@router.post(
    "/practice-sessions/{sessionId}/attempts",
    operation_id="createPracticeAttempt",
    status_code=201,
    response_model=PracticeAttemptOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(require_idempotency_key), Depends(no_query)],
)
def create_attempt(request: Request, sessionId: ResourceId, body: PracticeAttemptCreateRequest):
    with transaction() as db:
        # Same lock order as session completion: idempotency key -> user -> session.
        user, _, fingerprint, replay = begin_write(
            db, request, body.model_dump(by_alias=True, exclude_unset=True)
        )
        if replay is not None:
            return replay
        session = owned_session(db, user.id, sessionId, lock=True)
        time = database_now(db)
        if session.status != "in_progress" or utc(session.expires_at) <= time:
            raise ProblemError(409, "SESSION_NOT_ACTIVE", "진행 중인 연습이 아닙니다.")
        if session.attempt_count + reserved_slots(db, session.id) >= 100:
            raise ProblemError(409, "ATTEMPT_LIMIT_REACHED", "세션당 시도는 최대 100회입니다.")
        row = PracticeAttempt(
            session_id=session.id,
            ordinal=session.attempt_count + 1,
            practice_duration_ms=body.practice_duration_ms,
            self_rating=body.self_rating,
            analysis_status=body.analysis_status,
            analysis_summary=body.analysis_summary.model_dump(by_alias=True)
            if body.analysis_summary
            else None,
            recorded_at=time,
        )
        db.add(row)
        session.attempt_count += 1
        session.total_practice_duration_ms += body.practice_duration_ms
        session.revision += 1
        db.flush()
        value = attempt_output(row)
        # Replay ownership is tied to the parent session, including after it is finished.
        return save_result(
            db,
            request,
            fingerprint,
            session,
            value.model_dump(by_alias=True),
            {"Location": f"/api/v1/practice-sessions/{session.id}/attempts/{row.id}"},
            201,
        )


@router.get(
    "/practice-sessions/{sessionId}/attempts",
    operation_id="listPracticeAttempts",
    response_model=PracticeAttemptList,
    openapi_extra={"x-audience": "member"},
)
def list_attempts(
    request: Request,
    sessionId: ResourceId,
    query: Annotated[PaginationQuery, Depends(pagination_query)],
):
    with transaction() as db:
        owned_session(db, request.state.auth_user_id, sessionId)
        rows, total = page_rows(
            db,
            select(PracticeAttempt).where(PracticeAttempt.session_id == sessionId),
            order=(("ordinal", False), ("id", False)),
            page=query.page,
            page_size=query.page_size,
        )
        return PracticeAttemptList(
            items=[attempt_output(dict(row)) for row in rows],
            page=PageMeta(
                page=query.page,
                page_size=query.page_size,
                total_items=total,
                total_pages=(total + query.page_size - 1) // query.page_size,
            ),
        )


@router.get(
    "/practice-sessions/{sessionId}/attempts/{attemptId}",
    operation_id="getPracticeAttempt",
    response_model=PracticeAttemptOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(no_query)],
)
def get_attempt(request: Request, sessionId: ResourceId, attemptId: ResourceId):
    with transaction() as db:
        owned_session(db, request.state.auth_user_id, sessionId)
        row = db.scalar(
            select(PracticeAttempt).where(
                PracticeAttempt.id == attemptId, PracticeAttempt.session_id == sessionId
            )
        )
        if row is None:
            raise not_found()
        return attempt_output(row)
