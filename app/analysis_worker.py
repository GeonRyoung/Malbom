import logging
import os
import time
from datetime import timedelta
from urllib.error import URLError

from sqlalchemy import and_, or_, select

from app.analysis.internal import post
from app.core.auth import transaction, utc
from app.core.errors import ProblemError
from app.core.practice import database_now
from app.db.analysis import LIVE, AnalysisJob
from app.db.attempt import PracticeAttempt
from app.db.practice import PracticeSession


def claim():
    with transaction() as db:
        now = database_now(db)
        job = db.scalar(
            select(AnalysisJob)
            .where(
                or_(
                    AnalysisJob.status == "queued",
                    and_(AnalysisJob.status == "processing", AnalysisJob.lease_until <= now),
                )
            )
            .order_by(AnalysisJob.created_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if job is None:
            return None
        session = db.get(PracticeSession, job.session_id)
        if session.status != "in_progress" or utc(session.expires_at) <= now:
            job.status = "canceled"
            job.payload = job.lease_until = None
            return None
        job.status = "processing"
        job.generation += 1
        job.lease_until = now + timedelta(seconds=60)
        return job.id, job.session_id, job.generation, session.content, job.payload


def assess(content, payload):
    compare_url = os.environ.get("ANALYSIS_AI_ORIGIN", "http://ai:8101").rstrip("/") + "/compare"
    evidence_url = (
        os.environ.get("ANALYSIS_RAG_ORIGIN", "http://rag:8102").rstrip("/") + "/evidence"
    )
    result = post(compare_url, {"text": content["practiceText"], "input": payload})
    quality = payload.get("qualitySignals")
    flags = quality["flags"] if quality else []
    if flags:
        reason = "input_quality"
        result["decision"] = "difficult_to_assess"
    elif result.get("decision") == "difficult_to_assess":
        reason = "insufficient_evidence"
    else:
        reason = "comparison_available"
    result.update(
        inputQuality=("flagged" if flags else "unflagged") if quality else "unknown",
        qualityFlags=flags,
        decisionReason=reason,
        lipDecision=None,
        soundDecision=None,
    )
    for channel, signal in (payload.get("channelObservations") or {}).items():
        if not signal:
            continue
        channel_input = {k: v for k, v in payload.items() if k != "channelObservations"}
        channel_input["observations"] = signal["observations"]
        compared = post(compare_url, {"text": content["practiceText"], "input": channel_input})
        bad = (
            {"signal_missing", "mouth_occluded"}
            if channel == "lip"
            else {"signal_missing", "audio_clipped", "noise_detected"}
        )
        uncertain = bool(set(flags) & bad) or not signal["observations"]
        result[channel + "Decision"] = {
            "modelVersion": signal["modelVersion"],
            "decision": "difficult_to_assess" if uncertain else compared["decision"],
            "phones": [
                {
                    "targetPhoneId": s["targetPhoneId"],
                    "observedPhoneId": s["observedPhoneId"],
                    "decision": "difficult_to_assess"
                    if uncertain or s["confidence"] is None or s["confidence"] < 0.5
                    else s["operation"],
                    "interval": s["observedInterval"],
                }
                for s in compared["segments"]
            ],
        }
    if flags:
        result["summary"] = "입력 품질 때문에 판단하기 어려워요. 다시 시도해 주세요."
    segments = result["segments"]
    rules = {rule for s in segments for rule in s["ruleIds"]}
    bundles = post(evidence_url, {"rule_ids": sorted(rules)})
    evidence = {}
    for segment in segments:
        for rule in segment.pop("ruleIds"):
            for item in bundles.get(rule, []):
                key = item["chunk_id"]
                evidence[key] = item
                if key not in segment["evidenceIds"]:
                    segment["evidenceIds"].append(key)
    result.update(evidence=list(evidence.values()), contentRevision=content["contentRevision"])
    return result


def finish(work, result):
    jid, sid, generation, _, payload = work
    with transaction() as db:
        session = db.scalar(
            select(PracticeSession).where(PracticeSession.id == sid).with_for_update()
        )
        job = db.scalar(select(AnalysisJob).where(AnalysisJob.id == jid).with_for_update())
        if job is None or job.status not in LIVE or job.generation != generation:
            return
        now = database_now(db)
        job.payload = job.lease_until = None
        if session.status != "in_progress" or utc(session.expires_at) <= now:
            job.status = "canceled"
            return
        job.status = "succeeded" if result else "failed"
        summary = (
            {
                "feedbackCards": [{"title": "음소 비교", "message": result["summary"]}],
                "soundGraph": None,
            }
            if result
            else None
        )
        from app.db.learning import assessment_session

        if summary and assessment_session(db, sid):
            summary = {
                "feedbackCards": [{"title": "평가", "message": "응답을 기록했어요."}],
                "soundGraph": None,
            }
        row = PracticeAttempt(
            session_id=sid,
            ordinal=session.attempt_count + 1,
            practice_duration_ms=payload["practiceDurationMs"],
            analysis_status=job.status,
            analysis_summary=summary,
            recorded_at=now,
        )
        db.add(row)
        session.attempt_count += 1
        session.total_practice_duration_ms += row.practice_duration_ms
        session.revision += 1
        db.flush()
        job.attempt_id = row.id
        # This worker only receives legacy phone alignment; it has no validated
        # syllable producer. Never pass upstream coach fields into persisted results.
        if result:
            result = {key: value for key, value in result.items() if key != "coachComparison"}
        job.result = (
            {"assessment": result, "analysisSummary": summary}
            if result
            else {"error": {"code": "ANALYSIS_FAILED", "retryable": True}, "analysisSummary": None}
        )


def run_once():
    work = claim()
    if work is None:
        return False
    try:
        result = assess(work[3], work[4])
    except (URLError, TimeoutError, ValueError, KeyError):
        result = None
    finish(work, result)
    return True


if __name__ == "__main__":
    while True:
        try:
            if not run_once():
                time.sleep(0.5)
        except ProblemError:
            logging.error("Analysis database unavailable")
            time.sleep(3)
