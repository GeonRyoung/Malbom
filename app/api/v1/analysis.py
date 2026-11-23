from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import Field, model_validator
from sqlalchemy import select

from app.core.auth import transaction, utc
from app.core.errors import ProblemError
from app.core.practice import begin_write, database_now, not_found, owned_session, save_result
from app.core.preconditions import require_idempotency_key
from app.core.requests import ContractRoute, RequestModel, ResourceId, no_query
from app.db.analysis import AnalysisJob, reserved_slots

router = APIRouter(route_class=ContractRoute, dependencies=[Depends(no_query)])
BASE = "/practice-sessions/{sessionId}/analysis-jobs"
MEMBER = {"x-audience": "member"}


class Observation(RequestModel):
    phone_id: int = Field(ge=1, le=46)
    start_ms: int = Field(ge=0)
    end_ms: int = Field(gt=0)
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False)


class QualitySignals(RequestModel):
    capture_version: Literal["local-quality-v1"]
    flags: list[Literal["mouth_occluded", "noise_detected", "audio_clipped", "signal_missing"]] = (
        Field(max_length=4)
    )


class ChannelObservation(RequestModel):
    model_version: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9_.-]+$")
    observations: list[Observation] = Field(max_length=1024)


class ChannelInputs(RequestModel):
    lip: ChannelObservation | None = None
    sound: ChannelObservation | None = None


class AnalysisInput(RequestModel):
    channel_observations: ChannelInputs | None = None
    quality_signals: QualitySignals | None = None
    model_version: Literal["olkavs-g2pk2-epoch7-v1"]
    practice_duration_ms: int = Field(ge=1000, le=20000)
    utterance_duration_ms: int = Field(gt=0, le=20000)
    observations: list[Observation] = Field(max_length=1024)

    @model_validator(mode="after")
    def check_timeline(self):
        if self.utterance_duration_ms > self.practice_duration_ms:
            raise ValueError("발화 시간을 확인해 주세요.")
        streams = [self.observations]
        if self.channel_observations:
            streams.extend(
                c.observations
                for c in (self.channel_observations.lip, self.channel_observations.sound)
                if c
            )
        for stream in streams:
            previous = 0
            for item in stream:
                if not previous <= item.start_ms < item.end_ms <= self.utterance_duration_ms:
                    raise ValueError("음소 구간의 범위와 순서를 확인해 주세요.")
                previous = item.end_ms
        return self


@router.post(
    BASE,
    operation_id="createAnalysisJob",
    status_code=202,
    openapi_extra=MEMBER,
    dependencies=[Depends(require_idempotency_key)],
)
def create_job(request: Request, sessionId: ResourceId, body: AnalysisInput):
    with transaction() as db:
        payload = body.model_dump(by_alias=True, exclude_none=True)
        user, _, fingerprint, replay = begin_write(db, request, payload)
        if replay is not None:
            return replay
        session = owned_session(db, user.id, sessionId, lock=True)
        now = database_now(db)
        if session.status != "in_progress" or utc(session.expires_at) <= now:
            raise ProblemError(409, "SESSION_NOT_ACTIVE", "진행 중인 연습이 아닙니다.")
        if session.attempt_count + reserved_slots(db, session.id) >= 100:
            raise ProblemError(409, "ATTEMPT_LIMIT_REACHED", "세션당 시도는 최대 100회입니다.")
        row = AnalysisJob(session_id=session.id, status="queued", payload=payload, created_at=now)
        db.add(row)
        db.flush()
        return save_result(
            db,
            request,
            fingerprint,
            session,
            {"jobId": row.id, "status": row.status},
            {"Location": f"{request.url.path}/{row.id}"},
            202,
        )


def get_owned_job(db, request, sid, jid, lock=False):
    owned_session(db, request.state.auth_user_id, sid, lock=lock)
    query = select(AnalysisJob).where(AnalysisJob.session_id == sid, AnalysisJob.id == jid)
    row = db.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise not_found()
    return row


def output(row):
    return {
        "jobId": row.id,
        "status": row.status,
        "attemptId": row.attempt_id,
        **(row.result or {}),
    }


@router.get(BASE + "/{jobId}", operation_id="getAnalysisJob", openapi_extra=MEMBER)
def get_job(request: Request, sessionId: ResourceId, jobId: ResourceId):
    with transaction() as db:
        from app.db.learning import assessment_session

        value = output(get_owned_job(db, request, sessionId, jobId))
        if assessment_session(db, sessionId):
            value.pop("assessment", None)
        return value


@router.post(BASE + "/{jobId}/cancel", operation_id="cancelAnalysisJob", openapi_extra=MEMBER)
def cancel_job(request: Request, sessionId: ResourceId, jobId: ResourceId):
    with transaction() as db:
        row = get_owned_job(db, request, sessionId, jobId, lock=True)
        if row.status in ("failed", "succeeded"):
            raise ProblemError(409, "JOB_ALREADY_FINALIZED", "이미 결과가 저장됐습니다.")
        row.status = "canceled"
        row.payload = row.lease_until = None
        return output(row)
