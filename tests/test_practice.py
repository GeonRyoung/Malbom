import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.v1 import practice
from app.core import auth
from app.core.errors import ProblemError
from app.core.practice import database_now
from app.db.auth import User
from app.db.content import Content
from app.db.engine import get_engine
from app.db.practice import IdempotencyResult, PracticeSession
from app.db.seed import CONTENT_ID, SECOND_CONTENT_ID, seed_development
from app.main import create_app
from tests import test_auth
from tests.test_auth import ORIGIN, sign_in

auth_env = test_auth.auth_env
password_hash = test_auth.password_hash

PATH = "/api/v1/practice-sessions"


@pytest.fixture
def practice_env(auth_env, client):
    seed_development(get_engine())
    token = sign_in(client).json()["csrfToken"]
    return {"Origin": ORIGIN, "X-CSRF-Token": token}


def create(client, headers, *, key=None, content_id=CONTENT_ID, revision=1):
    return client.post(
        PATH,
        json={"contentId": content_id, "contentRevision": revision},
        headers={**headers, "Idempotency-Key": key or str(uuid4())},
    )


def finish(client, headers, created, action="abandon", *, key=None, tag=None):
    return client.post(
        f"{PATH}/{created.json()['id']}/{action}",
        headers={
            **headers,
            "Idempotency-Key": key or str(uuid4()),
            "If-Match": tag or created.headers["etag"],
        },
    )


def test_snapshot_replay_and_conflict(practice_env, client):
    key = str(uuid4())
    created = create(client, practice_env, key=key)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["content"]["contentId"] == CONTENT_ID
    assert body["status"] == "in_progress" and body["revision"] == 1
    assert body["attemptCount"] == body["totalPracticeDurationMs"] == 0
    assert body["finishedAt"] is None
    assert created.headers["location"] == f"{PATH}/{body['id']}"
    with Session(get_engine()) as db, db.begin():
        content = db.get(Content, CONTENT_ID)
        content.title = "수정된 콘텐츠"
        content.revision += 1
        content.status = "archived"
    replay = create(client, practice_env, key=key)
    assert replay.status_code == 201 and replay.json() == body
    assert replay.headers["idempotency-replayed"] == "true"
    assert replay.headers["x-request-id"] != created.headers["x-request-id"]
    assert client.get(created.headers["location"]).json() == body
    changed = create(client, practice_env, key=key, revision=2)
    assert changed.status_code == 409 and changed.json()["code"] == "IDEMPOTENCY_KEY_REUSED"
    conflict = create(client, practice_env, content_id=SECOND_CONTENT_ID)
    assert conflict.json()["code"] == "ACTIVE_SESSION_EXISTS"
    assert conflict.json()["resourceId"] == body["id"]


def test_complete_empty_abandon_and_replay(practice_env, client):
    created = create(client, practice_env)
    key = str(uuid4())
    empty = finish(client, practice_env, created, "complete", key=key)
    assert empty.status_code == 409 and empty.json()["code"] == "NO_ATTEMPTS"
    # A failed operation does not occupy the key.
    abandoned = finish(client, practice_env, created, key=key)
    assert abandoned.status_code == 200 and abandoned.json()["status"] == "abandoned"
    assert abandoned.json()["revision"] == 2
    repeated = finish(client, practice_env, created, key=key)
    assert repeated.json() == abandoned.json()
    assert repeated.headers["idempotency-replayed"] == "true"
    noop = finish(client, practice_env, abandoned)
    assert noop.json() == abandoned.json() and noop.headers["etag"] == abandoned.headers["etag"]
    assert (
        finish(client, practice_env, abandoned, "complete").json()["code"] == "SESSION_NOT_ACTIVE"
    )
    assert create(client, practice_env).status_code == 201


def test_complete_with_persisted_attempt_aggregate(practice_env, client):
    created = create(client, practice_env)
    # #11 owns the attempt API; simulate its committed aggregate to verify transition only.
    with Session(get_engine()) as db, db.begin():
        row = db.get(PracticeSession, created.json()["id"])
        row.attempt_count = 1
        row.total_practice_duration_ms = 2000
        row.revision += 1
    assert finish(client, practice_env, created, "complete").status_code == 412
    latest = client.get(created.headers["location"])
    completed = finish(client, practice_env, latest, "complete")
    assert completed.status_code == 200 and completed.json()["revision"] == 3
    assert finish(client, practice_env, completed, "complete").json() == completed.json()
    assert finish(client, practice_env, completed).json()["code"] == "SESSION_NOT_ACTIVE"


