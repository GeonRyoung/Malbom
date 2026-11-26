from collections import Counter
from datetime import date
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Request
from pydantic import Field, model_validator
from sqlalchemy import select

from app.api.v1.institutions import DB, MemberRoute
from app.api.v1.practice import (
    CatalogTarget,
    TextTarget,
    catalog,
    practice_snapshot,
    published_snapshot,
)
from app.core import auth
from app.core.errors import ProblemError
from app.core.institution import (
    conflict,
    consent_valid,
    learner_access,
    learner_summary,
    require_membership,
)
from app.core.institution_receipts import Creation
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId
from app.db.content import Content
from app.db.institution import Learner
from app.db.learning import LearnerEvent, LearningTask, TaskSession
from app.db.practice import PracticeSession

router = APIRouter(route_class=MemberRoute)
STAFF = {"therapist"}
READ = {"therapist", "guardian"}
FAMILY = READ | {"device"}
KOREA = ZoneInfo("Asia/Seoul")
Unit = Literal["syllable", "word", "phrase", "sentence"]


def view(row):
    return {
        "id": row.id,
        "learnerId": row.learner_id,
        "kind": row.kind,
        "status": row.status,
        **row.config,
        "revision": row.revision,
        "createdAt": auth.timestamp(row.created_at),
    }


def get_task(db, task_id, uid, roles, *, kind, lock=False):
    row = db.get(LearningTask, task_id)
    if not row or row.kind != kind:
        raise not_found()
    learner = learner_access(db, row.learner_id, uid, roles, lock=lock, shared="guardian" in roles)
    if lock:
        db.refresh(row)
    return row, learner


def revision_check(row, revision):
    if row.revision != revision:
        raise ProblemError(412, "REVISION_MISMATCH", "최신 정보를 다시 조회하세요.")


def write_event(db, learner_id, kind, data, source=None):
    event = LearnerEvent(learner_id=learner_id, kind=kind, data=data, source=source)
    db.add(event)
    db.flush()
    return event


def events(db, id, kind):
    return db.scalars(
        select(LearnerEvent)
        .where(LearnerEvent.learner_id == id, LearnerEvent.kind == kind)
        .order_by(LearnerEvent.created_at.desc(), LearnerEvent.id)
    )


def event_view(row):
    return {"id": row.id, "createdAt": auth.timestamp(row.created_at), **row.data}


@router.get("/institutions/{org}/learners", operation_id="listInstitutionLearners")
def learners(
    org: ResourceId,
    request: Request,
    db: DB,
    q: str = "",
    status: str | None = None,
    stage: str | None = None,
):
    uid = request.state.auth_user_id
    require_membership(db, org, uid)
    stmt = select(Learner).where(Learner.institution_id == org, Learner.therapist_id == uid)
    if q:
        stmt = stmt.where(Learner.alias.contains(q, autoescape=True))
    if status:
        stmt = stmt.where(Learner.status == status)
    return {
        "items": [
            learner_summary(learner)
            for learner in db.scalars(stmt.order_by(Learner.id))
            if not stage or learner.plan.get("stage") == stage
        ]
    }


@router.get("/learners/{id}", operation_id="getLearner")
def get_learner(id: ResourceId, request: Request, db: DB):
    return learner_summary(learner_access(db, id, request.state.auth_user_id, READ))


class Plan(RequestModel):
    revision: int = Field(ge=1)
    stage: Literal["establishment", "stabilization", "transfer", "maintenance"] | None = None
    unit: Unit | None = None
    established_phones: list[int] | None = Field(default=None, max_length=46)
    next_goal: str | None = Field(default=None, max_length=300)
    share_results: bool | None = None


@router.patch("/learners/{id}/learning-plan", operation_id="updateLearningPlan")
def update_plan(id: ResourceId, body: Plan, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, STAFF, lock=True)
    revision_check(learner, body.revision)
    fields = body.model_dump(
        by_alias=True, exclude_none=True, exclude={"revision", "share_results"}
    )
    if any(p < 1 or p > 46 for p in fields.get("establishedPhones", [])):
        raise ProblemError(422, "INVALID_PHONE", "음소 ID를 확인하세요.")
    learner.plan = {**learner.plan, **fields}
    if body.share_results is not None:
        learner.share_results = body.share_results
    learner.revision += 1
    write_event(db, id, "plan", learner.plan)
    return learner_summary(learner)


@router.get("/learners/{id}/learning-plan/history", operation_id="getLearningPlanHistory")
def plan_history(id: ResourceId, request: Request, db: DB):
    learner_access(db, id, request.state.auth_user_id, READ, shared=True)
    return {"items": [event_view(v) for v in events(db, id, "plan")]}


