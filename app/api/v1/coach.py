"""Private coach HTTP adapter; durable shares use the existing learner-event table."""

from dataclasses import dataclass, replace
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app.api.v1.institutions import DB, MemberRoute
from app.coach import evidence
from app.coach.coach_graph import (
    CARDS,
    Assessment,
    Citation,
    CoachRequest,
    GuardianCoach,
    NotFound,
    Principal,
    Scope,
    Share,
)
from app.coach.projection import assessment_projection
from app.coach.relevance import SUPPORTED_INTENTS, unique_relevant
from app.coach.scopes import evidence_ref, handle
from app.core import auth
from app.core.config import get_settings
from app.core.institution import CONSENT_VERSION, REQUIRED_CONSENTS, conflict, latest_consent
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId, no_query
from app.db.analysis import AnalysisJob
from app.db.attempt import PracticeAttempt
from app.db.auth import User
from app.db.institution import Learner, Membership
from app.db.learning import LearnerEvent
from app.db.practice import PracticeSession

router = APIRouter(route_class=MemberRoute, dependencies=[Depends(no_query)])
KIND = "coach_share"
LIMIT = 30
Opaque = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


class SliceInput(RequestModel):
    result_id: ResourceId
    revision: Opaque
    syllable_ref: Opaque | None


class PublishInput(SliceInput):
    recipient_ref: Opaque
    evidence_refs: list[Opaque] = Field(max_length=5)


class ChatInput(SliceInput):
    question: str = Field(min_length=1, max_length=120)


class CoachSyllable(BaseModel):
    target_char_index: int
    target_syllable: str
    code: Literal["SYLLABLE_DIFFERENCE"]


class CoachCard(BaseModel):
    schema_version: Literal["therapist-card.v1-draft"]
    utterance_id: ResourceId
    code: Assessment
    message: str
    syllables: list[CoachSyllable]


class CoachCardOutput(BaseModel):
    utteranceId: ResourceId
    card: CoachCard


class CoachSliceOutput(CoachCardOutput):
    resultId: ResourceId
    revision: Opaque
    syllableRef: Opaque | None
    charIndex: int | None


class CoachEvidenceOutput(BaseModel):
    ref: Opaque
    source: str
    sentence: str


class CoachRecipient(BaseModel):
    ref: Opaque
    label: str


class CoachGrantRef(BaseModel):
    grantRef: ResourceId
    revision: Opaque


class CoachReview(BaseModel):
    slice: CoachSliceOutput
    recipients: list[CoachRecipient]
    candidates: list[CoachEvidenceOutput]
    publishedGrant: CoachGrantRef | None


class CoachReviews(BaseModel):
    items: list[CoachReview]


class CoachGrant(BaseModel):
    grantRef: ResourceId
    slice: CoachSliceOutput
    evidence: list[CoachEvidenceOutput]


class CoachGrants(BaseModel):
    items: list[CoachGrant]


class CoachCardOnly(BaseModel):
    status: Literal["card_only"]


class CoachApproved(BaseModel):
    status: Literal["approved"]
    resultId: ResourceId
    revision: Opaque
    syllableRef: Opaque
    sentenceRef: Opaque


@dataclass(frozen=True)
class Projection:
    learner: Learner
    result_id: str
    report: dict
    card: dict
    digest: str

    def scopes(self, revision):
        rows = self.card["syllables"]
        if not rows:
            yield Scope(self.result_id, revision, None, self.result_id, None, None, "NO_DIFFERENCE")
            return
        for row, detail in zip(
            rows,
            sorted(self.report["differences"], key=lambda item: item["target_char_index"]),
            strict=True,
        ):
            i = row["target_char_index"]
            ref = handle("syllable", self.learner.id, self.result_id, self.digest, i)
            yield Scope(
                self.result_id,
                revision,
                ref,
                self.result_id,
                i,
                row["target_syllable"],
                detail["problem_code"],
            )

    def slice(self, scope, *, parent=False):
        card = dict(self.card)
        card["syllables"] = [
            r for r in card["syllables"] if r["target_char_index"] == scope.target_char_index
        ]
        if parent:
            card["message"] = CARDS[card["code"]]
        return {
            "resultId": self.result_id,
            "revision": scope.approval_revision,
            "syllableRef": scope.syllable_ref,
            "utteranceId": self.result_id,
            "charIndex": scope.target_char_index,
            "card": card,
        }