def test_expiry_read_only_boundary_filter_and_cleanup(practice_env, client, monkeypatch):
    created = create(client, practice_env)
    with Session(get_engine()) as db:
        row = db.get(PracticeSession, created.json()["id"])
        expiry = auth.utc(row.expires_at)
    monkeypatch.setattr(practice, "database_now", lambda db: expiry)
    expired = client.get(created.headers["location"])
    assert expired.json()["status"] == "expired"
    assert expired.json()["finishedAt"] == expired.json()["expiresAt"]
    assert expired.json()["revision"] == 1 and expired.headers["etag"] != created.headers["etag"]
    assert client.get(PATH + "?status=in_progress").json()["page"]["totalItems"] == 0
    assert client.get(PATH + "?status=expired").json()["page"]["totalItems"] == 1
    assert finish(client, practice_env, expired).json()["code"] == "SESSION_NOT_ACTIVE"
    with Session(get_engine()) as db:
        row = db.get(PracticeSession, created.json()["id"])
        assert row.status == "in_progress" and row.revision == 1 and row.finished_at is None
    assert create(client, practice_env).status_code == 201
    after = client.get(created.headers["location"])
    assert after.json() == expired.json() and after.headers["etag"] == expired.headers["etag"]


def test_finished_state_survives_expiry(practice_env, client, monkeypatch):
    abandoned = finish(client, practice_env, create(client, practice_env))
    with Session(get_engine()) as db:
        expiry = auth.utc(db.get(PracticeSession, abandoned.json()["id"]).expires_at)
    monkeypatch.setattr(practice, "database_now", lambda db: expiry + timedelta(days=1))
    assert client.get(f"{PATH}/{abandoned.json()['id']}").json() == abandoned.json()


def test_policy_revision_visibility_and_ownership(practice_env, client, auth_env):
    assert create(client, practice_env, revision=99).json()["code"] == "CONTENT_REVISION_MISMATCH"
    assert create(client, practice_env, content_id=str(uuid4())).status_code == 404
    with Session(get_engine()) as db, db.begin():
        db.get(User, auth_env).terms_version = "old"
    blocked = create(client, practice_env)
    assert blocked.status_code == 403 and blocked.json()["code"] == "POLICY_CONSENT_REQUIRED"
    with Session(get_engine()) as db, db.begin():
        db.get(User, auth_env).terms_version = "test-terms-1"
    created = create(client, practice_env)
    with Session(get_engine()) as db, db.begin():
        other = User(
            email="other@practice.example",
            password_hash="unused",
            display_name="다른 회원",
            email_verified=True,
        )
        db.add(other)
        db.flush()
        db.get(PracticeSession, created.json()["id"]).user_id = other.id
    assert client.get(created.headers["location"]).status_code == 404
    assert finish(client, practice_env, created).status_code == 404
    assert client.get(PATH).json()["items"] == []


@pytest.mark.parametrize(
    "query",
    [
        "page=0",
        "pageSize=101",
        "page=1&page=1",
        "status=bad",
        "contentId=bad",
        "createdFrom=2026-02-30T00:00:00Z",
        "createdFrom=2026-01-01T00:00:00+00:00",
        "bad=1",
    ],
)
def test_query_validation(practice_env, client, query):
    assert client.get(PATH + "?" + query).status_code == 422


def test_history_order_pagination_and_date_bounds(practice_env, client):
    a = create(client, practice_env)
    finish(client, practice_env, a)
    b = create(client, practice_env, content_id=SECOND_CONTENT_ID)
    result = client.get(PATH + "?pageSize=1").json()
    assert result["items"][0]["id"] == b.json()["id"]
    assert result["page"] == {"page": 1, "pageSize": 1, "totalItems": 2, "totalPages": 2}
    empty = client.get(PATH + "?page=5&pageSize=1").json()
    assert empty["items"] == [] and empty["page"]["totalItems"] == 2
    assert (
        client.get(PATH, params={"contentId": CONTENT_ID}).json()["items"][0]["id"]
        == a.json()["id"]
    )
    date = b.json()["createdAt"]
    assert client.get(PATH, params={"createdFrom": date}).json()["page"]["totalItems"] == 1
    assert client.get(PATH, params={"createdTo": date}).json()["page"]["totalItems"] == 1
    assert (
        client.get(PATH, params={"createdFrom": date, "createdTo": date}).json()["code"]
        == "DATE_RANGE_INVALID"
    )


@pytest.mark.parametrize(
    "tag,status", [(None, 428), ("*", 400), ('W/"x"', 400), ('"a", "b"', 400), ('"old"', 412)]
)
def test_preconditions(practice_env, client, tag, status):
    created = create(client, practice_env)
    headers = {**practice_env, "Idempotency-Key": str(uuid4())}
    if tag is not None:
        headers["If-Match"] = tag
    assert (
        client.post(created.headers["location"] + "/abandon", headers=headers).status_code == status
    )


