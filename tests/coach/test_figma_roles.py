"""Synthetic public HTTP across roles; no media and no remote service calls."""

from datetime import datetime, timedelta
from uuid import uuid4

from fastapi.testclient import TestClient

from app.analysis import ai
from app.analysis_worker import run_once
from app.core import auth
from app.core.config import get_settings
from app.db.device import DeviceBinding
from app.main import create_app
from tests import test_worker_comparison_provenance
from tests.coach import test_http
from tests.coach.test_http import PREFIX, grants, review, scopes, turn
from tests.coach.test_practical_probe import retarget
from tests.test_analysis import BODY

pilot = test_http.pilot
internal_routes = test_worker_comparison_provenance.internal_routes

QUESTION = "이렇게 발음했는데 집에서 어떻게 들려주죠?"


def bind_devices(clients, ids):
    with auth.transaction() as db:
        for n, actor in enumerate(("child", "child2")):
            db.add(
                DeviceBinding(
                    learner_id=ids[f"learner{n}"],
                    name="Synthetic device",
                    linked_at=auth.now(),
                    session_hash=auth.token_hash(clients[actor].cookies.get(auth.COOKIE)),
                )
            )


def publish_body(item):
    return {
        **scopes(item["slice"]),
        "recipientRef": item["recipients"][0]["ref"],
        "evidenceRefs": [],
    }


