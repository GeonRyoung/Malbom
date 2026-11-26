"""Synthetic stored assessments only; no model, audio or approval writer."""

import json
from pathlib import Path
from types import SimpleNamespace as NS

import pytest
from jsonschema import Draft202012Validator
from sqlalchemy import select

from app.coach.practice_cue import practice_cue
from app.coach.projection import assessment_projection
from app.core import auth
from app.core.config import get_settings
from app.db.analysis import AnalysisJob
from app.db.practice import PracticeSession
from tests.coach import test_http

pilot = test_http.pilot


def fixture_result(uid, sid):
    ref = dict(
        utteranceId=uid,
        sessionId=sid,
        catalogVersion="pilot-1.0.0",
        exampleId="P18-003",
        targetCharIndex=0,
        targetSyllable="꽃",
    )
    row = dict(
        utterance_id=uid,
        target_char_index=0,
        target_syllable="꽃",
        problem_code="PILOT_NASALIZATION_18",
        practiceCueRef=ref,
    )
    comparison = dict(
        utterance_id=uid,
        assessment="difference",
        differences=[row],
        assessment_source="validated_comparison",
        target_text="꽃나무",
    )
    return dict(
        assessment=dict(
            decisionReason="comparison_available",
            inputQuality="unflagged",
            contentRevision=1,
            displayText="꽃나무",
            coachComparison=comparison,
        )
    )


@pytest.mark.parametrize(
    "bad",
    [
        "absent",
        "catalogVersion",
        "exampleId",
        "utteranceId",
        "sessionId",
        "targetCharIndex",
        "targetSyllable",
        "extra",
        "wrong_row",
        "flagged",
        "stale",
        "unvalidated",
        "duplicate",
        "wrong_code",
        "wrong_job",
        "other_text",
        "missing_revision",
    ],
)
def test_withhold(bad):
    attempt = NS(id="u", analysis_status="succeeded", session_id="s")
    session = NS(id="s", content={"practiceText": "꽃나무", "contentRevision": 1})
    job = NS(
        id="j",
        session_id="s",
        attempt_id="u",
        generation=1,
        status="succeeded",
        result=fixture_result("u", "s"),
    )
    assessment = job.result["assessment"]
    report = assessment["coachComparison"]
    row = report["differences"][0]
    if bad == "absent":
        del row["practiceCueRef"]
    elif bad == "wrong_row":
        row.update(target_char_index=1, target_syllable="나")
    elif bad == "flagged":
        assessment["qualityFlags"] = ["SYN"]
    elif bad == "stale":
        assessment["contentRevision"] = 2
    elif bad == "missing_revision":
        del assessment["contentRevision"], session.content["contentRevision"]
    elif bad == "unvalidated":
        report["assessment_source"] = "candidate"
    elif bad == "duplicate":
        report["differences"].append(dict(row))
    elif bad == "wrong_code":
        row["problem_code"] = "SYN_OTHER"
    elif bad == "wrong_job":
        job.attempt_id = "v"
    elif bad == "other_text":
        session.content["practiceText"] = assessment["displayText"] = report["target_text"] = "꽃집"
    else:
        row["practiceCueRef"][bad] = False if bad == "targetCharIndex" else "wrong"
    projected, card, _ = assessment_projection(attempt, session, job)
    assert practice_cue(attempt, session, job, projected, card) is None


def test_scoped_get_only(pilot, monkeypatch):
    clients, ids, _, _ = pilot
    uid, sid = ids["difference0"], ids["session0"]
    with auth.transaction() as db:
        session = db.get(PracticeSession, sid)
        session.content = {**session.content, "practiceText": "꽃나무"}
        job = db.scalars(select(AnalysisJob).where(AnalysisJob.attempt_id == uid)).one()
        job.result = fixture_result(uid, sid)
    path = f"/api/v1/practice-sessions/{sid}/attempts/{uid}/coach-card"
    base = clients["staff"].get(path).json()
    assert base["card"]["code"] == "SYLLABLE_DIFFERENCE" and "practiceCue" not in base
    monkeypatch.setenv("COACH_PRACTICE_CUE_ENABLED", "true")
    get_settings.cache_clear()
    response = clients["staff"].get(path)
    assert response.status_code == 200
    spec_path = Path(__file__).parents[2] / "contracts/openapi.draft.json"
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    endpoint = "/api/v1/practice-sessions/{sessionId}/attempts/{attemptId}/coach-card"
    schema = spec["paths"][endpoint]["get"]["responses"]["200"]["content"]["application/json"][
        "schema"
    ]
    validator = Draft202012Validator({**schema, "components": spec["components"]})
    validator.validate(base)
    validator.validate(response.json())
    assert response.json() == {
        **base,
        "practiceCue": dict(
            schemaVersion="practice-cue.v1",
            utteranceId=uid,
            catalogVersion="pilot-1.0.0",
            exampleId="P18-003",
            targetCharIndex=0,
            targetSyllable="꽃",
        ),
    }
    assert clients["staff"].get(path.replace(sid, ids["session1"])).status_code == 404
    assert clients["manager"].get(path).status_code == 404
    assert "practiceCue" not in clients["staff"].get("/api/v1/coach/reviews").text