class AssessmentInput(RequestModel):
    kind: Literal["initial", "final"]


def assign_assessment(db, learner, kind):
    from app.api.v1.practice import catalog

    existing = db.scalar(
        select(LearningTask).where(
            LearningTask.learner_id == learner.id,
            LearningTask.kind == "assessment",
            LearningTask.status == "assigned",
        )
    )
    if existing:
        if existing.config["assessmentKind"] == kind:
            return existing
        raise conflict("ASSESSMENT_ACTIVE", "먼저 진행 중인 평가를 완료하세요.")
    row = LearningTask(
        learner_id=learner.id,
        kind="assessment",
        config={"assessmentKind": kind, "catalogKeys": list(catalog())[:8]},
    )
    db.add(row)
    db.flush()
    return row


@router.post("/learners/{id}/assessments", operation_id="assignAssessment", status_code=201)
def create_assessment(id: ResourceId, body: AssessmentInput, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, STAFF, lock=True)
    if body.kind == "initial":
        learner.plan = {**learner.plan, "initialAssessment": True}
    return view(assign_assessment(db, learner, body.kind))


def sessions_for(db, row):
    return list(
        db.scalars(
            select(PracticeSession)
            .join(TaskSession)
            .where(TaskSession.task_id == row.id, PracticeSession.status == "completed")
            .order_by(PracticeSession.created_at)
        )
    )


@router.get("/learners/{id}/assessments", operation_id="listLearnerAssessments")
def assessments(
    id: ResourceId, request: Request, db: DB, status: str | None = None, kind: str | None = None
):
    learner_access(db, id, request.state.auth_user_id, FAMILY, shared=True)
    stmt = select(LearningTask).where(
        LearningTask.learner_id == id, LearningTask.kind == "assessment"
    )
    return {
        "items": [
            {**view(row), "completedContentIds": [s.content_id for s in sessions_for(db, row)]}
            for row in db.scalars(stmt.order_by(LearningTask.created_at.desc()))
            if (not status or row.status == status)
            and (not kind or row.config["assessmentKind"] == kind)
        ]
    }


@router.post("/assessments/{assessment}/cancel", operation_id="cancelAssessment")
def cancel_assessment(assessment: ResourceId, request: Request, db: DB):
    row, learner = get_task(
        db, assessment, request.state.auth_user_id, STAFF, kind="assessment", lock=True
    )
    if row.status == "completed":
        raise conflict("ASSESSMENT_COMPLETE", "완료된 평가입니다.")
    row.status = "canceled"
    if row.config["assessmentKind"] == "initial":
        learner.plan = {**learner.plan, "initialAssessment": False}
    return view(row)


class AssessmentDone(RequestModel):
    session_ids: list[ResourceId] = Field(min_length=8, max_length=8)


@router.post("/assessments/{assessment}/complete", operation_id="completeAssessment")
def finish_assessment(assessment: ResourceId, body: AssessmentDone, request: Request, db: DB):
    from app.api.v1.practice import catalog_id

    row, learner = get_task(
        db, assessment, request.state.auth_user_id, {"device"}, kind="assessment", lock=True
    )
    submitted = [s for s in sessions_for(db, row) if s.id in body.session_ids]
    if row.status == "canceled" or {s.content_id for s in submitted} != {
        catalog_id("word/" + k) for k in row.config["catalogKeys"]
    }:
        raise conflict("ASSESSMENT_INCOMPLETE", "평가에 연결된 8개 문항을 모두 완료하세요.")
    if row.status != "completed":
        write_event(
            db,
            learner.id,
            "assessment_completed",
            {"kind": row.config["assessmentKind"]},
            source=row.id,
        )
    row.status = "completed"
    learner.plan = {**learner.plan, "initialAssessment": False}
    return view(row)


class AssignmentSettings(RequestModel):
    target_phones: list[int] = Field(max_length=46)
    unit: Unit
    due_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    repetitions_per_day: int = Field(ge=1, le=30)
    instruction: str = Field(max_length=500)
    feedback_order: Literal["lip_then_sound"] = "lip_then_sound"

    @model_validator(mode="after")
    def check_date(self):
        date.fromisoformat(self.due_date)
        return self


class Assignment(AssignmentSettings):
    content_ids: list[ResourceId] = Field(min_length=1, max_length=100)


class PublishedTarget(RequestModel):
    content_id: ResourceId