def enabled():
    if not get_settings().coach_enabled:
        raise not_found()


def result_query():
    jobs = (
        select(AnalysisJob.attempt_id, AnalysisJob.session_id, func.min(AnalysisJob.id).label("id"))
        .group_by(AnalysisJob.attempt_id, AnalysisJob.session_id)
        .having(func.count() == 1)
        .subquery()
    )
    return (
        select(Learner, PracticeAttempt, PracticeSession, AnalysisJob)
        .join(PracticeSession, PracticeSession.user_id == Learner.practice_user_id)
        .join(PracticeAttempt, PracticeAttempt.session_id == PracticeSession.id)
        .outerjoin(
            jobs,
            (jobs.c.attempt_id == PracticeAttempt.id) & (jobs.c.session_id == PracticeSession.id),
        )
        .outerjoin(AnalysisJob, AnalysisJob.id == jobs.c.id)
        .where(Learner.status == "active")
    )


def project(row):
    learner, attempt, session, job = row
    return Projection(learner, attempt.id, *assessment_projection(attempt, session, job))


def staff_query(uid):
    return (
        result_query()
        .join(
            Membership,
            (Membership.institution_id == Learner.institution_id) & (Membership.user_id == uid),
        )
        .where(Learner.therapist_id == uid)
    )


def live_share(db, learner):
    if not (learner.share_results and learner.guardian_id):
        return None
    guardian = db.get(User, learner.guardian_id)
    if not guardian or not guardian.email_verified:
        return None
    consent = latest_consent(db, learner)
    if (
        consent
        and consent.guardian_id == learner.guardian_id
        and consent.version == CONSENT_VERSION
        and all(consent.choices.get(key) is True for key in REQUIRED_CONSENTS)
    ):
        return consent.id
    return None


def source(result_id, syllable_ref):
    return f"{result_id}:{syllable_ref or '-'}"


def slot(db, projection, syllable_ref):
    return db.scalar(
        select(LearnerEvent).where(
            LearnerEvent.learner_id == projection.learner.id,
            LearnerEvent.kind == KIND,
            LearnerEvent.source == source(projection.result_id, syllable_ref),
        )
    )


def review_revision(projection, syref, record, consent):
    return handle(
        "review",
        projection.learner.id,
        projection.learner.revision,
        projection.digest,
        syref,
        consent,
        record.data["revision"] if record else None,
    )


def recipient(learner, consent):
    return handle("recipient", learner.id, learner.guardian_id, consent)


def evidence_view(scope, row):
    return {
        "ref": evidence_ref(scope, row.citation, row.excerpt, row.source, row.caregiver_intent),
        "source": row.source,
        "sentence": row.excerpt,
    }


@router.get(
    "/practice-sessions/{sessionId}/attempts/{attemptId}/coach-card",
    operation_id="getCoachCard",
    response_model=CoachCardOutput,
)
def coach_card(sessionId: ResourceId, attemptId: ResourceId, request: Request, db: DB):
    enabled()
    uid = request.state.auth_user_id
    device_learner_id = getattr(request.state, "device_learner_id", None)
    # The authenticated, consent-gated device binding supplies the learner identity.
    query = (
        result_query().where(Learner.id == device_learner_id, PracticeSession.user_id == uid)
        if device_learner_id is not None
        else staff_query(uid)
    )
    row = db.execute(
        query.where(PracticeAttempt.id == attemptId, PracticeSession.id == sessionId)
    ).one_or_none()
    if row is None:
        raise not_found()
    item = project(row)
    return {"utteranceId": item.result_id, "card": item.card}


