from typing import Literal

from fastapi import APIRouter, Request
from pydantic import Field
from sqlalchemy import select

from app.analysis.explanation import phrases
from app.analysis.pronunciation import PHONES
from app.analysis.syllables import matches_whole_syllable
from app.analysis.target_reference import aligned_target_phone, located_syllables, target_reference
from app.api.v1.institutions import DB, MemberRoute
from app.api.v1.learning import READ, STAFF, event_view, events, revision_check, write_event
from app.core import auth
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.core.institution import conflict, consent_valid, learner_access
from app.core.institution_receipts import Creation
from app.core.practice import not_found
from app.core.requests import RequestModel, ResourceId
from app.db.analysis import AnalysisJob
from app.db.attempt import PracticeAttempt
from app.db.learning import Explanation, LearnerFeedback
from app.db.practice import PracticeSession

router = APIRouter(route_class=MemberRoute)


def result_rows(db, learner):
    return (
        select(PracticeAttempt, PracticeSession, AnalysisJob)
        .join(PracticeSession, PracticeSession.id == PracticeAttempt.session_id)
        .outerjoin(AnalysisJob, AnalysisJob.attempt_id == PracticeAttempt.id)
        .where(PracticeSession.user_id == learner.practice_user_id)
    )


def scoped_result(db, learner, attempt):
    row = db.execute(result_rows(db, learner).where(PracticeAttempt.id == attempt)).first()
    if row is None:
        raise not_found()
    return row


def result_view(row):
    attempt, session, job = row
    assessment = (job.result or {}).get("assessment") if job else None
    return {
        "attemptId": attempt.id,
        "sessionId": session.id,
        "word": session.content["practiceText"],
        "recordedAt": auth.timestamp(attempt.recorded_at),
        "status": attempt.analysis_status,
        "assessment": assessment,
    }


@router.get("/learners/{id}/results", operation_id="listLearnerResults")
def results(id: ResourceId, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, READ, shared=True)
    if get_settings().coach_enabled and request.state.auth_user_id == learner.guardian_id:
        return {"items": []}  # Private pilot uses only explicit coach grants.
    return {
        "items": [
            {k: v for k, v in result_view(r).items() if k != "assessment"}
            for r in db.execute(
                result_rows(db, learner).order_by(PracticeAttempt.recorded_at.desc())
            )
        ]
    }


def sound_class_definition(key):
    return key.startswith(("malbom:pronunciation:target:2:", "malbom:pronunciation:target:3:"))


def visible_explanation(data):
    # Older drafts can carry the definition in either structured quotes or the sentence itself.
    definitions = {
        e["chunk_id"]: e
        for e in data.get("evidence", [])
        if e.get("display_policy") in ("paraphrase_only", "verbatim")
        and sound_class_definition(e["chunk_id"])
    }
    if not definitions:
        return data
    sentences = []
    for sentence in data["sentences"]:
        removed = set(sentence["evidenceIds"]) & definitions.keys()
        if not removed:
            sentences.append(sentence)
            continue
        ids = [key for key in sentence["evidenceIds"] if key not in removed]
        quotes = sentence.get("quotes", [])
        text = sentence["text"]
        excerpts = [definitions[key].get("text") for key in removed]
        excerpts.extend(q["text"] for q in quotes if q["evidenceId"] in removed)
        for excerpt in excerpts:
            if excerpt:
                text = text.replace(excerpt, "")
        sentences.append(
            {
                **sentence,
                "text": " ".join(text.split()),
                "evidenceIds": ids,
                "quotes": [q for q in quotes if q["evidenceId"] not in removed],
                "verification": sentence["verification"] if ids else "observed_comparison",
            }
        )
    return {
        **data,
        "sentences": sentences,
        "evidence": [e for e in data["evidence"] if e["chunk_id"] not in definitions],
    }


def explanation_view(row):
    return {
        "explanationId": row.id,
        "attemptId": row.attempt_id,
        "status": row.status,
        "revision": row.revision,
        "generationCount": row.generation_count,
        "reviewedAt": auth.timestamp(row.reviewed_at) if row.reviewed_at else None,
        **visible_explanation(row.data),
    }


