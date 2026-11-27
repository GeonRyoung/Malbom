import json
import re
from datetime import datetime, timedelta
from functools import cache
from pathlib import Path
from typing import Annotated, Literal
from uuid import NAMESPACE_URL, UUID, uuid4, uuid5

from fastapi import APIRouter, Depends, Request, Response
from pydantic import Field, field_validator
from sqlalchemy import and_, case, select, update

from app.api.v1.auth import user_output
from app.api.v1.contents import ContentDetail, Difficulty, GuideStep, Kind
from app.core.auth import timestamp, transaction, utc
from app.core.errors import ProblemError
from app.core.practice import (
    begin_write,
    database_now,
    not_found,
    owned_session,
    save_result,
)
from app.core.preconditions import require_idempotency_key, require_if_match
from app.core.requests import (
    ContractRoute,
    PaginationQuery,
    RequestModel,
    ResourceId,
    no_query,
    parse_query,
)
from app.core.schemas import OutputModel, PageMeta, Timestamp
from app.db.content import Content
from app.db.pagination import page_rows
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


class TaskContext(RequestModel):
    practice_mode: Literal["assignment", "retry", "self"] | None = None
    assignment_id: ResourceId | None = None
    assessment_id: ResourceId | None = None


class PracticeSessionCreateRequest(TaskContext):
    content_id: ResourceId
    content_revision: int = Field(ge=1)


class CatalogTarget(RequestModel):
    catalog_key: str = Field(min_length=1, max_length=80)


class TextTarget(RequestModel):
    custom_text: str = Field(min_length=1, max_length=80)

    @field_validator("custom_text")
    @classmethod
    def korean_sentence(cls, value: str) -> str:
        value = " ".join(value.split())
        if not re.search("[가-힣]", value) or not re.fullmatch(
            r"""[가-힣 .,!?…·'"“”‘’()-]+""", value
        ):
            raise ValueError("한글과 기본 문장부호로 입력해 주세요.")
        return value


class CatalogPracticeRequest(CatalogTarget, TaskContext):
    pass


class SentencePracticeRequest(TextTarget, TaskContext):
    pass


PracticeTarget = PracticeSessionCreateRequest | CatalogPracticeRequest | SentencePracticeRequest
FREE_CATEGORY = "ef4c0c87-1d7a-48cb-b106-e364069b3561"


@cache
def catalog_data():
    path = Path(__file__).resolve().parents[3] / "avatar/server/data/words.json"
    return json.loads(path.read_text(encoding="utf-8"))


@cache
def catalog():
    return {item["id"]: item for item in catalog_data()["words"]}


class PracticeCategory(OutputModel):
    id: str
    name: str


class PracticeWord(OutputModel):
    id: str
    text: str
    pron: str
    category: str


class PracticeCatalog(OutputModel):
    categories: list[PracticeCategory]
    words: list[PracticeWord]


@router.get(
    "/practice-catalog",
    operation_id="getPracticeCatalog",
    response_model=PracticeCatalog,
    dependencies=[Depends(no_query)],
)
def practice_catalog():
    return catalog_data()


def catalog_id(key: str) -> str:
    # Stable IDs for catalog history in the API's UUIDv4-shaped resource format.
    digest = uuid5(NAMESPACE_URL, f"malbom/pronunciation/{key}")
    return str(UUID(bytes=digest.bytes, version=4))


def practice_snapshot(db, user_id, target, *, assigned_materials=()) -> ContentSnapshot:
    if isinstance(target, (CatalogTarget, TextTarget)):
        if isinstance(target, CatalogTarget):
            word = catalog().get(target.catalog_key)
            if word is None:
                raise not_found()
            text = word["text"]
            category = catalog_id("category/" + word["category"])
            identifier = catalog_id("word/" + word["id"])
            kind = "word" if word["type"] == "word" else "sentence"
            pronunciation, hint = word["pron"], word["hint"]
        else:
            text = target.custom_text
            category, identifier, kind = FREE_CATEGORY, str(uuid4()), "sentence"
            pronunciation, hint = None, "입모양을 보며 문장을 천천히 읽어 보세요."
        return ContentSnapshot(
            content_id=identifier,
            content_revision=1,
            category_id=category,
            kind=kind,
            difficulty="beginner",
            title=text,
            practice_text=text,
            pronunciation_text=pronunciation,
            guide_steps=[GuideStep(order=1, instruction=hint, image=None)],
        )
    for material in assigned_materials:
        if material["contentId"] == target.content_id:
            snapshot = ContentSnapshot.model_validate(material)
            if snapshot.content_revision != target.content_revision:
                raise ProblemError(409, "CONTENT_REVISION_MISMATCH", "과제를 다시 조회해 주세요.")
            return snapshot
    content = db.scalar(
        select(Content)
        .where(Content.id == target.content_id, Content.status == "published")
        .with_for_update()
    )
    if content is None:
        # Catalog and free text are private session snapshots when restarting a practice.
        previous = db.scalar(
            select(PracticeSession.content)
            .where(
                PracticeSession.user_id == user_id, PracticeSession.content_id == target.content_id
            )
            .order_by(PracticeSession.created_at.desc())
            .limit(1)
        )
        allowed = {FREE_CATEGORY} | {
            catalog_id("category/" + w["category"]) for w in catalog().values()
        }
        if previous is None or previous["categoryId"] not in allowed:
            raise not_found()
        snapshot = ContentSnapshot.model_validate(previous)
    else:
        snapshot = published_snapshot(content)
    if snapshot.content_revision != target.content_revision:
        raise ProblemError(409, "CONTENT_REVISION_MISMATCH", "콘텐츠를 다시 조회해 주세요.")
    return snapshot


