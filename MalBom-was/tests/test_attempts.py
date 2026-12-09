import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1 import attempts
from app.core import auth
from app.core.errors import ProblemError
from app.core.practice import database_now
from app.db.attempt import PracticeAttempt
from app.db.auth import AuthSession, User
from app.db.engine import get_engine
from app.db.practice import IdempotencyResult, PracticeSession
from app.main import create_app
from tests import test_practice
from tests.test_auth import sign_in
from tests.test_practice import create, finish

auth_env = test_practice.auth_env
password_hash = test_practice.password_hash
practice_env = test_practice.practice_env

SUMMARY = {
    "feedbackCards": [{"title": "입 모양", "message": "천천히 연습해 보세요."}],
    "soundGraph": {"intervalMs": 500, "levels": [0, 10, 100]},
}
BODY = {"practiceDurationMs": 10000, "analysisStatus": "succeeded", "analysisSummary": SUMMARY}


@pytest.fixture
def started(practice_env, client):
    result = create(client, practice_env)
    assert result.status_code == 201
    return result


def save(client, headers, started, body=None, key=None):
    return client.post(
        started.headers["location"] + "/attempts",
        json=BODY if body is None else body,
        headers={**headers, "Idempotency-Key": key or str(uuid4())},
    )


def test_save_replay_complete_history(started, practice_env, client):
    key = str(uuid4())
    saved = save(client, practice_env, started, key=key)
    assert saved.status_code == 201, saved.text
    body = saved.json()
    assert body["ordinal"] == 1 and body["selfRating"] is None
    assert body["analysisSummary"] == SUMMARY and body["sessionId"] == started.json()["id"]
    assert saved.headers["location"].endswith("/attempts/" + body["id"])
    assert client.get(saved.headers["location"]).json() == body
    assert client.get(started.headers["location"] + "/attempts").json()["items"] == [body]
    latest = client.get(started.headers["location"])
    assert latest.json()["attemptCount"] == 1 and latest.json()["totalPracticeDurationMs"] == 10000
    assert latest.json()["revision"] == 2 and latest.headers["etag"] != started.headers["etag"]
    assert finish(client, practice_env, started, "complete").status_code == 412
    completed = finish(client, practice_env, latest, "complete")
    assert completed.status_code == 200 and completed.json()["status"] == "completed"
    replay = save(client, practice_env, started, key=key)
    assert replay.json() == body and replay.headers["idempotency-replayed"] == "true"
    assert replay.headers["location"] == saved.headers["location"]
    assert replay.headers["x-request-id"] != saved.headers["x-request-id"]
    assert save(client, practice_env, started).json()["code"] == "SESSION_NOT_ACTIVE"
    assert client.get(saved.headers["location"]).json() == body
    assert client.get(started.headers["location"]).json() == completed.json()


def test_failed_analysis_counts_and_ordered_pages(started, practice_env, client):
    first = save(client, practice_env, started)
    failed = {"practiceDurationMs": 1000, "analysisStatus": "failed", "analysisSummary": None}
    second = save(client, practice_env, started, failed)
    assert second.status_code == 201 and second.json()["ordinal"] == 2
    assert second.json()["analysisSummary"] is None
    session = client.get(started.headers["location"])
    assert (
        session.json()["attemptCount"] == 2 and session.json()["totalPracticeDurationMs"] == 11000
    )
    assert finish(client, practice_env, session).status_code == 200
    path = started.headers["location"] + "/attempts"
    assert client.get(path).json()["items"] == [first.json(), second.json()]
    page = client.get(path + "?page=2&pageSize=1").json()
    assert page["items"] == [second.json()] and page["page"]["totalItems"] == 2
    empty = client.get(path + "?page=100&pageSize=1").json()
    assert empty["items"] == [] and empty["page"]["totalPages"] == 2