@router.get("/learners/{id}/results/{attempt}", operation_id="getLearnerResult")
def result(id: ResourceId, attempt: ResourceId, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, READ, shared=True)
    if get_settings().coach_enabled and request.state.auth_user_id == learner.guardian_id:
        raise not_found()  # The legacy raw-result projection is not a coach grant.
    data = result_view(scoped_result(db, learner, attempt))
    sent = db.scalar(
        select(LearnerFeedback)
        .where(
            LearnerFeedback.learner_id == id,
            LearnerFeedback.attempt_id == attempt,
            LearnerFeedback.published_at.is_not(None),
            LearnerFeedback.explanation_id.is_not(None),
        )
        .order_by(LearnerFeedback.published_at.desc())
        .limit(1)
    )
    exp = db.get(Explanation, sent.explanation_id) if sent else None
    if request.state.auth_user_id == learner.guardian_id:
        assessment = data["assessment"]
        if assessment:
            data["assessment"] = {
                k: v
                for k, v in assessment.items()
                if k not in ("evidence", "segments", "practiceNotes")
            }
            data["assessment"]["segments"] = [
                {
                    k: v
                    for k, v in segment.items()
                    if k not in ("message", "practice", "evidenceIds")
                }
                for segment in assessment.get("segments", [])
            ]
    published = explanation_view(exp) if exp else None
    if published and request.state.auth_user_id == learner.guardian_id:
        # Previously approved drafts may reference staff-only material.
        public = [
            e
            for e in published["evidence"]
            if e.get("display_policy") in ("verbatim", "paraphrase_only")
        ]
        allowed = {e["chunk_id"] for e in public}
        sentences = []
        for sentence in published["sentences"]:
            ids = [key for key in sentence["evidenceIds"] if key in allowed]
            observation = (
                published.get("generator") == "comparison"
                and sentence.get("verification") == "observed_comparison"
                and not sentence["evidenceIds"]
                and not sentence.get("quotes")
            )
            if ids or observation:
                sentences.append(
                    {
                        **sentence,
                        "evidenceIds": ids,
                        "quotes": [q for q in sentence.get("quotes", []) if q["evidenceId"] in ids],
                    }
                )
        published = {**published, "evidence": public, "sentences": sentences}
    data["publishedExplanation"] = published
    return data


class Generate(RequestModel):
    assessment_revision: int = Field(ge=1)
    locale: Literal["ko", "ko-KR"] = "ko"


def syllable_wordings(group, location):
    forms = [" ".join(options[i] for _, options, _ in group) for i in range(2)]
    if not location:
        return forms
    if all(s["operation"] == "deletion" for s, _, _ in group) and matches_whole_syllable(
        location.target, (PHONES[s["targetPhoneId"]] for s, _, _ in group)
    ):
        forms = [
            f"목표 음절 [{location.target}] 전체에 대응하는 소리가 인식되지 않았어요.",
            f"모델이 목표 음절 [{location.target}]에 해당하는 소리를 찾지 못했어요.",
        ]
    letter = location.word[location.offset]
    ordinal = f"{location.offset + 1}번째 " if location.word.count(letter) > 1 else ""
    return [f"‘{location.word}’의 {ordinal}‘{letter}’에서 {form}" for form in forms]


