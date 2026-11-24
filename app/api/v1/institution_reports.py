import csv
import io
from collections import Counter
from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, Response
from pydantic import Field
from sqlalchemy import func, select

from app.api.v1.devices import revoke_device
from app.api.v1.institutions import DB, MemberRoute
from app.api.v1.learning import KOREA, READ, revision_check, write_event
from app.core import auth
from app.core.errors import ProblemError
from app.core.institution import conflict, learner_access, learner_summary, require_membership
from app.core.institution_receipts import Creation
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId
from app.db.analysis import AnalysisJob
from app.db.attempt import PracticeAttempt
from app.db.family import ReportExport, Subscription
from app.db.institution import Learner
from app.db.learning import LearnerEvent, LearningTask
from app.db.practice import PracticeSession

router = APIRouter(route_class=MemberRoute)


def period(first, last):
    if first > last or (last - first).days > 365:
        raise ProblemError(422, "PERIOD_INVALID", "조회 기간은 1~366일입니다.")
    return (
        datetime.combine(first, time.min, KOREA),
        datetime.combine(last + timedelta(days=1), time.min, KOREA),
    )


def month_range(month):
    try:
        first = date.fromisoformat(month + "-01")
        end = (first.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    except (ValueError, OverflowError):
        raise ProblemError(422, "MONTH_INVALID", "연월을 확인하세요.") from None
    return first, end


def aggregate(db, learners, first, last):
    lo, hi = period(first, last)
    records = list(learners)
    ids = [learner.id for learner in records]
    owners = {
        learner.practice_user_id: learner.id for learner in records if learner.practice_user_id
    }
    rows = db.execute(
        select(PracticeSession.user_id, PracticeAttempt.recorded_at, AnalysisJob.result)
        .join(PracticeAttempt, PracticeAttempt.session_id == PracticeSession.id)
        .outerjoin(AnalysisJob, AnalysisJob.attempt_id == PracticeAttempt.id)
        .where(
            PracticeSession.user_id.in_(owners),
            PracticeAttempt.recorded_at >= lo,
            PracticeAttempt.recorded_at < hi,
        )
    )
    days = Counter()
    active = set()
    counts = {key: Counter() for key in ("lip", "sound", "combined")}
    for uid, stamp, result in rows:
        assessment = (result or {}).get("assessment") or {}
        for key in ("lip", "sound"):
            channel = assessment.get(key + "Decision") or {}
            for phone in channel.get("phones", []):
                if phone.get("targetPhoneId") and phone["decision"] != "difficult_to_assess":
                    counts[key][phone["decision"]] += 1
        if assessment.get("decisionReason") != "input_quality":
            for segment in assessment.get("segments", []):
                if segment.get("targetPhoneId") and (segment.get("confidence") or 0) >= 0.5:
                    counts["combined"][segment["operation"]] += 1
        days[str(auth.utc(stamp).astimezone(KOREA).date())] += 1
        active.add(owners[uid])
    completed = db.scalar(
        select(func.count())
        .select_from(LearnerEvent)
        .where(
            LearnerEvent.learner_id.in_(ids),
            LearnerEvent.kind.in_(("sticker", "assignment_completion")),
            LearnerEvent.data["assignmentId"].as_string().is_not(None),
            LearnerEvent.created_at >= lo,
            LearnerEvent.created_at < hi,
        )
    )
    tasks = list(
        db.scalars(
            select(LearningTask).where(
                LearningTask.learner_id.in_(ids),
                LearningTask.kind == "assignment",
                LearningTask.created_at < hi,
                LearningTask.status != "canceled",
            )
        )
    )
    due = 0
    for t in tasks:
        start = max(first, auth.utc(t.created_at).astimezone(KOREA).date())
        finish = min(last, date.fromisoformat(t.config["dueDate"]))
        due += max(0, (finish - start).days + 1) * t.config["repetitionsPerDay"]
    assessments = list(
        db.scalars(
            select(LearnerEvent).where(
                LearnerEvent.learner_id.in_(ids),
                LearnerEvent.kind == "assessment_completed",
                LearnerEvent.created_at >= lo,
                LearnerEvent.created_at < hi,
            )
        )
    )
    return {
        "from": str(first),
        "to": str(last),
        "timezone": "Asia/Seoul",
        "learners": len(ids),
        "participating": len(active),
        "notPracticed": len(ids) - len(active),
        "attempts": sum(days.values()),
        "daily": [{"date": d, "attempts": days[d]} for d in sorted(days)],
        "assignedOccurrences": due,
        "completedOccurrences": completed,
        "completionRate": completed / due if due else None,
        "initialAssessments": len(
            {e.learner_id for e in assessments if e.data.get("kind") == "initial"}
        ),
        "finalAssessments": len(
            {e.learner_id for e in assessments if e.data.get("kind") == "final"}
        ),
        **{
            key + "Accuracy": counter["match"] / counter.total() if counter else None
            for key, counter in counts.items()
        },
        "scoredPhones": {key: counter.total() for key, counter in counts.items()},
    }


def institution_learners(db, org):
    return list(
        db.scalars(
            select(Learner)
            .where(Learner.institution_id == org, Learner.status == "active")
            .order_by(Learner.id)
        )
    )


@router.get("/institutions/{org}/dashboard", operation_id="getInstitutionDashboard")
def dashboard(org: ResourceId, request: Request, db: DB, weekOf: date | None = None):
    member = require_membership(db, org, request.state.auth_user_id)
    d = weekOf or auth.now().astimezone(KOREA).date()
    first = d - timedelta(days=d.weekday())
    learners = institution_learners(db, org)
    if not member.manager:
        learners = [learner for learner in learners if learner.therapist_id == member.user_id]
    return aggregate(db, learners, first, first + timedelta(days=6))


@router.get("/institutions/{org}/statistics", operation_id="getInstitutionStatistics")
def stats(
    org: ResourceId, request: Request, db: DB, first: Annotated[date, Query(alias="from")], to: date
):
    require_membership(db, org, request.state.auth_user_id, manage=True)
    return aggregate(db, institution_learners(db, org), first, to)


@router.get("/learners/{id}/statistics", operation_id="getLearnerStatistics")
def learner_stats(
    id: ResourceId, request: Request, db: DB, first: Annotated[date, Query(alias="from")], to: date
):
    learner = learner_access(db, id, request.state.auth_user_id, READ, shared=True)
    return {**aggregate(db, [learner], first, to), "learningPlan": learner.plan}


@router.get("/institutions/{org}/reports/monthly", operation_id="monthlyInstitutionReport")
def monthly(org: ResourceId, month: str, request: Request, db: DB):
    require_membership(db, org, request.state.auth_user_id, manage=True)
    first, last = month_range(month)
    learners = institution_learners(db, org)
    return {
        "summary": aggregate(db, learners, first, last),
        "nextGoals": [
            {"learnerId": learner.id, "alias": learner.alias, "nextGoal": learner.plan["nextGoal"]}
            for learner in learners
            if learner.plan.get("nextGoal")
        ],
        "notice": "연습 기록 요약이며 진단 결과가 아닙니다.",
    }


class Export(RequestModel):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    format: Literal["csv"]
    anonymize: bool = True
    included_goals: list[ResourceId] = Field(default_factory=list, max_length=1000)


@router.post(
    "/institutions/{org}/report-exports", operation_id="createReportExport", status_code=202
)
def create_export(org: ResourceId, body: Export, request: Request, db: DB):
    require_membership(db, org, request.state.auth_user_id, manage=True)
    creation = Creation(db, request, body)
    if creation.previous is not None:
        return creation.previous
    month_range(body.month)
    row = ReportExport(
        institution_id=org,
        requester_id=request.state.auth_user_id,
        expires_at=auth.now() + timedelta(minutes=15),
        options=body.model_dump(by_alias=True),
    )
    db.add(row)
    db.flush()
    return creation.save({"exportId": row.id, "status": "ready"})


def export_for(db, id, uid):
    row = db.get(ReportExport, id)
    if not row or row.requester_id != uid:
        raise not_found()
    require_membership(db, row.institution_id, uid, manage=True)
    if auth.utc(row.expires_at) <= auth.now():
        raise ProblemError(410, "EXPORT_EXPIRED", "보고서를 다시 생성하세요.")
    return row


@router.get("/report-exports/{export}", operation_id="getReportExport")
def export_status(export: ResourceId, request: Request, db: DB):
    row = export_for(db, export, request.state.auth_user_id)
    return {
        "exportId": row.id,
        "status": "ready",
        "expiresAt": auth.timestamp(row.expires_at),
        "downloadAvailable": True,
    }


def csv_cell(value):
    return (
        "'" + value
        if value.lstrip().startswith(("=", "@", "-", "+")) or value.startswith(("\t", "\r", "\n"))
        else value
    )


@router.get("/report-exports/{export}/file", operation_id="downloadReportExport")
def download(export: ResourceId, request: Request, db: DB):
    row = export_for(db, export, request.state.auth_user_id)
    first, last = month_range(row.options["month"])
    hidden = row.options["anonymize"]
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["월", "이용자", "시도 수", "완료 회차", "시작 평가", "마침 평가", "다음 목표"])
    for n, learner in enumerate(institution_learners(db, row.institution_id), 1):
        data = aggregate(db, [learner], first, last)
        goal = (
            learner.plan.get("nextGoal", "")
            if not hidden and learner.id in row.options["includedGoals"]
            else ""
        )
        writer.writerow(
            [
                row.options["month"],
                f"이용자 {n}" if hidden else csv_cell(learner.alias),
                data["attempts"],
                data["completedOccurrences"],
                data["initialAssessments"],
                data["finalAssessments"],
                csv_cell(goal),
            ]
        )
    writer.writerow(["참고용 연습 기록이며 진단 결과가 아닙니다."])
    return Response(
        output.getvalue().encode("utf-8-sig"),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="monthly-report.csv"'},
    )


