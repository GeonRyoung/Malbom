import logging
import os
import time
from datetime import timedelta

from sqlalchemy import and_, or_, select

from app.analysis.citations import visible_card
from app.analysis.internal import post
from app.analysis.practice_notes import practice_notes
from app.analysis.pronunciation import PHONES
from app.analysis.syllables import syllable_context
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
        utteranceDurationMs=payload["utteranceDurationMs"],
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
    rules = set()
    events = []
    syllables = {}
    for segment in segments:
        lookup = segment.pop("lookup", None)
        context = None
        if lookup and lookup.get("word_start") is not None:
            context = syllable_context(
                result["displayText"],
                lookup["char_start"],
                lookup["word_start"],
                lookup["word_end"],
                lookup["surface"],
            )
            if context:
                segment["syllableContext"] = context
        if flags or segment["operation"] == "match":
            segment["ruleIds"] = []
            continue
        rules.update(segment["ruleIds"])
        if lookup and not flags and (segment["confidence"] is None or segment["confidence"] >= 0.5):
            event = {
                "segment_id": segment["segmentId"],
                "operation": segment["operation"],
                **lookup,
            }
            if context:
                group = syllables.setdefault(lookup["char_start"], {**context, "events": []})
                group["events"].append(event)
            else:
                events.append(event)
    query = {"rule_ids": sorted(rules)}
    variants = result.get("acceptedAlternatives", []) if not flags else []
    if variants:
        query["variants"] = variants
    if events or syllables:
        query["context"] = {
            "text": result["displayText"],
            "target": [PHONES[i] for i in result["targetPhoneIds"]],
            "prediction": [PHONES[i] for i in result["observedPhoneIds"]],
            "events": events,
            "syllables": list(syllables.values()),
        }
    keys = rules | {event["segment_id"] for event in events}
    keys.update(f"v{v['word_index']}" for v in variants)
    keys.update(e["segment_id"] for g in syllables.values() for e in g["events"])
    bundles = {}
    if keys:
        try:
            bundles = post(evidence_url, query)
            if not isinstance(bundles, dict) or any(
                rule in bundles
                and (
                    not isinstance(bundles[rule], list)
                    or any(
                        not isinstance(item, dict)
                        or not isinstance(item.get("chunk_id"), str)
                        or not item["chunk_id"]
                        for item in bundles[rule]
                    )
                )
                for rule in keys
            ):
                raise ValueError("Invalid evidence response")
        except (OSError, ValueError):
            # Evidence is optional. A successful comparison can still be saved.
            logging.warning("Pronunciation evidence lookup failed")
            bundles = {}
    evidence = {}
    for v in variants:
        matches = bundles.get(f"v{v['word_index']}", [])
        v["evidenceIds"] = [e["chunk_id"] for e in matches]
        evidence.update((e["chunk_id"], e) for e in matches)
    for segment in segments:
        for rule in [segment.get("segmentId"), *segment.pop("ruleIds")]:
            for item in bundles.get(rule, []):
                key = item["chunk_id"]
                evidence[key] = item
                if key not in segment["evidenceIds"]:
                    segment["evidenceIds"].append(key)
    result.update(evidence=list(evidence.values()), contentRevision=content["contentRevision"])
    if result.get("displayText"):
        result["practiceNotes"] = practice_notes(result)
    return result


def comparison_cards(result):
    cards = [{"title": "음소 비교", "message": result["summary"]}]
    sources = {item["chunk_id"]: item for item in result.get("evidence", [])}
    seen = set()
    for segment in result.get("segments", []):
        for key in segment["evidenceIds"]:
            if not key.startswith("malbom:pronunciation:") or key in seen:
                continue
            item = sources[key]
            if not all(isinstance(item.get(field), str) for field in ("title", "text")):
                continue
            start, end = segment["charStart"], segment["charEnd"]
            syllable = result["displayText"][start:end]
            location = f"‘{syllable}’" if syllable else "음절 경계"
            cards.append(
                visible_card(
                    {
                        "title": f"{location} · {item['title']}",
                        "message": f"{segment['message']} {item['text']}",
                    }
                )
            )
            seen.add(key)
            if len(cards) == 5:
                return cards
    return cards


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
                "feedbackCards": comparison_cards(result),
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
    except (OSError, ValueError, KeyError):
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
