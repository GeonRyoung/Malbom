from datetime import datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field, field_validator
from sqlalchemy import and_, case, func, select, true, update

from app.api.v1.auth import Timestamp, user_output
from app.api.v1.contents import ContentDetail, Difficulty, GuideStep, Kind, OutputModel, PageMeta
from app.core.auth import timestamp, transaction, utc
from app.core.errors import ProblemError
from app.core.practice import (
    begin_write,
    database_now,
    not_found,
    owned_session,
    save_result,
    write_headers,
)
from app.core.requests import (
    ContractRoute,
    PaginationQuery,
    RequestModel,
    ResourceId,
    no_query,
    parse_query,
)
from app.db.content import Content
from app.db.practice import PracticeSession

router = APIRouter(route_class=ContractRoute)
Status = Literal["in_progress", "completed", "abandoned", "expired"]


class ContentSnapshot(OutputModel):
    content_id: ResourceId
    content_revision: int = Field(ge=1)
    category_id: ResourceId
    kind: Kind
    difficulty: Difficulty
    title: str = Field(min_length=1, max_length=80)
    practice_text: str = Field(min_length=1, max_length=200)
    pronunciation_text: str | None = Field(min_length=1, max_length=200)
    guide_steps: list[GuideStep] = Field(min_length=1, max_length=20)


class PracticeSessionCreateRequest(RequestModel):
    content_id: ResourceId
    content_revision: int = Field(ge=1)


class PracticeSessionOutput(OutputModel):
    id: ResourceId
    content: ContentSnapshot
    status: Status
    attempt_count: int = Field(ge=0, le=100)
    total_practice_duration_ms: int = Field(ge=0, le=30000000)
    created_at: Timestamp
    expires_at: Timestamp
    finished_at: Timestamp | None
    revision: int = Field(ge=1)


class PracticeSessionList(OutputModel):
    items: list[PracticeSessionOutput] = Field(max_length=100)
    page: PageMeta


class PracticeQuery(PaginationQuery):
    status: Status | None = None
    content_id: ResourceId | None = None
    created_from: str | None = Field(
        default=None, pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$"
    )
    created_to: str | None = Field(
        default=None, pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$"
    )

    @field_validator("created_from", "created_to")
    @classmethod
    def valid_time(cls, value):
        if value is not None:
            datetime.fromisoformat(value)
        return value


def practice_query(request: Request):
    query = parse_query(request, PracticeQuery)
    if (
        query.created_from
        and query.created_to
        and datetime.fromisoformat(query.created_from) >= datetime.fromisoformat(query.created_to)
    ):
        raise ProblemError(422, "DATE_RANGE_INVALID", "시작 시각은 종료 시각보다 앞서야 합니다.")
    return query


def session_output(row, time):
    # Accept ORM objects and the single-statement list query's mappings.
    values = (
        row
        if isinstance(row, dict)
        else {field: getattr(row, field) for field in PracticeSessionOutput.model_fields}
    )
    expired = values["status"] == "in_progress" and utc(values["expires_at"]) <= time
    return PracticeSessionOutput(
        **{
            key: values[key]
            for key in ("id", "content", "attempt_count", "total_practice_duration_ms", "revision")
        },
        status="expired" if expired else values["status"],
        created_at=timestamp(values["created_at"]),
        expires_at=timestamp(values["expires_at"]),
        finished_at=timestamp(values["expires_at"])
        if expired
        else timestamp(values["finished_at"])
        if values["finished_at"]
        else None,
    )


def etag(value):
    return f'"session:{value.id}:r{value.revision}:{value.status}"'


@router.post(
    "/practice-sessions",
    operation_id="createPracticeSession",
    status_code=201,
    response_model=PracticeSessionOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(write_headers), Depends(no_query)],
)
def create_session(request: Request, body: PracticeSessionCreateRequest):
    with transaction() as db:
        user, time, fingerprint, replay = begin_write(db, request, body.model_dump(by_alias=True))
        if replay is not None:
            return replay
        if user_output(user).policy_consent_required:
            raise ProblemError(
                403, "POLICY_CONSENT_REQUIRED", "현재 정책에 대한 동의가 필요합니다."
            )
        # Content row lock serializes snapshot creation with later admin edits.
        content = db.scalar(
            select(Content)
            .where(Content.id == body.content_id, Content.status == "published")
            .with_for_update()
        )
        if content is None:
            raise not_found()
        if content.revision != body.content_revision:
            raise ProblemError(409, "CONTENT_REVISION_MISMATCH", "콘텐츠를 다시 조회해 주세요.")
        time = database_now(db)
        db.execute(
            update(PracticeSession)
            .where(
                PracticeSession.user_id == user.id,
                PracticeSession.status == "in_progress",
                PracticeSession.expires_at <= time,
            )
            .values(status="expired", finished_at=PracticeSession.expires_at)
        )
        active = db.scalar(
            select(PracticeSession).where(
                PracticeSession.user_id == user.id, PracticeSession.status == "in_progress"
            )
        )
        if active is not None:
            raise ProblemError(
                409, "ACTIVE_SESSION_EXISTS", "진행 중인 연습이 있습니다.", resource_id=active.id
            )
        detail = ContentDetail.model_validate(content)
        snapshot = ContentSnapshot(
            content_id=detail.id,
            content_revision=detail.revision,
            **detail.model_dump(
                exclude={
                    "id",
                    "revision",
                    "summary",
                    "estimated_seconds",
                    "sort_order",
                    "updated_at",
                }
            ),
        )
        row = PracticeSession(
            user_id=user.id,
            content_id=content.id,
            content=snapshot.model_dump(by_alias=True),
            created_at=time,
            expires_at=time + timedelta(hours=24),
        )
        db.add(row)
        db.flush()
        value = session_output(row, time)
        return save_result(
            db,
            request,
            fingerprint,
            row,
            value.model_dump(by_alias=True),
            {"ETag": etag(value), "Location": f"/api/v1/practice-sessions/{row.id}"},
            201,
        )