def published_snapshot(content):
    detail = ContentDetail.model_validate(content)
    return ContentSnapshot(
        content_id=detail.id,
        content_revision=detail.revision,
        **detail.model_dump(
            include=set(ContentSnapshot.model_fields) & set(ContentDetail.model_fields)
        ),
    )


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


class PracticeSessionDetail(PracticeSessionOutput):
    assignment_id: ResourceId | None = None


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
    dependencies=[Depends(require_idempotency_key), Depends(no_query)],
)
def create_session(request: Request, body: PracticeTarget):
    with transaction() as db:
        user, time, fingerprint, replay = begin_write(
            db, request, body.model_dump(by_alias=True, exclude_none=True)
        )
        if replay is not None:
            return replay
        from app.api.v1.learning import get_task
        from app.db.institution import Learner
        from app.db.learning import TaskSession

        child = db.scalar(select(Learner).where(Learner.practice_user_id == user.id))
        if child is None and user_output(user).policy_consent_required:
            raise ProblemError(
                403, "POLICY_CONSENT_REQUIRED", "현재 정책에 대한 동의가 필요합니다."
            )
        mode = body.practice_mode
        if mode is not None and (
            child is None
            or body.assessment_id
            or (mode == "assignment") != bool(body.assignment_id)
        ):
            raise ProblemError(422, "ACTIVITY_MODE_INVALID", "연습 종류와 과제 연결을 확인하세요.")
        if child and not body.assessment_id and mode is None:
            mode = "assignment" if body.assignment_id else "self"
        task = None
        if body.assignment_id or body.assessment_id:
            if not child or (body.assignment_id and body.assessment_id):
                raise not_found()
            task, _ = get_task(
                db,
                body.assignment_id or body.assessment_id,
                user.id,
                {"device"},
                kind="assignment" if body.assignment_id else "assessment",
                lock=True,
            )
        snapshot = practice_snapshot(
            db,
            user.id,
            body,
            assigned_materials=task.config.get("materials", []) if task else (),
        )
        if mode == "retry":
            prior = db.scalar(
                select(PracticeSession.id)
                .where(
                    PracticeSession.user_id == user.id,
                    PracticeSession.status == "completed",
                    PracticeSession.content_id == snapshot.content_id,
                )
                .limit(1)
            )
            if prior is None:
                raise ProblemError(
                    409, "RETRY_TARGET_REQUIRED", "전에 완료한 연습 대상을 선택하세요."
                )
        if task:
            permitted = (
                task.config["contentIds"]
                if body.assignment_id
                else [catalog_id("word/" + k) for k in task.config["catalogKeys"]]
            )
            if task.status != "assigned" or snapshot.content_id not in permitted:
                raise ProblemError(409, "TASK_TARGET_INVALID", "배정된 연습 대상을 확인하세요.")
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
        row = PracticeSession(
            user_id=user.id,
            content_id=snapshot.content_id,
            content=snapshot.model_dump(by_alias=True),
            activity_mode=mode,
            created_at=time,
            expires_at=time + timedelta(hours=24),
        )
        db.add(row)
        db.flush()
        if task:
            db.add(TaskSession(session_id=row.id, task_id=task.id))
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
        rows, total = page_rows(
            db,
            select(PracticeSession).where(*filters),
            order=(("created_at", True), ("id", True)),
            page=query.page,
            page_size=query.page_size,
        )
        return PracticeSessionList(
            items=[session_output(dict(row), time) for row in rows],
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
    response_model=PracticeSessionDetail,
    response_model_exclude_unset=True,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(no_query)],
)
def get_session(request: Request, response: Response, sessionId: ResourceId):
    with transaction() as db:
        row = owned_session(db, request.state.auth_user_id, sessionId)
        value = session_output(row, database_now(db))
        response.headers["ETag"] = etag(value)
        if row.activity_mode == "assignment":
            from app.db.learning import TaskSession

            link = db.get(TaskSession, row.id)
            if link:
                return PracticeSessionDetail(**value.model_dump(), assignment_id=link.task_id)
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
            if target == "completed" and row.activity_mode in ("retry", "self"):
                from app.api.v1.learning import KOREA, record_activity
                from app.core.institution import consent_valid
                from app.db.institution import Learner

                learner = db.scalar(
                    select(Learner).where(Learner.practice_user_id == user.id).with_for_update()
                )
                if not learner or learner.status != "active" or not consent_valid(db, learner):
                    raise not_found()
                record_activity(
                    db,
                    learner,
                    row.activity_mode,
                    row,
                    time.astimezone(KOREA).date().isoformat(),
                    {},
                )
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
    dependencies=[Depends(require_if_match), Depends(require_idempotency_key), Depends(no_query)],
)
def complete_session(request: Request, sessionId: ResourceId):
    return finish_session(request, sessionId, "completed")


@router.post(
    "/practice-sessions/{sessionId}/abandon",
    operation_id="abandonPracticeSession",
    response_model=PracticeSessionOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(require_if_match), Depends(require_idempotency_key), Depends(no_query)],
)
def abandon_session(request: Request, sessionId: ResourceId):
    return finish_session(request, sessionId, "abandoned")