@router.get("/institutions/{org}/subscription", operation_id="getInstitutionSubscription")
def subscription(org: ResourceId, request: Request, db: DB):
    require_membership(db, org, request.state.auth_user_id, manage=True)
    row = db.get(Subscription, org)
    return {
        "plan": "pilot",
        "seatsUsed": len(institution_learners(db, org)),
        "seatsIncluded": None,
        "estimate": None,
        "currency": "KRW",
        "requestedPlan": row.requested_plan if row else None,
        "revision": row.revision if row else 1,
    }


class PlanRequest(RequestModel):
    requested_plan: str = Field(min_length=1, max_length=40)
    revision: int = Field(ge=1)


@router.patch("/institutions/{org}/subscription", operation_id="requestSubscriptionChange")
def update_subscription(org: ResourceId, body: PlanRequest, request: Request, db: DB):
    from app.db.institution import Institution

    require_membership(db, org, request.state.auth_user_id, manage=True)
    db.scalar(select(Institution).where(Institution.id == org).with_for_update())
    row = db.get(Subscription, org)
    if not row:
        row = Subscription(institution_id=org, revision=1)
        db.add(row)
    revision_check(row, body.revision)
    row.requested_plan = body.requested_plan
    row.revision += 1
    return {
        "status": "requested",
        "requestedPlan": row.requested_plan,
        "revision": row.revision,
        "effectiveAt": None,
    }