def grounded_draft(assessment, previous=None, failed=()):
    sources = {
        item["chunk_id"]: item
        for item in assessment.get("evidence", [])
        if item.get("chunk_id")
        and not sound_class_definition(item["chunk_id"])
        and item.get("source_id")
        and item.get("display_policy") in ("verbatim", "paraphrase_only")
    }
    old = {s["id"]: s for s in (previous or {}).get("sentences", [])}
    sentences = []
    omitted = set()
    segments = assessment.get("segments", [])
    usable = not (
        assessment.get("decisionReason") == "input_quality"
        or assessment.get("qualityFlags")
        or assessment.get("inputQuality") == "flagged"
        or assessment.get("observedPhoneIds") == []
    )
    locations = located_syllables(assessment) if usable else {}
    heard = any(s.get("observedPhoneId") and (s.get("confidence") or 0) >= 0.5 for s in segments)
    groups = {}
    for segment in segments:
        sid = segment["segmentId"]
        if segment.get("operation") == "match":
            continue
        forms = phrases(segment)
        ids = list(dict.fromkeys(key for key in segment.get("evidenceIds", []) if key in sources))
        location = locations.get(sid)
        confidence = segment.get("confidence")
        if (
            not usable
            or not forms
            or (confidence is not None and confidence < 0.5)
            or (
                segment["operation"] == "deletion"
                and "observedPhoneIds" in assessment
                and not heard
            )
        ):
            omitted.add(sid)
            continue
        if not ids:
            phone = aligned_target_phone(location, segment) if location and heard else None
            if not phone or (segment["operation"] != "deletion" and confidence is None):
                omitted.add(sid)
                continue
            item = target_reference(location, phone)
            if item:
                ids = [item["chunk_id"]]
                sources[ids[0]] = item
        group = groups.setdefault(location.position if location else sid, [])
        group.append((segment, forms, ids))
    for group in groups.values():
        segment = group[0][0]
        sid = segment["segmentId"]
        location = locations.get(sid)
        ids = list(dict.fromkeys(key for _, _, keys in group for key in keys))
        forms = syllable_wordings(group, location)
        prior = old.get(sid, {}).get("text", "")
        last = next((form for form in forms if prior == form or prior.startswith(form + " ")), None)
        wording = (
            next((form for form in forms if form != last), forms[0])
            if any(s["segmentId"] in failed for s, _, _ in group)
            else (last or forms[0])
        )
        quotes = [
            {"evidenceId": key, "text": sources[key]["text"]}
            for key in ids
            if quotable(sources[key])
        ]
        sentences.append(
            {
                "id": sid,
                "text": wording,
                "quotes": quotes,
                "practice": segment.get("practice"),
                "evidenceIds": ids,
                "verification": "grounded_comparison" if ids else "observed_comparison",
            }
        )
    used = {key for sentence in sentences for key in sentence["evidenceIds"]}
    return {
        "sentences": sentences,
        "generator": "comparison",
        "evidence": [
            {k: v for k, v in sources[key].items() if k != "text" or quotable(sources[key])}
            for key in sorted(used)
        ],
        "fixedText": assessment.get("summary", "판단하기 어려워요."),
        "decision": assessment.get("decision"),
        "omittedSentenceIds": sorted(omitted),
    }


def quotable(item):
    # pronunciation:* contains MalBom's own paraphrases, not the upstream source text.
    return (
        isinstance(item.get("text"), str)
        and bool(item["text"].strip())
        and (
            item["display_policy"] == "verbatim"
            or (
                item["display_policy"] == "paraphrase_only"
                and item["chunk_id"].startswith("malbom:pronunciation:")
            )
        )
    )


@router.post(
    "/learners/{id}/results/{attempt}/explanations",
    operation_id="createExplanation",
    status_code=202,
)
def generate(id: ResourceId, attempt: ResourceId, body: Generate, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, STAFF, lock=True)
    assessment = result_view(scoped_result(db, learner, attempt))["assessment"]
    if not assessment or assessment.get("contentRevision") != body.assessment_revision:
        raise conflict("ASSESSMENT_REVISION_MISMATCH", "분석 버전을 확인하세요.")
    creation = Creation(db, request, body)
    if creation.previous is not None:
        return visible_explanation(creation.previous)
    data = grounded_draft(assessment)
    row = Explanation(
        learner_id=id,
        attempt_id=attempt,
        status="draft" if data["sentences"] else "fixed_fallback",
        data=data,
    )
    db.add(row)
    db.flush()
    return creation.save(explanation_view(row))


