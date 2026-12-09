import json
import os
from copy import deepcopy
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.core import auth
from app.core.config import get_settings
from app.db.analysis import AnalysisJob
from app.db.practice import PracticeSession
from tests.coach import test_http
from tests.coach.test_http import PREFIX, grants, review, turn

pilot = test_http.pilot


def retarget(ids, target):
    with auth.transaction() as db:
        session = db.get(PracticeSession, ids["session0"])
        session.content = {**session.content, "practiceText": target}
        job = db.scalar(select(AnalysisJob).where(AnalysisJob.attempt_id == ids["difference0"]))
        result = deepcopy(job.result)
        assessment = result["assessment"]
        assessment["displayText"] = target
        comparison = assessment["coachComparison"]
        comparison["target_text"] = target
        comparison["differences"][0]["target_syllable"] = target[1]
        job.result = result


def share(clients, ids, target, opt_in):
    retarget(ids, target)
    current = review(clients, ids["difference0"])
    s = current["slice"]
    body = {
        **{k: s[k] for k in ("resultId", "revision", "syllableRef")},
        "recipientRef": current["recipients"][0]["ref"],
        "evidenceRefs": [],
    }
    if opt_in:
        body["practicalTarget"] = target
    response = clients["staff"].post(PREFIX + "/shares", json=body)
    assert response.status_code == 204, response.text
    return grants(clients["parent"])[0]


def test_probe(pilot, monkeypatch):
    if not os.environ.get("PRACTICAL_ROOT") or not os.environ.get("PRACTICAL_STAGE"):
        pytest.skip("explicit caregiver HTTP A/B replay only")
    root = Path(os.environ["PRACTICAL_ROOT"])
    stage = os.environ["PRACTICAL_STAGE"]
    clients, ids, selector, _ = pilot
    # Exact pre-change settings: no model opt-in (fixture selector disabled).
    from app.coach import evidence

    monkeypatch.setattr(evidence, "selector", lambda: None)
    if stage == "after":
        monkeypatch.setenv("COACH_PRACTICAL_ENABLED", "true")
        get_settings.cache_clear()
        assert get_settings().coach_practical_enabled
    data = (root / "evidence/frozen.jsonl").read_text().splitlines()
    results = []
    with (root / f"evidence/{stage}.jsonl").open("w") as out:
        for case in map(json.loads, data):
            target = case["context"]
            if target is None:
                scope = review(clients, ids["difference0"])["slice"]
                response = turn(
                    clients, {"slice": scope, "grantRef": str(uuid4())}, question=case["question"]
                )
            else:
                grant = share(clients, ids, target, stage == "after" and target != "나무 아래")
                response = turn(clients, grant, question=case["question"])
            raw = response.json()
            got = (
                "denied"
                if response.status_code == 404
                else {
                    "card_only": "abstain",
                    "practical_model": "model",
                    "practical_clarify": "clarify",
                }.get(raw.get("status"), "unexpected")
            )
            passed = got == case["expect"]
            if got == "model" and passed:
                passed = (
                    raw["pronunciations"] == case["phones"]
                    and raw["citation"]["sourceId"] == f"SPR{case['article']}"
                    and raw.get("reportedVariantAccepted") == case.get("accepted")
                    and all(f"[{p}]" in raw["message"] for p in case["phones"])
                )
            results.append((case["id"], passed))
            print(
                json.dumps(
                    {
                        **case,
                        "http": response.status_code,
                        "raw": raw,
                        "actual": got,
                        "strictPass": passed,
                    },
                    ensure_ascii=False,
                ),
                file=out,
            )
    selector.assert_not_called()
    if stage == "after":
        assert all(passed for _, passed in results), results
