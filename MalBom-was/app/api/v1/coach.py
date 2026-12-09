"""Private coach HTTP adapter; durable shares use the existing learner-event table."""

from dataclasses import dataclass, replace
from datetime import datetime
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from app.api.v1.institutions import DB, MemberRoute
from app.coach import (
    caregiver_practical,
    evidence,
    ordinary_pronunciation,
    phone_review,
    review_audio,
)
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
from app.coach.practice_cue import practice_cue
from app.coach.projection import assessment_projection
from app.coach.relevance import SUPPORTED_INTENTS, unique_relevant
from app.coach.scopes import evidence_ref, handle
from app.core import auth
from app.core.config import get_settings
from app.core.institution import CONSENT_VERSION, REQUIRED_CONSENTS, conflict, latest_consent
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId, no_query
from app.db.analysis import AnalysisJob
from app.db.attempt import PracticeAttempt, ReviewAudio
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


PhoneDecision = Literal["allowed", "suspected", "different", "hold"]


class PhoneSelection(RequestModel):
    ref: Opaque
    decision: PhoneDecision


class ReviewedPhone(BaseModel):
    ref: Opaque
    label: str
    decision: PhoneDecision


class ReviewInterval(BaseModel):
    startMs: int
    endMs: int
    kind: Literal["observed", "context", "utterance"]


class PhoneCandidate(ReviewedPhone):
    reason: str
    source: str | None
    excerpt: str | None
    interval: ReviewInterval | None = None
    audioUrl: str | None = None
    therapistDecision: PhoneDecision | None = None


class PublishInput(SliceInput):
    recipient_ref: Opaque
    evidence_refs: list[Opaque] = Field(max_length=5)
    phone_selections: list[PhoneSelection] = Field(default_factory=list, max_length=3072)
    practical_target: str | None = Field(default=None, min_length=1, max_length=12)


class ChatInput(SliceInput):
    question: str = Field(min_length=1, max_length=120)
    phone_ref: Opaque | None = None
    prior_pronunciation_ref: str | None = Field(
        default=None, pattern=ordinary_pronunciation.REF_PATTERN
    )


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


class CoachCardBase(BaseModel):
    utteranceId: ResourceId
    card: CoachCard


class PracticeCue(BaseModel):
    schemaVersion: Literal["practice-cue.v1"]
    utteranceId: ResourceId
    catalogVersion: Literal["pilot-1.0.0"]
    exampleId: Literal["P18-003"]
    targetCharIndex: Literal[0]
    targetSyllable: Literal["꽃"]


class CoachCardOutput(CoachCardBase):
    practiceCue: PracticeCue | None = None


class CoachSliceOutput(CoachCardBase):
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
    phoneCandidates: list[PhoneCandidate] = Field(default_factory=list)
    publishedGrant: CoachGrantRef | None
    sessionId: ResourceId
    recordedAt: datetime
    practicalTarget: str | None


class CoachReviews(BaseModel):
    items: list[CoachReview]


class CoachGrant(BaseModel):
    grantRef: ResourceId
    slice: CoachSliceOutput
    evidence: list[CoachEvidenceOutput]
    reviewedPhones: list[ReviewedPhone] = Field(default_factory=list)


class CoachGrants(BaseModel):
    items: list[CoachGrant]


class CoachCardOnly(BaseModel):
    status: Literal["card_only"]


class PhoneAnswer(BaseModel):
    status: Literal["reviewed_phone"]
    resultId: ResourceId
    revision: Opaque
    phoneRef: Opaque
    message: str
    source: str | None


class CoachApproved(BaseModel):
    status: Literal["approved"]
    resultId: ResourceId
    revision: Opaque
    syllableRef: Opaque
    sentenceRef: Opaque


class PracticalCitation(BaseModel):
    sourceId: str
    label: str
    url: str
    version: str


class CoachPracticalModel(BaseModel):
    status: Literal["practical_model"]
    message: str
    target: str
    pronunciations: list[str]
    reportedVariantAccepted: str | None
    citation: PracticalCitation
    priorPronunciationRef: str | None = None


class CoachPracticalClarify(BaseModel):
    status: Literal["practical_clarify"]
    message: str


def practical_binding(target, revision):
    return handle("caregiver-practical-target", revision, caregiver_practical.VERSION, target)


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


def eligible_practical_target(item):
    target = item.report.get("target_text")
    if (
        get_settings().coach_practical_enabled
        and item.card["code"] == "SYLLABLE_DIFFERENCE"
        and caregiver_practical.supported_target(target)
    ):
        return target
    return None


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
    response_model_exclude_none=True,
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
    output = {"utteranceId": item.result_id, "card": item.card}
    if get_settings().coach_practice_cue_enabled:
        _, attempt, session, job = row
        cue = practice_cue(attempt, session, job, item.report, item.card)
        if cue is not None:
            output["practiceCue"] = cue
    return output