def test_request_guards(practice_env, client):
    assert client.post(PATH, json={}).status_code == 403
    assert client.post(PATH, json={}, headers=practice_env).status_code == 422
    headers = {**practice_env, "Idempotency-Key": str(uuid4())}
    for body in (
        {},
        {"contentId": CONTENT_ID, "contentRevision": True},
        {"contentId": CONTENT_ID, "contentRevision": 1, "score": 10},
    ):
        assert client.post(PATH, json=body, headers=headers).status_code == 422
    assert client.post(PATH + "?bad=1", json={}, headers=headers).status_code == 422
    assert client.get(PATH + "/bad").status_code == 422
    created = create(client, practice_env)
    assert (
        client.post(created.headers["location"] + "/abandon", json={}, headers=headers).status_code
        == 400
    )
    with TestClient(create_app()) as anonymous:
        assert anonymous.get(PATH).status_code == 401
        assert anonymous.post(PATH, json={}).status_code == 401


def test_idempotency_expiry_and_user_scope(practice_env, client, auth_env):
    key = str(uuid4())
    created = create(client, practice_env, key=key)
    finish(client, practice_env, created)
    assert create(client, practice_env, key=key).json() == created.json()
    with Session(get_engine()) as db, db.begin():
        db.get(IdempotencyResult, (auth_env, key)).expires_at = database_now(db) - timedelta(
            seconds=1
        )
    fresh = create(client, practice_env, key=key)
    assert fresh.status_code == 201 and fresh.json()["id"] != created.json()["id"]


def test_success_response_contract(practice_env, client):
    spec = json.loads(
        (Path(__file__).resolve().parents[1] / "contracts/openapi.draft.json").read_text(
            encoding="utf-8"
        )
    )
    created = create(client, practice_env)
    for response, name in [
        (created, "PracticeSessionOutput"),
        (client.get(created.headers["location"]), "PracticeSessionOutput"),
        (client.get(PATH), "PracticeSessionList"),
        (finish(client, practice_env, created), "PracticeSessionOutput"),
    ]:
        Draft202012Validator(
            {"$ref": f"#/components/schemas/{name}", "components": spec["components"]}
        ).validate(response.json())


def test_postgresql_concurrent_create(practice_env, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row-lock integration test")
    raw = client.cookies.get(auth.COOKIE)

    def run(_):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return create(other, practice_env)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(run, range(2)))
    assert sorted(r.status_code for r in responses) == [201, 409]
    assert (
        next(r for r in responses if r.status_code == 409).json()["code"] == "ACTIVE_SESSION_EXISTS"
    )
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(PracticeSession)) == 1


def test_postgresql_inflight_key_and_rollback(practice_env, client, auth_env):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL advisory-lock integration test")
    key = str(uuid4())
    lock_key = int.from_bytes(
        hashlib.sha256(f"idem:{auth_env}:{key}".encode()).digest()[:8], signed=True
    )
    with Session(get_engine()) as db, db.begin():
        assert db.scalar(select(func.pg_try_advisory_xact_lock(lock_key)))
        response = create(client, practice_env, key=key)
        assert response.status_code == 409 and response.json()["code"] == "IDEMPOTENCY_IN_PROGRESS"
        assert response.headers["retry-after"] == "1"
    assert create(client, practice_env, key=key).status_code == 201


def test_postgresql_finish_race(practice_env, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row-lock integration test")
    created = create(client, practice_env)
    with Session(get_engine()) as db, db.begin():
        db.get(PracticeSession, created.json()["id"]).attempt_count = 1
    raw = client.cookies.get(auth.COOKIE)

    def run(action):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return finish(other, practice_env, created, action)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(run, ["complete", "abandon"]))
    assert sorted(r.status_code for r in responses) == [200, 412]
    assert client.get(created.headers["location"]).json()["revision"] == 2


def test_failed_response_storage_rolls_back_business_write(practice_env, client, monkeypatch):
    key = str(uuid4())
    original = practice.save_result

    def fail(*args, **kwargs):
        original(*args, **kwargs)
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "테스트 장애")

    monkeypatch.setattr(practice, "save_result", fail)
    assert create(client, practice_env, key=key).status_code == 503
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(PracticeSession)) == 0
        assert db.scalar(select(func.count()).select_from(IdempotencyResult)) == 0
    monkeypatch.setattr(practice, "save_result", original)
    assert create(client, practice_env, key=key).status_code == 201


