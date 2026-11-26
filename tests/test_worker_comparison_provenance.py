import json
from io import BytesIO
from urllib.error import HTTPError
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app import analysis_worker as worker
from app.analysis import ai, internal, rag
from app.api.v1.analysis import AnalysisInput
from app.coach.projection import assessment_projection
from app.core.auth import transaction
from app.db.analysis import AnalysisJob
from app.db.attempt import PracticeAttempt
from app.db.practice import PracticeSession
from tests import test_analysis, test_practice

auth_env = test_practice.auth_env
password_hash = test_practice.password_hash
practice_env = test_practice.practice_env


@pytest.fixture
def internal_routes(monkeypatch):
    """Route the worker's real serialized HTTP requests to real ASGI endpoints in-process."""
    services = {
        "http://ai:8101/compare": (TestClient(ai.app), "/compare"),
        "http://rag:8102/evidence": (TestClient(rag.app), "/evidence"),
    }
    state = {"calls": [], "inject_report": False, "deny": False}
    monkeypatch.setenv("ANALYSIS_SERVICE_KEY", "synthetic-test-analysis-key")

    def in_process(request, timeout):
        url = request.full_url
        state["calls"].append(url)
        client, path = services[url]
        auth = request.get_header("Authorization") if not state["deny"] else "Bearer incorrect"
        response = client.post(
            path,
            content=request.data,
            headers={"Authorization": auth, "Content-Type": request.get_header("Content-type")},
        )
        if response.status_code != 200:
            assert state["deny"] and response.status_code == 403, response.text
            raise HTTPError(url, response.status_code, "internal service error", {}, None)
        result = response.json()
        if url == "http://ai:8101/compare" and state["inject_report"]:
            result["coachComparison"] = {
                "utterance_id": "must-not-pass",
                "target_text": "나무",
                "assessment_source": "validated_comparison",
                "assessment": "match",
                "differences": [],
            }
        return BytesIO(json.dumps(result).encode())

    monkeypatch.setattr(internal, "urlopen", in_process)
    return state


@pytest.mark.parametrize(
    ("kind", "decision", "reason"),
    [
        ("exact", "close_to_target", "comparison_available"),
        ("mismatch", "difficult_to_assess", "insufficient_evidence"),
        ("empty", "difficult_to_assess", "insufficient_evidence"),
        ("flagged", "difficult_to_assess", "input_quality"),
        ("unexpected_report", "close_to_target", "comparison_available"),
        ("denied", None, None),
    ],
)
def test_queued_legacy_comparison_stays_review_required(
    kind, decision, reason, client, practice_env, internal_routes
):
    created = test_practice.create(client, practice_env)
    assert created.status_code == 201
    content = created.json()["content"]
    assert content["practiceText"] == "나무"
    # Manually constructed synthetic tokens (nn, aa, mm, uu); no speech or model inputs.
    phones = [ai.PHONES.index(p) for p in ("nn", "aa", "mm", "uu")]
    if kind == "mismatch":
        phones[-1] = ai.PHONES.index("oo")
    if kind == "empty":
        phones = []
    internal_routes["inject_report"] = kind == "unexpected_report"
    internal_routes["deny"] = kind == "denied"
    body = {
        **test_analysis.BODY,
        "observations": [
            {"phoneId": p, "startMs": i * 100, "endMs": (i + 1) * 100, "confidence": 0.99}
            for i, p in enumerate(phones)
        ],
        "qualitySignals": {
            "captureVersion": "local-quality-v1",
            "flags": ["noise_detected"] if kind == "flagged" else [],
        },
    }
    base = created.headers["location"] + "/analysis-jobs"
    headers = {**practice_env, "Idempotency-Key": str(uuid4())}
    injected = client.post(base, json={**body, "coachComparison": {}}, headers=headers)
    assert injected.status_code == 422
    assert AnalysisInput.model_validate(body)
    queued = client.post(base, json=body, headers=headers)
    assert queued.status_code == 202, queued.text
    assert worker.run_once()
    assert not worker.run_once()
    polled = client.get(queued.headers["location"]).json()
    assert internal_routes["calls"] == ["http://ai:8101/compare"] + (
        # Only differing segments with lookup keys reach RAG. Exact matches,
        # flagged input, and filtered upstream reports have no eligible keys here.
        ["http://rag:8102/evidence"] if kind in {"mismatch", "empty"} else []
    )
    if decision:
        assert polled["status"] == "succeeded"
        assessed = polled["assessment"]
        assert assessed["decision"] == decision
        assert assessed["decisionReason"] == reason
        assert assessed["contentRevision"] == content["contentRevision"]
        assert assessed["displayText"] == content["practiceText"]
        assert "coachComparison" not in assessed
    else:
        assert polled["status"] == "failed"
        assert polled["error"]["code"] == "ANALYSIS_FAILED"
        assert "assessment" not in polled

    with transaction() as db:
        job = db.get(AnalysisJob, polled["jobId"])
        attempt = db.get(PracticeAttempt, polled["attemptId"])
        session = db.get(PracticeSession, created.json()["id"])
        assert job.payload is None
        assert job.attempt_id == attempt.id and job.session_id == session.id == attempt.session_id
        assert "coachComparison" not in job.result.get("assessment", {})
        report, card, _ = assessment_projection(attempt, session, job)
        assert report["utterance_id"] == attempt.id
        assert card["code"] == "REVIEW_REQUIRED" and card["syllables"] == []