def accessible_item(db, model, id, user, roles, lock=False):
    row = db.get(model, id)
    if row is None:
        raise not_found()
    learner = learner_access(db, row.learner_id, user, roles, lock=lock, shared=True)
    if lock:
        db.refresh(row)
    return row, learner


@router.get("/explanations/{explanation}", operation_id="getExplanation")
def read_explanation(explanation: ResourceId, request: Request, db: DB):
    row, _ = accessible_item(db, Explanation, explanation, request.state.auth_user_id, STAFF)
    return explanation_view(row)


class Regenerate(RequestModel):
    revision: int = Field(ge=1)
    failed_sentence_ids: list[str] = Field(min_length=1, max_length=1024)


@router.post(
    "/explanations/{explanation}/regenerate", operation_id="regenerateExplanation", status_code=202
)
def regenerate(explanation: ResourceId, body: Regenerate, request: Request, db: DB):
    row, learner = accessible_item(
        db, Explanation, explanation, request.state.auth_user_id, STAFF, True
    )
    revision_check(row, body.revision)
    retry_lookup = (
        row.status == "fixed_fallback"
        and row.generation_count == 0
        and not row.reviewed_at
        and not row.data.get("sentences")
    )
    if (row.status not in ("draft", "returned") and not retry_lookup) or row.generation_count >= 2:
        raise conflict("EXPLANATION_FINAL", "현재 상태에서 재생성할 수 없습니다.")
    if retry_lookup and db.scalar(
        select(LearnerFeedback.id).where(LearnerFeedback.explanation_id == row.id).limit(1)
    ):
        raise conflict("EXPLANATION_FINAL", "이미 피드백에 사용한 설명입니다.")
    assessment = result_view(scoped_result(db, learner, row.attempt_id))["assessment"]
    if not assessment:
        raise conflict("ASSESSMENT_REVISION_MISMATCH", "분석 결과를 확인하세요.")
    eligible = (
        {
            s["segmentId"]
            for s in assessment.get("segments", [])
            if s.get("operation") in {"deletion", "insertion", "substitution"}
        }
        if retry_lookup
        else {s["id"] for s in row.data["sentences"]}
    )
    if not set(body.failed_sentence_ids).issubset(eligible):
        raise not_found()
    row.data = grounded_draft(assessment, previous=row.data, failed=set(body.failed_sentence_ids))
    row.generation_count += 1
    row.revision += 1
    row.status = "draft" if row.data["sentences"] else "fixed_fallback"
    return explanation_view(row)


class Review(RequestModel):
    decision: Literal["approve", "return"]
    revision: int = Field(ge=1)
    sentence_ids: list[str] = Field(max_length=1024)
    note: str | None = Field(default=None, max_length=500)


@router.post("/explanations/{explanation}/review", operation_id="reviewExplanation")
def review(explanation: ResourceId, body: Review, request: Request, db: DB):
    row, _ = accessible_item(db, Explanation, explanation, request.state.auth_user_id, STAFF, True)
    revision_check(row, body.revision)
    if row.status not in ("draft", "returned"):
        raise conflict("EXPLANATION_FINAL", "검토 가능한 초안이 아닙니다.")
    if body.decision == "approve" and set(body.sentence_ids) != {
        s["id"] for s in row.data["sentences"]
    }:
        raise conflict("REVIEW_INCOMPLETE", "모든 문장을 확인하세요.")
    row.status = "approved" if body.decision == "approve" else "returned"
    if row.status == "returned" and row.generation_count >= 2:
        row.status = "fixed_fallback"
        row.data = {**row.data, "sentences": [], "evidence": []}
    row.reviewed_at = auth.now()
    row.revision += 1
    return explanation_view(row)


class FeedbackBody(RequestModel):
    body: str = Field(min_length=1, max_length=2000)
    attempt_id: ResourceId | None = None
    explanation_id: ResourceId | None = None


def feedback_view(row):
    return {
        "feedbackId": row.id,
        "body": row.body,
        "attemptId": row.attempt_id,
        "revision": row.revision,
        "explanationId": row.explanation_id,
        "status": "published" if row.published_at else "draft",
        "publishedAt": auth.timestamp(row.published_at) if row.published_at else None,
    }