@router.get(
    "/coach/reviews",
    operation_id="listCoachReviews",
    response_model=CoachReviews,
    response_model_exclude_unset=True,
)
def reviews(request: Request, db: DB):
    settings = get_settings()
    if not (settings.therapist_review_enabled or settings.coach_enabled):
        raise not_found()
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
        consent = live_share(db, item.learner) if settings.coach_enabled else None
        for scope in item.scopes(""):
            record = slot(db, item, scope.syllable_ref)
            revision = review_revision(item, scope.syllable_ref, record, consent)
            data = item.slice(scope)
            data["revision"] = revision
            grant = None
            if consent and record and record.data.get("active") and grant_state(db, record, item):
                grant = {"grantRef": record.id, "revision": record.data["revision"]}
            phones = phone_review.candidates(db, row, item, scope)
            if phones and settings.therapist_review_enabled:
                recording = db.get(ReviewAudio, item.result_id)
                playable = recording and review_audio.permission(db, item.learner)
                decisions = dict(
                    db.execute(
                        select(LearnerEvent.source, LearnerEvent.data).where(
                            LearnerEvent.learner_id == item.learner.id,
                            LearnerEvent.kind == "phone_decision",
                            LearnerEvent.source.in_([p["ref"] for p in phones]),
                        )
                    ).all()
                )
                for phone in phones:
                    ref = phone["ref"]
                    if ref in decisions:
                        phone["therapistDecision"] = decisions[ref]["decision"]
                    if playable and phone.get("interval"):
                        phone["audioUrl"] = (
                            f"/api/v1/coach/reviews/{item.result_id}/phones/{ref}/audio"
                        )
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
                    **({"phoneCandidates": phones} if phones else {}),
                    "sessionId": row[2].id,
                    "recordedAt": auth.utc(row[1].recorded_at),
                    "practicalTarget": eligible_practical_target(item) if consent else None,
                }
            )
    return {"items": items}


def staff_phone(db, uid, attempt_id, ref, *, lock=False):
    query = staff_query(uid).where(PracticeAttempt.id == attempt_id)
    if lock:
        query = query.with_for_update(of=Learner)
    row = db.execute(query).one_or_none()
    if row:
        item = project(row)
        for scope in item.scopes(""):
            for phone in phone_review.candidates(db, row, item, scope):
                if phone["ref"] == ref:
                    return item, phone
    raise not_found()


@router.get("/coach/reviews/{attemptId}/phones/{ref}/audio", operation_id="getTherapistPhoneAudio")
def play_phone(attemptId: ResourceId, ref: Opaque, request: Request, db: DB):
    if not get_settings().therapist_review_enabled:
        raise not_found()
    item, phone = staff_phone(db, request.state.auth_user_id, attemptId, ref)
    if not phone.get("interval") or not review_audio.permission(db, item.learner):
        raise not_found()
    recording = db.get(ReviewAudio, attemptId)
    if not recording or recording.learner_id != item.learner.id:
        raise not_found()
    clip = review_audio.wav_clip(recording.pcm, phone["interval"])
    if not clip:
        raise not_found()
    return Response(clip, media_type="audio/wav", headers={"X-Content-Type-Options": "nosniff"})


class TherapistDecision(RequestModel):
    decision: PhoneDecision


def require_review_audio(db, item, candidate, decision):
    if decision == "different" and not (
        get_settings().therapist_review_enabled
        and candidate.get("interval")
        and review_audio.permission(db, item.learner)
        and db.get(ReviewAudio, item.result_id)
    ):
        raise conflict("REVIEW_AUDIO_UNAVAILABLE", "발음 차이를 확인할 원음이 없습니다.")