def test_key_scope_canonical_body_and_ownership_recheck(practice_env, client):
    key = str(uuid4())
    first = create(client, practice_env, key=key)
    reverse = client.post(
        PATH,
        json={"contentRevision": 1, "contentId": CONTENT_ID},
        headers={**practice_env, "Idempotency-Key": key},
    )
    assert reverse.json() == first.json() and reverse.headers["idempotency-replayed"] == "true"
    with Session(get_engine()) as db, db.begin():
        user = User(
            email="second@practice.example",
            password_hash="unused",
            display_name="두번째 회원",
            email_verified=True,
            terms_version="test-terms-1",
            privacy_version="test-privacy-1",
        )
        db.add(user)
        db.flush()
        raw, _ = auth.new_session(db, user.id)
        other_id = user.id
    with TestClient(create_app()) as other:
        other.cookies.set(auth.COOKIE, raw)
        headers = {"Origin": ORIGIN, "X-CSRF-Token": auth.csrf_token(raw)}
        second = create(other, headers, key=key)
        assert second.status_code == 201 and second.json()["id"] != first.json()["id"]
        assert other.get(first.headers["location"]).status_code == 404
    with Session(get_engine()) as db, db.begin():
        # Replay also checks ownership; the cached successful body cannot bypass it.
        row = db.get(PracticeSession, first.json()["id"])
        row.status = "abandoned"
        row.user_id = other_id
    assert create(client, practice_env, key=key).status_code == 404


def test_duplicate_headers_and_error_precedence(practice_env, client):
    created = create(client, practice_env)
    path = created.headers["location"] + "/abandon"
    headers = list(practice_env.items()) + [("Idempotency-Key", str(uuid4()))]
    assert client.post(path + "?bad=1", headers=headers).status_code == 428
    tags = [("If-Match", created.headers["etag"])] * 2
    assert client.post(path, headers=headers + tags).status_code == 400
    assert (
        client.post(
            PATH, json={}, headers=headers + [("Idempotency-Key", str(uuid4()))]
        ).status_code
        == 422
    )


def test_practice_write_rate_limit(practice_env, client, monkeypatch):
    fixed = auth.now()
    monkeypatch.setattr(auth, "now", lambda: fixed)
    # Header validation failures count against the same shared write budget.
    for _ in range(60):
        assert client.post(PATH, json={}, headers=practice_env).status_code == 422
    response = create(client, practice_env)
    assert response.status_code == 429 and int(response.headers["retry-after"]) >= 1


def test_postgresql_same_key_concurrent_replay(practice_env, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL concurrent idempotency integration test")
    raw = client.cookies.get(auth.COOKIE)
    key = str(uuid4())

    def run(_):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return create(other, practice_env, key=key)

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(run, range(2)))
    assert any(r.status_code == 201 for r in responses)
    for response in responses:
        assert response.status_code in (201, 409)
        if response.status_code == 409:
            assert response.json()["code"] == "IDEMPOTENCY_IN_PROGRESS"
    replay = create(client, practice_env, key=key)
    assert replay.status_code == 201 and replay.headers["idempotency-replayed"] == "true"
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(PracticeSession)) == 1
        assert db.scalar(select(func.count()).select_from(IdempotencyResult)) == 1


@pytest.mark.parametrize(
    "target,text,kind",
    [
        ({"catalogKey": "pul"}, "풀", "word"),
        ({"customText": "오늘은 날씨가 좋아요."}, "오늘은 날씨가 좋아요.", "sentence"),
    ],
)
def test_selected_target_snapshot_and_restart(practice_env, client, target, text, kind):
    headers = {**practice_env, "Idempotency-Key": str(uuid4())}
    created = client.post(PATH, json=target, headers=headers)
    assert created.status_code == 201, created.text
    snapshot = created.json()["content"]
    assert (snapshot["practiceText"], snapshot["kind"]) == (text, kind)
    assert client.post(PATH, json=target, headers=headers).json() == created.json()
    assert finish(client, practice_env, created).status_code == 200
    restarted = create(client, practice_env, content_id=snapshot["contentId"])
    assert restarted.json()["content"] == snapshot
    assert all(
        item["practiceText"] != text for item in client.get("/api/v1/contents").json()["items"]
    )


@pytest.mark.parametrize("text", ["", "   ", "안녕123", "!", "가" * 81])
def test_invalid_free_sentence(practice_env, client, text):
    response = client.post(
        PATH, json={"customText": text}, headers={**practice_env, "Idempotency-Key": str(uuid4())}
    )
    assert response.status_code == 422


def test_public_practice_catalog_uses_assignable_keys(client):
    from app.api.v1.practice import catalog

    response = client.get("/api/v1/practice-catalog")
    assert response.status_code == 200
    published = response.json()
    assert [w["id"] for w in published["words"]] == list(catalog())
    groups = {group["id"] for group in published["categories"]}
    assert all(w["category"] in groups for w in published["words"])
    assert next(w for w in published["words"] if w["id"] == "gogi")["text"] == "고기"