@router.get("/coach/reviews", operation_id="listCoachReviews", response_model=CoachReviews)
def reviews(request: Request, db: DB):
    enabled()
    query = (
        staff_query(request.state.auth_user_id)
        .order_by(
            PracticeAttempt.recorded_at.desc(),
            PracticeAttempt.id,
        )
        .limit(LIMIT)
    )
    items = []
    for row in db.execute(query):
        item = project(row)
        consent = live_share(db, item.learner)
        for scope in item.scopes(""):
            record = slot(db, item, scope.syllable_ref)
            revision = review_revision(item, scope.syllable_ref, record, consent)
            data = item.slice(scope)
            data["revision"] = revision
            grant = None
            if record and record.data.get("active") and grant_state(db, record, item):
                grant = {"grantRef": record.id, "revision": record.data["revision"]}
            items.append(
                {
                    "slice": data,
                    "recipients": [
                        {"ref": recipient(item.learner, consent), "label": "연결된 보호자"}
                    ]
                    if consent
                    else [],
                    "candidates": [
                        evidence_view(scope, e) for e in evidence.evidence_for(scope, item.report)
                    ]
                    if consent
                    else [],
                    "publishedGrant": grant,
                }
            )
    return {"items": items}


@router.post("/coach/shares", status_code=204, operation_id="publishCoachShare")
def publish(body: PublishInput, request: Request, db: DB):
    enabled()
    uid = request.state.auth_user_id
    # Serialize publication with consent/reassignment/archival and competing publishes.
    row = db.execute(
        staff_query(uid)
        .where(PracticeAttempt.id == body.result_id)
        .with_for_update(of=(Learner, Membership, PracticeAttempt))
    ).one_or_none()
    if row is None:
        raise not_found()
    item = project(row)
    consent = live_share(db, item.learner)
    scope = next(
        (s for s in item.scopes(body.revision) if s.syllable_ref == body.syllable_ref), None
    )
    if not consent or body.recipient_ref != recipient(item.learner, consent) or scope is None:
        raise not_found()
    record = slot(db, item, scope.syllable_ref)
    if review_revision(item, scope.syllable_ref, record, consent) != body.revision:
        raise conflict("COACH_REVIEW_STALE", "검토 화면을 다시 불러오세요.")
    candidates = (
        {
            evidence_view(scope, e)["ref"]: e.citation
            for e in evidence.evidence_for(scope, item.report)
        }
        if body.evidence_refs
        else {}
    )
    if len(set(body.evidence_refs)) != len(body.evidence_refs) or any(
        ref not in candidates for ref in body.evidence_refs
    ):
        raise not_found()
    if record is None:
        record = LearnerEvent(
            learner_id=item.learner.id, kind=KIND, source=source(item.result_id, scope.syllable_ref)
        )
        db.add(record)
    record.data = {
        "active": True,
        "revision": uuid4().hex,
        "digest": item.digest,
        "result_id": item.result_id,
        "syllable_ref": scope.syllable_ref,
        "guardian": item.learner.guardian_id,
        "therapist": uid,
        "learner_revision": item.learner.revision,
        "consent": consent,
        "citations": [
            [ref, c.evidence_id, c.version, c.sentence_id]
            for ref in body.evidence_refs
            for c in (candidates[ref],)
        ],
    }
    record.created_at = auth.now()
    return Response(status_code=204)


def grant_state(db, record, item):
    data, learner = record.data, item.learner
    if (
        not data.get("active")
        or data["digest"] != item.digest
        or data["guardian"] != learner.guardian_id
        or data["therapist"] != learner.therapist_id
        or data["learner_revision"] != learner.revision
        or not db.get(Membership, (learner.institution_id, data["therapist"]))
        or live_share(db, learner) != data["consent"]
    ):
        return None
    return next(
        (
            s
            for s in item.scopes(data["revision"])
            if s.syllable_ref == data["syllable_ref"]
            and record.source == source(item.result_id, s.syllable_ref)
        ),
        None,
    )


def parent_grant(db, uid, record):
    if not record or record.kind != KIND or not record.data.get("active"):
        return None
    row = db.execute(
        result_query().where(
            Learner.id == record.learner_id,
            Learner.guardian_id == uid,
            PracticeAttempt.id == record.data["result_id"],
        )
    ).one_or_none()
    if row is None:
        return None
    item = project(row)
    scope = grant_state(db, record, item)
    return (item, scope) if scope is not None else None


