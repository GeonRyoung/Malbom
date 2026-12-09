"""Original, consented mono recording on the same clock as phone observations."""

import base64
import binascii
import io
import wave

from sqlalchemy import select

from app.analysis.syllables import difference_groups
from app.core import auth
from app.core.errors import ProblemError
from app.core.institution import CONSENT_VERSION, REQUIRED_CONSENTS, latest_consent
from app.db.institution import ConsentRecord

SAMPLE_RATE = 14400
MAX_PCM_BASE64 = 20 * SAMPLE_RATE * 2 * 4 // 3


def granted(record, learner):
    return bool(
        record
        and record.guardian_id == learner.guardian_id
        and record.version == CONSENT_VERSION
        and all(record.choices.get(k) is True for k in REQUIRED_CONSENTS | {"therapistAudioReview"})
    )


def permission(db, learner):
    if learner is None or learner.status != "active" or not learner.guardian_id:
        return None
    record = latest_consent(db, learner)
    return record if granted(record, learner) else None


def can_record(db, learner, job):
    if not job or job.status != "succeeded":
        return False
    data = (job.result or {}).get("assessment") or {}
    if (
        not data.get("displayText")
        or not data.get("observedPhoneIds")
        or not difference_groups(data)
    ):
        return False
    consent = permission(db, learner)
    if not consent:
        return False
    if auth.utc(consent.created_at) <= auth.utc(job.created_at):
        return True
    # Unrelated settings may have changed since recording. A withdrawal ends
    # permission for earlier attempts even if the family later opts in again.
    history = select(ConsentRecord).where(ConsentRecord.learner_id == learner.id)
    initial = db.scalar(
        history.where(ConsentRecord.created_at <= job.created_at)
        .order_by(ConsentRecord.revision.desc())
        .limit(1)
    )
    return granted(initial, learner) and all(
        granted(record, learner)
        for record in db.scalars(history.where(ConsentRecord.revision > initial.revision))
    )


def decode(pcm_base64, duration_ms):
    try:
        pcm = base64.b64decode(pcm_base64, validate=True)
    except (ValueError, binascii.Error):
        pcm = b""
    frames = len(pcm) // 2
    if not frames or len(pcm) % 2 or abs(frames - duration_ms * SAMPLE_RATE / 1000) > 1:
        raise ProblemError(
            422, "INVALID_REVIEW_AUDIO", "녹음 형식과 분석 구간 길이를 확인해 주세요."
        )
    return pcm


def wav_clip(pcm, interval):
    # Keep neighboring audio when an individual phone is too brief to identify alone.
    first = max(0, (interval["startMs"] - 250) * SAMPLE_RATE // 1000)
    last = min(len(pcm) // 2, (interval["endMs"] + 250) * SAMPLE_RATE // 1000)
    if last <= first:
        return None
    out = io.BytesIO()
    with wave.open(out, "wb") as audio:
        audio.setnchannels(1)
        audio.setsampwidth(2)
        audio.setframerate(SAMPLE_RATE)
        audio.writeframes(pcm[first * 2 : last * 2])
    return out.getvalue()
