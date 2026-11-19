import json
from urllib.error import HTTPError, URLError
from urllib.request import Request as HttpRequest
from urllib.request import urlopen

from fastapi import APIRouter, Depends, Request
from pydantic import ValidationError

from app.api.v1.attempts import PracticeAttemptOutput, attempt_output
from app.core.auth import transaction, utc
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.core.phoneme_pairs import PairInput, PairReport
from app.core.practice import begin_write, database_now, not_found, owned_session, save_result
from app.core.preconditions import require_idempotency_key
from app.core.requests import ContractRoute, ResourceId, no_query
from app.core.schemas import OutputModel
from app.db.attempt import PracticeAttempt
from app.db.phoneme_review import PhonemeReview

router = APIRouter(route_class=ContractRoute)


class ReviewOutput(OutputModel):
    attempt: PracticeAttemptOutput
    report: PairReport


def check_active(session, now):
    if session.status != "in_progress" or utc(session.expires_at) <= now:
        raise ProblemError(409, "SESSION_NOT_ACTIVE", "진행 중인 연습이 아닙니다.")
    if session.attempt_count >= 100:
        raise ProblemError(409, "ATTEMPT_LIMIT_REACHED", "시도는 최대 100회입니다.")


def analyze(payload):
    settings = get_settings()
    if not settings.malbom_analysis_ai_url or not settings.malbom_analysis_token:
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "음소 분석 서비스가 설정되지 않았습니다.")
    req = HttpRequest(
        settings.malbom_analysis_ai_url.rstrip("/") + "/analyze",
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + settings.malbom_analysis_token.get_secret_value(),
        },
    )
    try:
        with urlopen(req, timeout=15) as response:
            raw = response.read(8 * 1024 * 1024 + 1)
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError("Oversized response")
        report = PairReport.model_validate_json(raw)
        observed = [p for p in report.pairs if p.observed is not None]
        if (
            report.text != payload["text"]
            or report.reference_text != payload["referenceText"]
            or report.model_version != payload["modelVersion"]
            or report.schema_version != "2"
            or report.reference_source != payload["referenceSource"]
        ):
            raise ValueError("Response context mismatch")
        if len(observed) != len(payload["observations"]):
            raise ValueError("Missing observations")
        for pair, item in zip(observed, payload["observations"], strict=True):
            if (pair.observed, pair.start_ms, pair.end_ms, pair.confidence, pair.uncertain) != (
                item["token"],
                item["startMs"],
                item["endMs"],
                item["confidence"],
                item["uncertain"],
            ):
                raise ValueError("Changed observation")
        if (
            payload["referencePhones"] is not None
            and [p.target for p in report.pairs if p.target is not None]
            != payload["referencePhones"]
        ):
            raise ValueError("Changed reference")
        return report
    except HTTPError as error:
        if error.code == 422:
            raise ProblemError(
                422,
                "VALIDATION_ERROR",
                "기준 전사 또는 음소·문맥 입력을 확인해 주세요. "
                "지원하지 않는 표기는 기준 음소로 제공해 주세요.",
            ) from None
        raise ProblemError(
            503, "SERVICE_UNAVAILABLE", "음소 분석 서비스를 사용할 수 없습니다."
        ) from None
    except (URLError, OSError, ValueError, ValidationError):
        raise ProblemError(
            503,
            "SERVICE_UNAVAILABLE",
            "음소 분석 응답을 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.",
        ) from None


@router.post(
    "/practice-sessions/{sessionId}/phoneme-reviews",
    operation_id="createPhonemeReview",
    status_code=201,
    response_model=ReviewOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(require_idempotency_key), Depends(no_query)],
)
def create_review(request: Request, sessionId: ResourceId, body: PairInput):
    wire = body.model_dump(by_alias=True)
    # Do not hold a DB/user lock while waiting for either HTTP service.
    with transaction() as db:
        user, _, _, replay = begin_write(db, request, wire)
        if replay is not None:
            return replay
        session = owned_session(db, user.id, sessionId)
        check_active(session, database_now(db))
        text = session.content["practiceText"]
        reading = session.content.get("pronunciationText") or text
        if body.speech_mode == "free":
            text = body.transcript or ""
            reading = text
    report = analyze({**wire, "text": text, "referenceText": reading.strip(" []")})
    with transaction() as db:
        user, _, fingerprint, replay = begin_write(db, request, wire)
        if replay is not None:
            return replay
        session = owned_session(db, user.id, sessionId, lock=True)
        now = database_now(db)
        check_active(session, now)
        row = PracticeAttempt(
            session_id=session.id,
            ordinal=session.attempt_count + 1,
            practice_duration_ms=body.practice_duration_ms,
            self_rating=None,
            analysis_status="succeeded",
            recorded_at=now,
            analysis_summary={
                "feedbackCards": [
                    {
                        "title": "음소 쌍·문맥 분석",
                        "message": (
                            f"전체 {len(report.pairs)}쌍 · "
                            f"연습 후보 {report.counts['practice_candidate']} · "
                            f"판단 보류 {report.counts['deferred']}"
                        ),
                    }
                ],
                "soundGraph": None,
            },
        )
        db.add(row)
        session.attempt_count += 1
        session.total_practice_duration_ms += body.practice_duration_ms
        session.revision += 1
        db.flush()
        db.add(PhonemeReview(attempt_id=row.id, report=report.model_dump(by_alias=True)))
        value = ReviewOutput(attempt=attempt_output(row), report=report).model_dump(by_alias=True)
        return save_result(
            db,
            request,
            fingerprint,
            session,
            value,
            {
                "Location": (
                    f"/api/v1/practice-sessions/{session.id}/attempts/{row.id}/phoneme-review"
                )
            },
            201,
        )


@router.get(
    "/practice-sessions/{sessionId}/attempts/{attemptId}/phoneme-review",
    operation_id="getPhonemeReview",
    response_model=ReviewOutput,
    openapi_extra={"x-audience": "member"},
    dependencies=[Depends(no_query)],
)
def get_review(request: Request, sessionId: ResourceId, attemptId: ResourceId):
    with transaction() as db:
        owned_session(db, request.state.auth_user_id, sessionId)
        attempt = db.get(PracticeAttempt, attemptId)
        review = db.get(PhonemeReview, attemptId)
        if not attempt or attempt.session_id != sessionId or not review:
            raise not_found()
        return ReviewOutput(
            attempt=attempt_output(attempt), report=PairReport.model_validate(review.report)
        )