@router.get("/coach/grants", operation_id="listCoachGrants", response_model=CoachGrants)
def grants(request: Request, db: DB):
    enabled()
    uid = request.state.auth_user_id
    rows = db.scalars(
        select(LearnerEvent)
        .join(Learner)
        .where(
            Learner.guardian_id == uid,
            Learner.status == "active",
            Learner.share_results.is_(True),
            LearnerEvent.kind == KIND,
            LearnerEvent.data["active"].as_boolean().is_(True),
        )
        .order_by(LearnerEvent.created_at.desc(), LearnerEvent.id)
        .limit(LIMIT)
    )
    items = []
    model_enabled = evidence.selector() is not None
    for record in rows:
        resolved = parent_grant(db, uid, record)
        if resolved is not None:
            item, scope = resolved
            refs = {c[0] for c in record.data["citations"]}
            approved = (
                evidence.evidence_for(scope, item.report, refs) if refs and model_enabled else ()
            )
            # Only possible winners for supported intents may enter the caregiver sidecar.
            relevant = tuple(unique_relevant(intent, approved) for intent in SUPPORTED_INTENTS)
            items.append(
                {
                    "grantRef": record.id,
                    "slice": item.slice(scope, parent=True),
                    "evidence": [evidence_view(scope, e) for e in approved if e in relevant],
                }
            )
    return {"items": items}


def coach_response(grant_ref, body, request, mode):
    enabled()
    uid, raw = request.state.auth_user_id, request.state.auth_raw

    def load(db):
        session = auth.session_record(db, raw)
        if not session or session.user_id != uid:
            return None
        record = db.get(LearnerEvent, grant_ref)
        resolved = parent_grant(db, uid, record)
        if resolved is None:
            return None
        item, scope = resolved
        if (scope.result_id, scope.approval_revision, scope.syllable_ref) != (
            body.result_id,
            body.revision,
            body.syllable_ref,
        ):
            return None
        return item, scope, record.data["citations"]

    def resolve(principal, result, syref):
        with auth.transaction() as db:
            loaded = load(db)
            if loaded is None:
                return None
            item, scope, citations = loaded
            return Share(
                uid,
                scope,
                item.card["code"],
                True,
                True,
                True,
                frozenset(Citation(*c[1:]) for c in citations),
            )

    def lookup(share):
        with auth.transaction() as db:
            loaded = load(db)
            if loaded is None:
                return ()
            item, scope, citations = loaded
        if scope != share.scope:
            return ()
        return tuple(
            replace(e, ref=evidence_view(scope, e)["ref"])
            for e in evidence.evidence_for(scope, item.report, {c[0] for c in citations})
        )

    graph = GuardianCoach(resolve, lookup, evidence.selector())
    try:
        result = graph.run(
            Principal(uid, "guardian"),
            CoachRequest(
                body.result_id,
                body.syllable_ref,
                mode,
                getattr(body, "question", None),
            ),
        )
    except NotFound:
        raise not_found() from None
    if not result.sentence_ref:
        return {"status": "card_only"}
    return {
        "status": "approved",
        "resultId": body.result_id,
        "revision": body.revision,
        "syllableRef": body.syllable_ref,
        "sentenceRef": result.sentence_ref,
    }


@router.post(
    "/coach/grants/{grantRef}/detail",
    operation_id="getCoachDetail",
    response_model=CoachCardOnly | CoachApproved,
)
def detail(grantRef: ResourceId, body: SliceInput, request: Request):
    return coach_response(grantRef, body, request, "detail")


@router.post(
    "/coach/grants/{grantRef}/chat",
    operation_id="chatCoachGrant",
    response_model=CoachCardOnly | CoachApproved,
)
def chat(grantRef: ResourceId, body: ChatInput, request: Request):
    return coach_response(grantRef, body, request, "chat")


@router.post("/coach/grants/{grantRef}/revoke", status_code=204, operation_id="revokeCoachGrant")
def revoke(grantRef: ResourceId, body: SliceInput, request: Request, db: DB):
    enabled()
    uid = request.state.auth_user_id
    row = db.execute(
        staff_query(uid)
        .where(PracticeAttempt.id == body.result_id)
        .with_for_update(of=(Learner, Membership, PracticeAttempt))
    ).one_or_none()
    if row is None:
        raise not_found()
    item = project(row)
    record = db.get(LearnerEvent, grantRef)
    if (
        not record
        or record.kind != KIND
        or record.learner_id != item.learner.id
        or record.source != source(body.result_id, body.syllable_ref)
        or not record.data.get("active")
        or record.data["revision"] != body.revision
    ):
        raise not_found()
    record.data = {"active": False, "revision": uuid4().hex}
    return Response(status_code=204)