class MaterialAssignment(AssignmentSettings):
    targets: list[PublishedTarget | CatalogTarget | TextTarget] = Field(
        min_length=1, max_length=100
    )


@router.post("/learners/{id}/assignments", operation_id="createAssignment", status_code=201)
def create_assignment(
    id: ResourceId, body: Assignment | MaterialAssignment, request: Request, db: DB
):
    learner = learner_access(db, id, request.state.auth_user_id, STAFF, lock=True)
    creation = Creation(db, request, body)
    if creation.previous is not None:
        return creation.previous
    if learner.status != "active" or not set(body.target_phones).issubset(
        learner.plan.get("establishedPhones", [])
    ):
        raise conflict("ASSIGNMENT_TARGET_INVALID", "활성 이용자의 확립한 소리를 선택하세요.")
    targets = (
        body.targets
        if isinstance(body, MaterialAssignment)
        else [PublishedTarget(contentId=i) for i in body.content_ids]
    )
    ids = [t.content_id for t in targets if isinstance(t, PublishedTarget)]
    published = set(
        db.scalars(select(Content.id).where(Content.id.in_(ids), Content.status == "published"))
    )
    if set(ids) != published or len({t.model_dump_json() for t in targets}) != len(targets):
        raise ProblemError(422, "CONTENT_INVALID", "게시된 콘텐츠를 중복 없이 선택하세요.")
    config = body.model_dump(by_alias=True, exclude={"targets", "content_ids"})
    ordered, materials = [], []
    for target in targets:
        if isinstance(target, PublishedTarget):
            ordered.append(target.content_id)
            continue
        if isinstance(target, CatalogTarget) and target.catalog_key not in catalog():
            raise ProblemError(422, "CONTENT_INVALID", "연습 목록에서 다시 선택해 주세요.")
        snapshot = practice_snapshot(db, None, target)
        if (
            isinstance(target, TextTarget)
            and body.unit != "sentence"
            and " " not in target.custom_text
        ):
            snapshot.kind = "word"
            snapshot.guide_steps[0].instruction = "입모양을 보며 단어를 천천히 읽어 보세요."
        ordered.append(snapshot.content_id)
        materials.append(snapshot.model_dump(by_alias=True))
    config["contentIds"] = ordered
    if materials:
        config["materials"] = materials
    row = LearningTask(learner_id=id, kind="assignment", config=config)
    db.add(row)
    db.flush()
    return creation.save(
        {**view(row), "assignmentId": row.id, "rewardPolicy": {"stickersPerCompletion": 1}}
    )


@router.get("/learners/{id}/assignments", operation_id="listLearnerAssignments")
def assignments(id: ResourceId, request: Request, db: DB, status: str | None = None):
    learner_access(db, id, request.state.auth_user_id, FAMILY, shared=True)
    stmt = select(LearningTask).where(
        LearningTask.learner_id == id, LearningTask.kind == "assignment"
    )
    if status:
        stmt = stmt.where(LearningTask.status == status)
    return {
        "items": [view(row) for row in db.scalars(stmt.order_by(LearningTask.created_at.desc()))]
    }


class TaskChange(RequestModel):
    revision: int = Field(ge=1)
    instruction: str | None = Field(default=None, max_length=500)
    due_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    status: Literal["assigned", "canceled"] | None = None


@router.patch("/assignments/{assignment}", operation_id="updateAssignment")
def edit_assignment(assignment: ResourceId, body: TaskChange, request: Request, db: DB):
    row, _ = get_task(
        db, assignment, request.state.auth_user_id, STAFF, kind="assignment", lock=True
    )
    revision_check(row, body.revision)
    if body.status:
        row.status = body.status
    if body.due_date:
        try:
            date.fromisoformat(body.due_date)
        except ValueError:
            raise ProblemError(422, "DATE_INVALID", "유효한 날짜를 입력하세요.") from None
    row.config = {
        **row.config,
        **body.model_dump(by_alias=True, exclude_none=True, exclude={"revision", "status"}),
    }
    row.revision += 1
    return view(row)


DAILY_MODES = ("assignment", "retry", "self")


def daily_stickers(db, learner_id, day):
    return list(
        db.scalars(
            select(LearnerEvent)
            .where(
                LearnerEvent.learner_id == learner_id,
                LearnerEvent.kind == "sticker",
                LearnerEvent.data["day"].as_string() == day,
            )
            .order_by(LearnerEvent.created_at, LearnerEvent.id)
        )
    )


def sticker_mode(event):
    # Credits written before activity modes were introduced were all homework.
    return event.data.get("mode", "assignment")


