"""Read-only pilot allowlist. Never derive a reference from text or a problem code."""


def practice_cue(attempt, session, job, report, card):
    """Accept only the already projected comparison and its single pinned row."""
    if (
        card["code"] != "SYLLABLE_DIFFERENCE"
        or card["utterance_id"] != attempt.id
        or not job
        or job.session_id != attempt.session_id
        or job.session_id != session.id
        or job.attempt_id != attempt.id
        or report.get("target_text") != "꽃나무"
        or len(card["syllables"]) != 1
    ):
        return None
    assessment = job.result["assessment"]
    if (
        report is not assessment.get("coachComparison")
        or type(assessment.get("contentRevision")) is not int
        or type(session.content.get("contentRevision")) is not int
    ):
        return None
    (row,) = report["differences"]
    if row["problem_code"] != "PILOT_NASALIZATION_18":
        return None
    if row["target_char_index"] != 0 or row["target_syllable"] != "꽃":
        return None
    pinned = {
        "utteranceId": attempt.id,
        "catalogVersion": "pilot-1.0.0",
        "exampleId": "P18-003",
        "targetCharIndex": 0,
        "targetSyllable": "꽃",
    }
    ref = row.get("practiceCueRef")
    if not isinstance(ref, dict) or type(ref.get("targetCharIndex")) is not int:
        return None
    if ref != {**pinned, "sessionId": session.id}:
        return None
    return {"schemaVersion": "practice-cue.v1", **pinned}