@pytest.mark.parametrize(
    "field,value",
    [
        ("practiceDurationMs", 999),
        ("practiceDurationMs", 300001),
        ("practiceDurationMs", True),
        ("practiceDurationMs", "1000"),
        ("practiceDurationMs", 1000.0),
        ("analysisStatus", "cancelled"),
        ("analysisStatus", "pending"),
        ("analysisStatus", "failed"),
        ("analysisSummary", None),
        ("selfRating", "excellent"),
        ("score", 80),
        ("audio", "base64"),
        ("video", "base64"),
        ("landmarks", []),
    ],
)
def test_invalid_input_rejected_without_mutation(started, practice_env, client, field, value):
    body = deepcopy(BODY)
    body[field] = value
    response = save(client, practice_env, started, body)
    assert response.status_code == 422, response.text
    assert client.get(started.headers["location"]).json()["attemptCount"] == 0


@pytest.mark.parametrize(
    "case",
    [
        "extra_summary",
        "extra_card",
        "extra_graph",
        "cards_empty",
        "cards_six",
        "long_title",
        "long_message",
        "blank",
        "html",
        "control",
        "interval_small",
        "interval_large",
        "interval_bool",
        "levels_empty",
        "levels_601",
        "level_negative",
        "level_101",
        "level_float",
        "level_bool",
    ],
)
def test_summary_boundaries(started, practice_env, client, case):
    body = deepcopy(BODY)
    summary = body["analysisSummary"]
    card = summary["feedbackCards"][0]
    graph = summary["soundGraph"]
    if case == "extra_summary":
        summary["score"] = 80
    elif case == "extra_card":
        card["score"] = 80
    elif case == "extra_graph":
        graph["audio"] = "raw"
    elif case == "cards_empty":
        summary["feedbackCards"] = []
    elif case == "cards_six":
        summary["feedbackCards"] *= 6
    elif case == "long_title":
        card["title"] = "가" * 41
    elif case == "long_message":
        card["message"] = "가" * 201
    elif case == "blank":
        card["message"] = "   "
    elif case == "html":
        card["message"] = "<b>안내</b>"
    elif case == "control":
        card["message"] = "안내\x00"
    elif case == "interval_small":
        graph["intervalMs"] = 9
    elif case == "interval_large":
        graph["intervalMs"] = 1001
    elif case == "interval_bool":
        graph["intervalMs"] = True
    elif case == "levels_empty":
        graph["levels"] = []
    elif case == "levels_601":
        graph["levels"] = [0] * 601
    elif case == "level_negative":
        graph["levels"] = [-1]
    elif case == "level_101":
        graph["levels"] = [101]
    elif case == "level_float":
        graph["levels"] = [1.0]
    elif case == "level_bool":
        graph["levels"] = [True]
    assert save(client, practice_env, started, body).status_code == 422


def test_maximum_summary_and_normalization(started, practice_env, client):
    body = deepcopy(BODY)
    body["practiceDurationMs"] = 300000
    body["analysisSummary"]["feedbackCards"] = [
        {"title": "가" * 40, "message": "나" * 200} for _ in range(5)
    ]
    body["analysisSummary"]["soundGraph"] = {"intervalMs": 1000, "levels": [100] * 600}
    assert len(json.dumps(body, ensure_ascii=False).encode()) < 65536
    assert save(client, practice_env, started, body).status_code == 201
    body["analysisSummary"] = {
        "feedbackCards": [{"title": "  나무  ", "message": "  안내  "}],
        "soundGraph": None,
    }
    normalized = save(client, practice_env, started, body)
    assert normalized.json()["analysisSummary"]["feedbackCards"] == [
        {"title": "나무", "message": "안내"}
    ]
    oversized = client.post(started.headers["location"] + "/attempts", content=b"a" * 65537)
    assert oversized.status_code == 413


def test_missing_required_fields_and_query_rules(started, practice_env, client):
    for field in ("analysisSummary", "analysisStatus", "practiceDurationMs"):
        body = deepcopy(BODY)
        del body[field]
        assert save(client, practice_env, started, body).status_code == 422
    path = started.headers["location"] + "/attempts"
    for query in ("?page=0", "?page=1&page=1", "?pageSize=101", "?status=failed"):
        assert client.get(path + query).status_code == 422
    assert client.get(path + "/bad").status_code == 422
    assert client.get(path + "/" + str(uuid4())).status_code == 404
    assert client.post(path, json=BODY, headers=practice_env).status_code == 422
    assert client.post(path, json=BODY).status_code == 403