@router.put(
    "/coach/reviews/{attemptId}/phones/{ref}/decision",
    operation_id="setTherapistPhoneDecision",
    status_code=204,
)
def set_phone_decision(
    attemptId: ResourceId, ref: Opaque, body: TherapistDecision, request: Request, db: DB
):
    if not get_settings().therapist_review_enabled:
        raise not_found()
    uid = request.state.auth_user_id
    item, phone = staff_phone(db, uid, attemptId, ref, lock=True)
    require_review_audio(db, item, phone, body.decision)
    record = db.scalar(
        select(LearnerEvent).where(
            LearnerEvent.learner_id == item.learner.id,
            LearnerEvent.kind == "phone_decision",
            LearnerEvent.source == ref,
        )
    )
    data = {"decision": body.decision, "reviewer": uid}
    if record:
        record.data = data
    else:
        db.add(
            LearnerEvent(learner_id=item.learner.id, kind="phone_decision", source=ref, data=data)
        )
    return Response(status_code=204)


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
    target = eligible_practical_target(item)
    if body.practical_target is not None and body.practical_target != target:
        raise not_found()
    record = slot(db, item, scope.syllable_ref)
    if review_revision(item, scope.syllable_ref, record, consent) != body.revision:
        raise conflict("COACH_REVIEW_STALE", "검토 화면을 다시 불러오세요.")
    reviewed = []
    if body.phone_selections:
        available = {p["ref"]: p for p in phone_review.candidates(db, row, item, scope)}
        for selection in body.phone_selections:
            p = available.pop(selection.ref, None)
            if p is None:
                raise not_found()
            require_review_audio(db, item, p, selection.decision)
            same = selection.decision == p["decision"]
            reviewed.append(
                {
                    "ref": p["ref"],
                    "label": p["label"],
                    "decision": selection.decision,
                    "excerpt": (
                        p["excerpt"] or (p["reason"] if p["decision"] == "allowed" else None)
                    )
                    if same
                    else None,
                    "source": p["source"] if same else None,
                    "chunk": p["chunk"] if same else None,
                    "observation": p["reason"] if same else None,
                }
            )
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
    revision = uuid4().hex
    record.data = {
        "active": True,
        "revision": revision,
        "digest": item.digest,
        "result_id": item.result_id,
        "syllable_ref": scope.syllable_ref,
        "guardian": item.learner.guardian_id,
        "therapist": uid,
        **({"reviewedPhones": reviewed} if reviewed else {}),
        "learner_revision": item.learner.revision,
        "consent": consent,
        **(
            {"practical": practical_binding(target, revision)}
            if body.practical_target is not None
            else {}
        ),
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


@router.get(
    "/coach/grants",
    operation_id="listCoachGrants",
    response_model=CoachGrants,
    response_model_exclude_unset=True,
)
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
                    **(
                        {"reviewedPhones": record.data["reviewedPhones"]}
                        if record.data.get("reviewedPhones")
                        else {}
                    ),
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
        return item, scope, record.data["citations"], record.data.get("practical")

    def resolve(principal, result, syref):
        with auth.transaction() as db:
            loaded = load(db)
            if loaded is None:
                return None
            item, scope, citations, _ = loaded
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
            item, scope, citations, _ = loaded
        if scope != share.scope:
            return ()
        return tuple(
            replace(e, ref=evidence_view(scope, e)["ref"])
            for e in evidence.evidence_for(scope, item.report, {c[0] for c in citations})
        )

    if mode == "chat" and body.phone_ref is not None:
        with auth.transaction() as db:
            if load(db) is None:
                raise not_found()
            record = db.get(LearnerEvent, grant_ref)
            phone = next(
                (p for p in record.data.get("reviewedPhones", []) if p["ref"] == body.phone_ref),
                None,
            )
            if phone is None:
                raise not_found()
            answer = phone_review.answer(body.question, phone)
            if answer is None:
                return {"status": "card_only"}
            return {
                "status": "reviewed_phone",
                "resultId": body.result_id,
                "revision": body.revision,
                "phoneRef": phone["ref"],
                "source": answer[1],
                "message": answer[0],
            }

    if mode == "chat" and get_settings().coach_practical_enabled:
        practical_turn = caregiver_practical.parse(body.question)
        ordinary = ordinary_pronunciation.parse(body.question) if practical_turn is None else None
        if practical_turn is not None or ordinary is not None:
            with auth.transaction() as db:
                loaded = load(db)
                if loaded is None:
                    raise not_found()
                item, scope, _, binding = loaded
                if item.card["code"] != "SYLLABLE_DIFFERENCE":
                    return {"status": "card_only"}
                target = item.report.get("target_text")
                authorized = caregiver_practical.supported_target(
                    target
                ) and binding == practical_binding(target, scope.approval_revision)
                digest = item.digest
            context = (
                uid,
                auth.token_hash(raw),
                grant_ref,
                scope.result_id,
                scope.approval_revision,
                scope.syllable_ref,
                digest,
                binding,
            )
            approved_target = target if authorized else None
            if ordinary is None:
                output = caregiver_practical.render(practical_turn, approved_target)
                accepted = output.get("reportedVariantAccepted")
                focus = output["pronunciations"].index(accepted) + 1 if accepted else 0
            else:
                prior = (
                    ordinary_pronunciation.validate(body.prior_pronunciation_ref, context)
                    if ordinary.selector and authorized
                    else None
                )
                output, focus = ordinary_pronunciation.render(ordinary, approved_target, prior)
            if len(output.get("pronunciations", ())) > 1:
                output["priorPronunciationRef"] = ordinary_pronunciation.issue(context, focus)
            # Recheck live session, recipient, consent, result digest, revision and target opt-in.
            with auth.transaction() as db:
                current = load(db)
                if current is None or (current[0].digest, current[1], current[3]) != (
                    digest,
                    scope,
                    binding,
                ):
                    raise not_found()
            return output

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
    response_model=CoachCardOnly
    | CoachApproved
    | CoachPracticalModel
    | CoachPracticalClarify
    | PhoneAnswer,
    response_model_exclude_unset=True,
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