@router.post("/learners/{id}/feedback", operation_id="createLearnerFeedback", status_code=201)
def create_feedback(id: ResourceId, body: FeedbackBody, request: Request, db: DB):
    learner = learner_access(db, id, request.state.auth_user_id, STAFF, lock=True)
    creation = Creation(db, request, body)
    if creation.previous is not None:
        return creation.previous
    if body.attempt_id:
        scoped_result(db, learner, body.attempt_id)
    if body.explanation_id:
        exp = db.get(Explanation, body.explanation_id)
        if not exp or exp.learner_id != id or exp.attempt_id != body.attempt_id:
            raise not_found()
    row = LearnerFeedback(learner_id=id, **body.model_dump())
    db.add(row)
    db.flush()
    return creation.save(feedback_view(row))


class Revision(RequestModel):
    revision: int = Field(ge=1)


class EditFeedback(Revision):
    body: str = Field(min_length=1, max_length=2000)


@router.patch("/feedback/{feedback}", operation_id="editLearnerFeedback")
def edit_feedback(feedback: ResourceId, body: EditFeedback, request: Request, db: DB):
    row, _ = accessible_item(db, LearnerFeedback, feedback, request.state.auth_user_id, STAFF, True)
    revision_check(row, body.revision)
    if row.published_at:
        raise conflict("FEEDBACK_PUBLISHED", "이미 공개한 피드백입니다.")
    row.body = body.body
    row.revision += 1
    return feedback_view(row)


@router.post("/feedback/{feedback}/publish", operation_id="publishLearnerFeedback")
def publish(feedback: ResourceId, body: Revision, request: Request, db: DB):
    from app.api.v1.rewards import notify

    row, learner = accessible_item(
        db, LearnerFeedback, feedback, request.state.auth_user_id, STAFF, True
    )
    if not learner.share_results or not consent_valid(db, learner):
        raise ProblemError(403, "CONSENT_REQUIRED", "보호자 결과 공유 동의가 필요합니다.")
    if not row.published_at:
        revision_check(row, body.revision)
        exp = db.get(Explanation, row.explanation_id) if row.explanation_id else None
        if exp and exp.status not in ("approved", "fixed_fallback"):
            raise conflict("REVIEW_REQUIRED", "설명 검토를 완료하세요.")
        row.published_at = auth.now()
        row.revision += 1
        notify(db, learner, "feedback", "feedback:" + row.id)
    return feedback_view(row)


@router.get("/learners/{id}/feedback", operation_id="listLearnerFeedback")
def list_feedback(id: ResourceId, request: Request, db: DB):
    uid = request.state.auth_user_id
    learner = learner_access(db, id, uid, READ, shared=True)
    query = select(LearnerFeedback).where(LearnerFeedback.learner_id == id)
    if uid == learner.guardian_id:
        query = query.where(LearnerFeedback.published_at.is_not(None))
    replies = {}
    for event in events(db, id, "reply"):
        replies.setdefault(event.data["feedbackId"], []).append(event_view(event))
    return {
        "items": [
            {**feedback_view(r), "replies": replies.get(r.id, [])}
            for r in db.scalars(
                query.order_by(LearnerFeedback.published_at.desc(), LearnerFeedback.id)
            )
        ]
    }


class Reply(RequestModel):
    body: str = Field(min_length=1, max_length=1000)


@router.post("/feedback/{feedback}/replies", operation_id="replyToFeedback", status_code=201)
def reply(feedback: ResourceId, body: Reply, request: Request, db: DB):
    row, learner = accessible_item(
        db, LearnerFeedback, feedback, request.state.auth_user_id, {"guardian"}, True
    )
    if not row.published_at:
        raise not_found()
    creation = Creation(db, request, body)
    if creation.previous is not None:
        return creation.previous
    return creation.save(
        event_view(write_event(db, learner.id, "reply", {"feedbackId": row.id, "body": body.body}))
    )
