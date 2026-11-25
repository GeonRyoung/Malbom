"""Map stored comparison to Max's fixed-card schema; never infer an alignment."""

import json
import re
from hashlib import sha256

from app.coach.therapist_adapter import to_therapist_card

_CODE = re.compile(r"[A-Z0-9_-]{1,128}")


def assessment_projection(attempt, session, job):
    target = session.content.get("practiceText")
    hold = {"utterance_id": attempt.id, "target_text": target, "differences": []}
    report = hold
    if job and job.status == attempt.analysis_status == "succeeded":
        assessment = (job.result or {}).get("assessment") or {}
        if (
            assessment.get("decisionReason") == "comparison_available"
            and assessment.get("inputQuality") == "unflagged"
            and not assessment.get("qualityFlags")
            and assessment.get("contentRevision") == session.content.get("contentRevision")
            and assessment.get("displayText") == target
        ):
            explicit = assessment.get("coachComparison")
            if (
                isinstance(explicit, dict)
                and explicit.get("utterance_id") == attempt.id
                and explicit.get("target_text") == target
                and explicit.get("assessment") in ("match", "difference")
                and isinstance(explicit.get("differences"), list)
                and all(
                    isinstance(row, dict)
                    and isinstance(row.get("problem_code"), str)
                    and _CODE.fullmatch(row["problem_code"])
                    for row in explicit["differences"]
                )
            ):
                report = explicit
    card = to_therapist_card(report)
    # Bind the approval to the exact server-side result, not just content revision.
    raw = json.dumps(
        [
            attempt.analysis_status,
            job.id if job else None,
            job.generation if job else None,
            job.result if job else None,
            target,
            session.content.get("contentRevision"),
        ],
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    )
    return report, card, sha256(raw.encode()).hexdigest()