def test_fresh_attempt_reaches_same_review_grant_and_question(pilot, internal_routes, monkeypatch):
    clients, ids, selector, _ = pilot
    bind_devices(clients, ids)
    monkeypatch.setenv("COACH_PRACTICAL_ENABLED", "true")
    get_settings.cache_clear()
    child, staff, parent = (clients[actor] for actor in ("child", "staff", "parent"))
    assert grants(parent) == []
    created = child.post(
        "/api/v1/practice-sessions",
        json={"customText": "나무"},
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert created.status_code == 201, created.text
    session_path = created.headers["location"]
    session_id = created.json()["id"]
    result_ids = []
    for flags in ([], ["noise_detected"]):
        body = {
            **BODY,
            "observations": [
                {
                    "phoneId": ai.PHONES.index(p),
                    "startMs": i * 100,
                    "endMs": (i + 1) * 100,
                    "confidence": 0.99,
                }
                for i, p in enumerate(("nn", "aa", "mm", "uu"))
            ],
            "qualitySignals": {"captureVersion": "local-quality-v1", "flags": flags},
        }
        accepted = child.post(
            session_path + "/analysis-jobs", json=body, headers={"Idempotency-Key": str(uuid4())}
        )
        assert accepted.status_code == 202, accepted.text
        assert run_once()
        polled = child.get(accepted.headers["location"])
        assert polled.status_code == 200, polled.text
        job = polled.json()
        assert job["status"] == "succeeded"
        assert job["assessment"]["decisionReason"] == (
            "input_quality" if flags else "comparison_available"
        )
        assert "coachComparison" not in job["assessment"]
        result_ids.append(job["attemptId"])

    attempt_id, sibling_id = result_ids
    assert attempt_id != sibling_id
    path = f"{session_path}/attempts/{attempt_id}/coach-card"
    child_card = child.get(path)
    assert child_card.status_code == 200, child_card.text
    assert (
        child_card.json()["utteranceId"] == child_card.json()["card"]["utterance_id"] == attempt_id
    )
    assert child_card.json()["card"]["code"] == "REVIEW_REQUIRED"
    assert staff.get(path).json() == child_card.json()
    assert clients["child2"].get(path).status_code == 404
    assert parent.get(path).status_code == 404
    assert staff.get(path.replace(session_id, ids["session0"])).status_code == 404

    item = review(clients, attempt_id)
    assert item["slice"]["card"] == child_card.json()["card"]
    assert item["slice"]["resultId"] == item["slice"]["utteranceId"] == attempt_id
    assert item["sessionId"] == session_id
    assert datetime.fromisoformat(item["recordedAt"]).utcoffset() == timedelta(0)
    assert item["publishedGrant"] is item["practicalTarget"] is None
    assert item["candidates"] == []
    assert review(clients, sibling_id)["sessionId"] == session_id
    for actor in ("parent", "other", "manager"):
        assert clients[actor].get(PREFIX + "/reviews").json() == {"items": []}
    assert child.get(PREFIX + "/reviews").status_code == 403

    body = publish_body(item)
    unseen = {"grantRef": str(uuid4()), "slice": item["slice"]}
    baseline = turn(clients, unseen, question=QUESTION)
    assert baseline.status_code == 404
    assert (
        staff.post(PREFIX + "/shares", json={**body, "practicalTarget": "국밥"}).status_code == 404
    )
    for actor in ("parent", "other", "manager", "child"):
        assert clients[actor].post(PREFIX + "/shares", json=body).status_code in (403, 404)
    bad_csrf = staff.post(PREFIX + "/shares", json=body, headers={"x-csrf-token": "invalid"})
    assert bad_csrf.status_code == 403
    response = staff.post(PREFIX + "/shares", json=body)
    assert response.status_code == 204, response.text
    assert response.content == b""
    assert staff.post(PREFIX + "/shares", json=body).status_code == 409
    (grant,) = grants(parent)
    assert review(clients, attempt_id)["publishedGrant"] == {
        "grantRef": grant["grantRef"],
        "revision": grant["slice"]["revision"],
    }
    assert review(clients, sibling_id)["publishedGrant"] is None
    assert grant["slice"]["resultId"] == grant["slice"]["utteranceId"] == attempt_id
    assert grant["slice"]["card"]["utterance_id"] == attempt_id
    assert grant["slice"]["syllableRef"] is None and grant["evidence"] == []
    assert grant["slice"]["revision"] != body["revision"]
    assert set(grant) == {"grantRef", "slice", "evidence"}
    assert grants(clients["other"]) == grants(clients["manager"]) == grants(staff) == []
    assert child.get(PREFIX + "/grants").status_code == 403
    with TestClient(create_app(), base_url=str(parent.base_url)) as anonymous:
        assert anonymous.get(PREFIX + "/grants").status_code == 401
    for action in ("detail", "chat"):
        response = turn(clients, grant, which=action)
        assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
        assert response.json() == {"status": "card_only"}
        assert turn(clients, grant, which=action, resultId=sibling_id).status_code == 404
        assert turn(clients, grant, which=action, revision=body["revision"]).status_code == 404
        for actor in ("other", "manager", "staff"):
            assert turn(clients, grant, which=action, who=actor).status_code == 404
    assert turn(clients, grant, which="revoke", who="parent").status_code == 404
    assert turn(clients, grant, which="revoke", who="staff").status_code == 204
    assert grants(parent) == []
    assert review(clients, attempt_id)["publishedGrant"] is None
    for action in ("detail", "chat"):
        assert turn(clients, grant, which=action).status_code == 404
    assert turn(clients, grant, question=QUESTION).json()["code"] == baseline.json()["code"]
    selector.assert_not_called()
    # Both recordings match the target. Neither has a differing sound or variant to look up.
    assert internal_routes["calls"] == ["http://ai:8101/compare"] * 2


def test_explicit_practical_reference_from_validated_fixture(pilot, monkeypatch):
    clients, ids, selector, _ = pilot
    staff, parent = clients["staff"], clients["parent"]
    attempt_id = ids["difference0"]
    retarget(ids, "햇살")  # Synthetic persisted comparison; NOT output of the legacy worker.
    assert review(clients, attempt_id)["practicalTarget"] is None
    monkeypatch.setenv("COACH_PRACTICAL_ENABLED", "true")
    get_settings.cache_clear()
    item = review(clients, attempt_id)
    assert item["sessionId"] == ids["session0"] and item["practicalTarget"] == "햇살"
    assert item["slice"]["card"]["code"] == "SYLLABLE_DIFFERENCE"
    assert staff.post(PREFIX + "/shares", json=publish_body(item)).status_code == 204
    (plain,) = grants(parent)
    response = turn(clients, plain, question=QUESTION)
    assert response.status_code == 200 and response.json()["status"] == "practical_clarify"
    assert "햇살" not in response.text
    item = review(clients, attempt_id)
    assert (
        staff.post(
            PREFIX + "/shares",
            json={
                **publish_body(item),
                "practicalTarget": item["practicalTarget"],
            },
        ).status_code
        == 204
    )
    (approved,) = grants(parent)
    assert approved["grantRef"] == plain["grantRef"]  # Re-approval replaces the revision.
    assert approved["slice"]["resultId"] == attempt_id
    assert turn(clients, plain, question=QUESTION).status_code == 404
    response = turn(clients, approved, question=QUESTION)
    assert response.status_code == 200 and response.headers["cache-control"] == "no-store"
    reply = response.json()
    assert reply["status"] == "practical_model" and reply["target"] == "햇살"
    assert reply["pronunciations"] == ["해쌀", "핻쌀"]
    assert reply["citation"]["sourceId"] == "SPR30"
    assert turn(clients, approved, who="other", question=QUESTION).status_code == 404
    assert turn(clients, approved, who="staff", which="revoke").status_code == 204
    assert turn(clients, approved, question=QUESTION).status_code == 404
    selector.assert_not_called()