class Lifecycle(RequestModel):
    status: Literal["active", "archived"]
    revision: int = Field(ge=1)


@router.patch("/learners/{id}/lifecycle", operation_id="setLearnerLifecycle")
def lifecycle(id: ResourceId, body: Lifecycle, request: Request, db: DB):
    learner = db.scalar(select(Learner).where(Learner.id == id).with_for_update())
    if not learner:
        raise not_found()
    require_membership(db, learner.institution_id, request.state.auth_user_id, manage=True)
    revision_check(learner, body.revision)
    if learner.status == "deletion_requested":
        raise conflict("DELETION_PENDING", "삭제 요청을 처리 중입니다.")
    learner.status = body.status
    learner.revision += 1
    if body.status == "archived":
        revoke_device(db, id)
    return learner_summary(learner)


class DeleteRequest(RequestModel):
    scope: Literal["practice_records", "family_link", "all"]
    confirmation: Literal[True]


def deletion(db, learner, scope):
    old = db.scalar(
        select(LearnerEvent).where(
            LearnerEvent.learner_id == learner.id,
            LearnerEvent.kind == "deletion_request",
            LearnerEvent.source == scope,
        )
    )
    if not old:
        old = write_event(db, learner.id, "deletion_request", {"scope": scope}, source=scope)
    learner.status = "deletion_requested"
    learner.share_results = False
    revoke_device(db, learner.id)
    return {"deletionRequestId": old.id, "status": "pending_review"}


@router.post(
    "/learners/{id}/deletion-requests", operation_id="requestFamilyDeletion", status_code=202
)
def family_delete(id: ResourceId, body: DeleteRequest, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, {"guardian"}, lock=True)
    return deletion(db, learner, body.scope)


@router.delete(
    "/institutions/{org}/learners/{id}", operation_id="requestInstitutionDeletion", status_code=202
)
def institution_delete(
    org: ResourceId, id: ResourceId, body: DeleteRequest, request: Request, db: DB
):
    require_membership(db, org, request.state.auth_user_id, manage=True)
    learner = db.scalar(
        select(Learner).where(Learner.id == id, Learner.institution_id == org).with_for_update()
    )
    if not learner:
        raise not_found()
    return deletion(db, learner, body.scope)