def record_activity(db, learner, mode, session, day, details, *, goal_reached=True):
    # Callers hold the learner row lock, including across devices and replacement sessions.
    existing = next(
        (e for e in daily_stickers(db, learner.id, day) if sticker_mode(e) == mode), None
    )
    if existing and mode != "assignment":
        return existing
    delta = int(goal_reached and existing is None)
    event = write_event(
        db,
        learner.id,
        "sticker" if delta else "assignment_completion",
        {"day": day, "mode": mode, "sessionId": session.id, "delta": delta, **details},
        source=session.id,
    )
    if delta:
        from app.api.v1.rewards import advance_board

        advance_board(db, learner)
    return event


@router.get("/learners/{id}/today", operation_id="getLearnerToday")
def today(id: ResourceId, request: Request, db: DB):
    day = auth.now().astimezone(KOREA).date().isoformat()
    user = request.state.auth_user_id
    learner = learner_access(db, id, user, FAMILY)
    if user == learner.guardian_id and not consent_valid(db, learner):
        raise not_found()
    items = (
        assignments(id, request, db, status="assigned")["items"]
        if (user != learner.guardian_id or learner.share_results)
        else []
    )
    credits = daily_stickers(db, id, day)
    completed = {sticker_mode(e) for e in credits}
    due = [r for r in items if r["dueDate"] >= day]
    ids = {cid for task in due for cid in task["contentIds"]}
    published = (
        {
            c.id: published_snapshot(c).model_dump(by_alias=True)
            for c in db.scalars(
                select(Content).where(Content.id.in_(ids), Content.status == "published")
            )
        }
        if ids
        else {}
    )
    for task in due:
        available = {**published, **{m["contentId"]: m for m in task.get("materials", [])}}
        task["materials"] = [available[cid] for cid in task["contentIds"] if cid in available]
    return {
        "date": day,
        "assignments": due,
        "stickersToday": len(credits),
        "practiceModes": list(DAILY_MODES),
        "activities": [{"mode": mode, "completed": mode in completed} for mode in DAILY_MODES],
        "completedCount": len(completed),
        "totalCount": len(DAILY_MODES),
    }


class Completion(RequestModel):
    session_id: ResourceId
    occurrence_id: str = Field(min_length=1, max_length=80)


@router.post(
    "/assignments/{assignment}/completions", operation_id="completeAssignment", status_code=201
)
def complete(assignment: ResourceId, body: Completion, request: Request, db: DB):
    row, learner = get_task(
        db, assignment, request.state.auth_user_id, {"device"}, kind="assignment", lock=True
    )
    link = db.get(TaskSession, body.session_id)
    s = db.get(PracticeSession, body.session_id)
    if not link or link.task_id != row.id or not s or s.user_id != learner.practice_user_id:
        raise not_found()
    day = auth.utc(s.finished_at or s.created_at).astimezone(KOREA).date().isoformat()
    all_credits = list(
        db.scalars(
            select(LearnerEvent).where(
                LearnerEvent.learner_id == learner.id,
                LearnerEvent.kind.in_(("sticker", "assignment_completion")),
                LearnerEvent.data["assignmentId"].as_string() == row.id,
            )
        )
    )
    for e in all_credits:
        if e.source == s.id:
            return completion_view(e)
        if e.data.get("occurrenceId") == body.occurrence_id:
            raise conflict("OCCURRENCE_USED", "이미 완료한 회차입니다.")
    completed = Counter(
        session.content_id
        for session in sessions_for(db, row)
        if auth.utc(session.finished_at or session.created_at).astimezone(KOREA).date().isoformat()
        == day
    )
    full_sets = min(completed[cid] for cid in row.config["contentIds"])
    paid = sum(e.data["day"] == day for e in all_credits)
    if (
        s.status != "completed"
        or row.status != "assigned"
        or day > row.config["dueDate"]
        or paid >= min(full_sets, row.config["repetitionsPerDay"])
    ):
        raise conflict("ASSIGNMENT_NOT_DUE", "지급 가능한 완료 회차를 확인하세요.")
    event = record_activity(
        db,
        learner,
        "assignment",
        s,
        day,
        {"assignmentId": row.id, "occurrenceId": body.occurrence_id},
        goal_reached=paid + 1 == row.config["repetitionsPerDay"],
    )
    return completion_view(event)


def completion_view(event):
    delta = event.data["delta"]
    return {
        "completionId": event.id,
        "rewardEntryId": event.id if delta else None,
        "stickerDelta": delta,
    }