def test_ownership_and_parent_scoping(started, practice_env, client, auth_env):
    saved = save(client, practice_env, started)
    latest = client.get(started.headers["location"])
    finish(client, practice_env, latest)
    second = create(client, practice_env)
    wrong_parent = second.headers["location"] + "/attempts/" + saved.json()["id"]
    assert client.get(wrong_parent).status_code == 404
    with Session(get_engine()) as db, db.begin():
        other = User(
            email="other-attempt@example.com",
            password_hash="unused",
            display_name="다른 회원",
            email_verified=True,
        )
        db.add(other)
        db.flush()
        db.get(PracticeSession, started.json()["id"]).user_id = other.id
    assert client.get(saved.headers["location"]).status_code == 404
    assert client.get(started.headers["location"] + "/attempts").status_code == 404
    assert save(client, practice_env, started).status_code == 404


def test_expiry_and_24_hour_replay_boundary(started, practice_env, client, monkeypatch, auth_env):
    key = str(uuid4())
    saved = save(client, practice_env, started, key=key)
    with Session(get_engine()) as db:
        expiry = auth.utc(db.get(PracticeSession, started.json()["id"]).expires_at)
    monkeypatch.setattr(attempts, "database_now", lambda db: expiry)
    assert save(client, practice_env, started).json()["code"] == "SESSION_NOT_ACTIVE"
    assert client.get(saved.headers["location"]).status_code == 200
    # Cache is still valid: a delayed response can be replayed even after session expiry.
    assert save(client, practice_env, started, key=key).json() == saved.json()
    with Session(get_engine()) as db, db.begin():
        db.get(IdempotencyResult, (auth_env, key)).expires_at = database_now(db) - timedelta(
            seconds=1
        )
    assert save(client, practice_env, started, key=key).json()["code"] == "SESSION_NOT_ACTIVE"


def test_401_relogin_same_user_replays_success(started, practice_env, client):
    key = str(uuid4())
    saved = save(client, practice_env, started, key=key)
    with Session(get_engine()) as db, db.begin():
        db.get(AuthSession, auth.token_hash(client.cookies.get(auth.COOKIE))).expires_at = (
            auth.now() - timedelta(seconds=1)
        )
    assert save(client, practice_env, started, key=key).status_code == 401
    headers = {**practice_env, "X-CSRF-Token": sign_in(client).json()["csrfToken"]}
    replay = save(client, headers, started, key=key)
    assert replay.json() == saved.json() and replay.headers["idempotency-replayed"] == "true"


def test_failure_rolls_back_attempt_aggregate_and_cache(started, practice_env, client, monkeypatch):
    original = attempts.save_result

    def fail(*args, **kwargs):
        original(*args, **kwargs)
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "테스트 장애")

    monkeypatch.setattr(attempts, "save_result", fail)
    assert save(client, practice_env, started).status_code == 503
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(PracticeAttempt)) == 0
        row = db.get(PracticeSession, started.json()["id"])
        assert (row.attempt_count, row.total_practice_duration_ms, row.revision) == (0, 0, 1)
        assert db.scalar(select(func.count()).select_from(IdempotencyResult)) == 1


def test_key_conflicts_and_cancellation_is_not_saved(started, practice_env, client):
    key = str(uuid4())
    save(client, practice_env, started, key=key)
    changed = {**BODY, "practiceDurationMs": 2000}
    assert (
        save(client, practice_env, started, changed, key).json()["code"] == "IDEMPOTENCY_KEY_REUSED"
    )
    assert (
        finish(client, practice_env, client.get(started.headers["location"]), key=key).json()[
            "code"
        ]
        == "IDEMPOTENCY_KEY_REUSED"
    )
    assert (
        save(client, practice_env, started, {**BODY, "analysisStatus": "cancelled"}).status_code
        == 422
    )
    assert client.get(started.headers["location"]).json()["attemptCount"] == 1