@router.get(
    "/practice-sessions",
    operation_id="listPracticeSessions",
    response_model=PracticeSessionList,
    openapi_extra={"x-audience": "member"},
)
def list_sessions(request: Request, query: Annotated[PracticeQuery, Depends(practice_query)]):
    with transaction() as db:
        time = database_now(db)
        effective = case(
            (
                and_(PracticeSession.status == "in_progress", PracticeSession.expires_at <= time),
                "expired",
            ),
            else_=PracticeSession.status,
        )
        filters = [PracticeSession.user_id == request.state.auth_user_id]
        if query.status:
            filters.append(effective == query.status)
        if query.content_id:
            filters.append(PracticeSession.content_id == query.content_id)
        if query.created_from:
            filters.append(PracticeSession.created_at >= datetime.fromisoformat(query.created_from))
        if query.created_to:
            filters.append(PracticeSession.created_at < datetime.fromisoformat(query.created_to))
        filtered = select(PracticeSession).where(*filters).cte("filtered_sessions")
        totals = select(func.count().label("total_items")).select_from(filtered).cte("totals")
        page = (
            select(filtered)
            .order_by(filtered.c.created_at.desc(), filtered.c.id.desc())
            .offset((query.page - 1) * query.page_size)
            .limit(query.page_size)
            .cte("page_items")
        )
        rows = (
            db.execute(
                select(totals.c.total_items, *page.c)
                .select_from(totals.outerjoin(page, true()))
                .order_by(page.c.created_at.desc(), page.c.id.desc())
            )
            .mappings()
            .all()
        )
        total = rows[0]["total_items"]
        return PracticeSessionList(
            items=[session_output(dict(row), time) for row in rows if row["id"] is not None],
            page=PageMeta(
                page=query.page,
                page_size=query.page_size,
                total_items=total,
                total_pages=(total + query.page_size - 1) // query.page_size,
            ),
        )


@router.get(
    "/practice-sessions/{sessionId}",
    operation_id="getPracticeSession",
    response_model=PracticeSessionOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(no_query)],
)
def get_session(request: Request, response: Response, sessionId: ResourceId):
    with transaction() as db:
        row = owned_session(db, request.state.auth_user_id, sessionId)
        value = session_output(row, database_now(db))
        response.headers["ETag"] = etag(value)
        return value


def finish_session(request, session_id, target):
    with transaction() as db:
        user, _, fingerprint, replay = begin_write(db, request, None)
        if replay is not None:
            return replay
        row = owned_session(db, user.id, session_id, lock=True)
        time = database_now(db)
        value = session_output(row, time)
        if request.headers["if-match"] != etag(value):
            raise ProblemError(412, "REVISION_MISMATCH", "최신 연습 상태를 다시 조회해 주세요.")
        if value.status != target:
            if value.status != "in_progress":
                raise ProblemError(409, "SESSION_NOT_ACTIVE", "진행 중인 연습이 아닙니다.")
            if target == "completed" and row.attempt_count == 0:
                raise ProblemError(409, "NO_ATTEMPTS", "저장된 연습 시도가 없습니다.")
            row.status = target
            row.finished_at = time
            row.revision += 1
        value = session_output(row, time)
        return save_result(
            db,
            request,
            fingerprint,
            row,
            value.model_dump(by_alias=True),
            {"ETag": etag(value)},
            200,
        )


@router.post(
    "/practice-sessions/{sessionId}/complete",
    operation_id="completePracticeSession",
    response_model=PracticeSessionOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(write_headers), Depends(no_query)],
)
def complete_session(request: Request, sessionId: ResourceId):
    return finish_session(request, sessionId, "completed")


@router.post(
    "/practice-sessions/{sessionId}/abandon",
    operation_id="abandonPracticeSession",
    response_model=PracticeSessionOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(write_headers), Depends(no_query)],
)
def abandon_session(request: Request, sessionId: ResourceId):
    return finish_session(request, sessionId, "abandoned")