def seed_99(session_id):
    with Session(get_engine()) as db, db.begin():
        time = database_now(db)
        db.add_all(
            [
                PracticeAttempt(
                    session_id=session_id,
                    ordinal=i,
                    practice_duration_ms=1000,
                    self_rating=None,
                    analysis_status="failed",
                    analysis_summary=None,
                    recorded_at=time,
                )
                for i in range(1, 100)
            ]
        )
        row = db.get(PracticeSession, session_id)
        row.attempt_count = 99
        row.total_practice_duration_ms = 99000
        row.revision = 100


def test_attempt_limit(started, practice_env, client):
    seed_99(started.json()["id"])
    key = str(uuid4())
    saved = save(client, practice_env, started, key=key)
    assert saved.status_code == 201 and saved.json()["ordinal"] == 100
    assert save(client, practice_env, started).json()["code"] == "ATTEMPT_LIMIT_REACHED"
    assert save(client, practice_env, started, key=key).json() == saved.json()


def test_success_contract(started, practice_env, client):
    spec = json.loads(
        (Path(__file__).resolve().parents[1] / "contracts/openapi.draft.json").read_text(
            encoding="utf-8"
        )
    )
    saved = save(client, practice_env, started)
    for response, name in [
        (saved, "PracticeAttemptOutput"),
        (client.get(saved.headers["location"]), "PracticeAttemptOutput"),
        (client.get(started.headers["location"] + "/attempts"), "PracticeAttemptList"),
    ]:
        Draft202012Validator(
            {"$ref": f"#/components/schemas/{name}", "components": spec["components"]}
        ).validate(response.json())


@pytest.mark.parametrize("same_key,at_limit", [(False, False), (True, False), (False, True)])
def test_postgresql_concurrent_saves(started, practice_env, client, same_key, at_limit):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row-lock test")
    if at_limit:
        seed_99(started.json()["id"])
    raw = client.cookies.get(auth.COOKIE)
    key = str(uuid4())

    def run(_):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return save(other, practice_env, started, key=key if same_key else None)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, range(2)))
    if same_key:
        assert all(r.status_code in (201, 409) for r in results)
        assert any(r.status_code == 201 for r in results)
        for r in results:
            if r.status_code == 409:
                assert r.json()["code"] == "IDEMPOTENCY_IN_PROGRESS"
        expected = 1
    elif at_limit:
        assert sorted(r.status_code for r in results) == [201, 409]
        assert (
            next(r for r in results if r.status_code == 409).json()["code"]
            == "ATTEMPT_LIMIT_REACHED"
        )
        expected = 100
    else:
        assert [r.status_code for r in results] == [201, 201]
        assert sorted(r.json()["ordinal"] for r in results) == [1, 2]
        expected = 2
    with Session(get_engine()) as db:
        row = db.get(PracticeSession, started.json()["id"])
        assert row.attempt_count == expected
        assert db.scalar(select(func.count()).select_from(PracticeAttempt)) == expected


@pytest.mark.parametrize("ending", ["complete", "abandon"])
def test_postgresql_attempt_vs_completion(started, practice_env, client, ending):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row-lock test")
    assert save(client, practice_env, started).status_code == 201
    latest = client.get(started.headers["location"])
    raw = client.cookies.get(auth.COOKIE)

    def run(action):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return (
                save(other, practice_env, started)
                if action == "save"
                else finish(other, practice_env, latest, ending)
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        saved, completed = list(pool.map(run, ["save", "complete"]))
    assert (saved.status_code, completed.status_code) in [(201, 412), (409, 200)]
    current = client.get(started.headers["location"])
    if saved.status_code == 201:
        assert current.json()["attemptCount"] == 2
        assert finish(client, practice_env, current, ending).status_code == 200
    else:
        assert saved.json()["code"] == "SESSION_NOT_ACTIVE"
        assert current.json()["attemptCount"] == 1
