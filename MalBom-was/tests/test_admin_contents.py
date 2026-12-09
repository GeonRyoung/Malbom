import hashlib
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import pytest
from alembic import command
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.v1 import admin_contents
from app.core import auth
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.db.auth import User
from app.db.content import Content
from app.db.engine import get_engine
from app.db.practice import IdempotencyResult
from app.db.readiness import make_alembic_config
from app.db.seed import CATEGORY_ID, CONTENT_ID, seed_development
from app.main import create_app
from tests import test_auth, test_practice
from tests.test_contract import SPEC

auth_env = test_auth.auth_env
password_hash = test_auth.password_hash
PATH = "/api/v1/admin/contents"
GUIDE = [{"order": 1, "instruction": "따라 해 보세요", "image": None}]


def payload(**changes):
    return {
        **dict(
            categoryId=CATEGORY_ID,
            kind="word",
            difficulty="beginner",
            title="초안 제목",
            practiceText="사과",
            pronunciationText=None,
            summary="연습 안내",
            estimatedSeconds=30,
            sortOrder=100,
            guideSteps=GUIDE,
        ),
        **changes,
    }


@pytest.fixture
def admin(auth_env, client, monkeypatch):
    seed_development(get_engine())
    monkeypatch.setenv("CONTENT_IMAGE_HOSTS", "assets.example.test")
    get_settings.cache_clear()
    with Session(get_engine()) as db, db.begin():
        db.get(User, auth_env).role = "content_admin"
    token = test_auth.sign_in(client).json()["csrfToken"]
    return {"Origin": test_auth.ORIGIN, "X-CSRF-Token": token}


def create(client, headers, body=None, key=None):
    return client.post(
        PATH,
        json=payload() if body is None else body,
        headers={**headers, "Idempotency-Key": key or str(uuid4())},
    )


def mutate(client, headers, previous, action=None, body=None, tag=None):
    path = PATH + "/" + previous.json()["id"]
    options = {"headers": {**headers, "If-Match": tag or previous.headers["etag"]}}
    if action:
        return client.post(path + "/" + action, **options)
    return client.patch(path, json=body, **options)


def test_lifecycle_replay_noop_and_snapshot(admin, client):
    key = str(uuid4())
    created = create(client, admin, key=key)
    assert created.status_code == 201, created.text
    data = created.json()
    schema = {"$ref": "#/components/schemas/AdminContent", "components": SPEC["components"]}
    Draft202012Validator(schema).validate(data)
    assert data["status"] == "draft" and data["revision"] == 1
    path = created.headers["location"]
    public = "/api/v1/contents/" + data["id"]
    assert client.get(public).status_code == 404
    assert client.get(path).json() == data
    published = mutate(client, admin, created, "publish")
    assert published.status_code == 200, published.text
    assert published.json()["status"] == "published" and published.json()["revision"] == 2
    assert mutate(client, admin, published, "publish").json() == published.json()
    started = test_practice.create(client, admin, content_id=data["id"], revision=2)
    assert started.status_code == 201, started.text
    snapshot = started.json()["content"]
    changed = mutate(client, admin, published, body={"title": "  바뀐 제목  "})
    assert changed.status_code == 200 and changed.json()["title"] == "바뀐 제목"
    assert client.get(public).json()["revision"] == 3
    noop = mutate(client, admin, changed, body={"title": "바뀐 제목"})
    assert noop.json() == changed.json() and noop.headers["etag"] == changed.headers["etag"]
    archived = mutate(client, admin, changed, "archive")
    assert archived.status_code == 200 and archived.json()["status"] == "archived"
    assert mutate(client, admin, archived, "archive").json() == archived.json()
    assert mutate(client, admin, archived, "publish").json()["code"] == "CONTENT_ARCHIVED"
    assert mutate(client, admin, archived, body={"title": "cannot edit"}).status_code == 409
    assert client.get(public).status_code == 404
    assert test_practice.create(client, admin, content_id=data["id"], revision=4).status_code == 404
    assert client.get(started.headers["location"]).json()["content"] == snapshot
    replay = create(client, admin, key=key)
    assert replay.status_code == 201 and replay.json() == data
    assert replay.headers["idempotency-replayed"] == "true"
    assert (
        create(client, admin, payload(title="different"), key).json()["code"]
        == "IDEMPOTENCY_KEY_REUSED"
    )


def test_incomplete_publish_and_failed_update_preserve_state(admin, client):
    draft = create(client, admin, payload(guideSteps=[]))
    assert draft.status_code == 201
    assert mutate(client, admin, draft, "publish").json()["code"] == "CONTENT_NOT_PUBLISHABLE"
    edited = mutate(client, admin, draft, body={"guideSteps": GUIDE})
    published = mutate(client, admin, edited, "publish")
    assert published.status_code == 200
    assert mutate(client, admin, published, body={"guideSteps": []}).status_code == 409
    assert client.get(draft.headers["location"]).json() == published.json()
    assert (
        mutate(client, admin, published, body={"categoryId": str(uuid4())}).json()["code"]
        == "CATEGORY_NOT_FOUND"
    )


@pytest.mark.parametrize(
    "change",
    [
        {"status": "published"},
        {"revision": 4},
        {"id": str(uuid4())},
        {"title": None},
        {"estimatedSeconds": True},
        {"estimatedSeconds": "30"},
        {"title": "  "},
        {"title": "<b>text</b>"},
        {"title": "x" * 81},
        {"guideSteps": None},
        {"guideSteps": [{"order": True, "instruction": "test", "image": None}]},
        {"guideSteps": [{"order": 1, "instruction": "test", "image": None, "extra": 1}]},
    ],
)
def test_strict_inputs(admin, client, change):
    assert create(client, admin, payload(**change)).status_code == 422


def test_patch_missing_null_and_guide_order(admin, client):
    created = create(client, admin)
    for body in ({}, {"title": None}, {"guideSteps": None}):
        assert mutate(client, admin, created, body=body).status_code == 422
    assert mutate(client, admin, created, body={"pronunciationText": None}).status_code == 200
    for steps in ([{**GUIDE[0], "order": 2}], GUIDE * 2):
        response = create(client, admin, payload(guideSteps=steps))
        assert response.status_code == 422 and response.json()["code"] == "GUIDE_ORDER_INVALID"


@pytest.mark.parametrize(
    "url",
    [
        "http://assets.example.test/a.png",
        "https://evil.example/a.png",
        "https://assets.example.test.evil/a.png",
        "https://assets.example.test@evil.example/a.png",
        "https://user@assets.example.test/a.png",
        "https://assets.example.test:444/a.png",
        "https://assets.example.test/a.png#fragment",
        "https://assets.example.test/\nimage.png",
        "https://assets.example.test\\@evil.example/a.png",
    ],
)
def test_unapproved_image_urls(admin, client, url):
    response = create(
        client, admin, payload(guideSteps=[{**GUIDE[0], "image": {"url": url, "altText": "설명"}}])
    )
    assert response.status_code == 422 and response.json()["code"] == "IMAGE_URL_NOT_ALLOWED"


def test_allowed_image_and_publish_rechecks_allowlist(admin, client, monkeypatch):
    body = payload(
        guideSteps=[
            {
                **GUIDE[0],
                "image": {"url": "https://assets.example.test/a.png", "altText": "  그림 설명  "},
            }
        ]
    )
    created = create(client, admin, body)
    assert created.status_code == 201
    assert created.json()["guideSteps"][0]["image"]["altText"] == "그림 설명"
    monkeypatch.setenv("CONTENT_IMAGE_HOSTS", "")
    get_settings.cache_clear()
    assert mutate(client, admin, created, "publish").status_code == 409


def test_member_forbidden_even_for_invalid_admin_input(auth_env, client):
    token = test_auth.sign_in(client).json()["csrfToken"]
    headers = {"Origin": test_auth.ORIGIN, "X-CSRF-Token": token}
    assert client.get(PATH).status_code == 403
    assert create(client, headers, {}).status_code == 403
    assert client.patch(PATH + "/bad", json={}, headers=headers).status_code == 403
    client.cookies.clear()
    assert client.get(PATH).status_code == 401


def test_admin_cannot_read_foreign_practice(admin, client, auth_env):
    with Session(get_engine()) as db, db.begin():
        other = User(
            email="other-admin-test@example.com",
            password_hash=db.get(User, auth_env).password_hash,
            display_name="Other",
            email_verified=True,
            terms_version="test-terms-1",
            privacy_version="test-privacy-1",
        )
        db.add(other)
    with TestClient(create_app()) as device:
        token = test_auth.sign_in(device, email="other-admin-test@example.com").json()["csrfToken"]
        session = test_practice.create(device, {"Origin": test_auth.ORIGIN, "X-CSRF-Token": token})
        assert session.status_code == 201
    assert client.get(session.headers["location"]).status_code == 404


def test_filters_pagination_and_literal_search(admin, client):
    a = create(client, admin, payload(title="Literal %_", sortOrder=5))
    b = create(client, admin, payload(title="Other", sortOrder=6))
    assert a.status_code == b.status_code == 201
    page = client.get(PATH, params={"status": "draft", "categoryId": CATEGORY_ID, "q": "%_"})
    assert page.status_code == 200 and [x["id"] for x in page.json()["items"]] == [a.json()["id"]]
    page = client.get(PATH, params={"status": "draft", "pageSize": 1, "page": 3})
    assert page.json()["items"] == [] and page.json()["page"]["totalItems"] == 2
    assert client.get(PATH + "?status=draft&status=draft").status_code == 422


def test_etag_and_no_body_rules(admin, client):
    created = create(client, admin)
    path = created.headers["location"]
    assert client.patch(path, json={"title": "other"}, headers=admin).status_code == 428
    assert client.post(path + "/publish", json={}, headers=admin).status_code == 400
    assert mutate(client, admin, created, "publish", tag='"stale"').status_code == 412
    updated = mutate(client, admin, created, body={"title": "changed"})
    assert updated.status_code == 200
    assert mutate(client, admin, created, body={"title": "changed"}).status_code == 412


def test_shared_key_namespace_and_expiry(admin, client, auth_env):
    key = str(uuid4())
    created = create(client, admin, key=key)
    assert test_practice.create(client, admin, key=key).json()["code"] == "IDEMPOTENCY_KEY_REUSED"
    other = str(uuid4())
    assert test_practice.create(client, admin, key=other).status_code == 201
    assert create(client, admin, key=other).json()["code"] == "IDEMPOTENCY_KEY_REUSED"
    with Session(get_engine()) as db, db.begin():
        db.get(IdempotencyResult, (auth_env, key)).expires_at = auth.now() - timedelta(seconds=1)
    fresh = create(client, admin, key=key)
    assert fresh.status_code == 201 and fresh.json()["id"] != created.json()["id"]


def test_create_rollback_and_revoked_role_replay(admin, client, auth_env, monkeypatch):
    original = admin_contents.save_result

    def fail(*args, **kwargs):
        original(*args, **kwargs)
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "test rollback")

    key = str(uuid4())
    monkeypatch.setattr(admin_contents, "save_result", fail)
    assert create(client, admin, key=key).status_code == 503
    with Session(get_engine()) as db:
        assert db.get(IdempotencyResult, (auth_env, key)) is None
        assert (
            db.scalar(select(func.count()).select_from(Content).where(Content.status == "draft"))
            == 0
        )
    monkeypatch.setattr(admin_contents, "save_result", original)
    assert create(client, admin, key=key).status_code == 201
    with Session(get_engine()) as db, db.begin():
        db.get(User, auth_env).role = "member"
    assert create(client, admin, key=key).status_code == 403


def test_postgresql_same_key_inflight(admin, client, auth_env):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL advisory locks")
    key = str(uuid4())
    lock = int.from_bytes(
        hashlib.sha256(f"idem:{auth_env}:{key}".encode()).digest()[:8], signed=True
    )
    with Session(get_engine()) as db, db.begin():
        assert db.scalar(select(func.pg_try_advisory_xact_lock(lock)))
        result = create(client, admin, key=key)
        assert result.status_code == 409 and result.json()["code"] == "IDEMPOTENCY_IN_PROGRESS"
    assert create(client, admin, key=key).status_code == 201


@pytest.mark.parametrize("action", ["patch", "archive"])
def test_postgresql_snapshot_races(admin, client, action, auth_env):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row locks")
    initial = client.get(PATH + "/" + CONTENT_ID)
    raw = client.cookies.get(auth.COOKIE)
    with Session(get_engine()) as db, db.begin():
        db.add(
            User(
                email="snapshot-race@example.com",
                password_hash=db.get(User, auth_env).password_hash,
                display_name="Snapshot race",
                email_verified=True,
                terms_version="test-terms-1",
                privacy_version="test-privacy-1",
            )
        )
    with TestClient(create_app()) as device:
        login = test_auth.sign_in(device, email="snapshot-race@example.com")
        assert login.status_code == 200
        member_raw = device.cookies.get(auth.COOKIE)
        member_headers = {"Origin": test_auth.ORIGIN, "X-CSRF-Token": login.json()["csrfToken"]}

    def run(which):
        with TestClient(create_app()) as device:
            device.cookies.set(auth.COOKIE, member_raw if which == "start" else raw)
            if which == "start":
                return test_practice.create(device, member_headers)
            return mutate(
                device,
                admin,
                initial,
                "archive" if action == "archive" else None,
                body={"title": "Racing update"} if action == "patch" else None,
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(run, "start")
        b = pool.submit(run, "edit")
        started, changed = a.result(timeout=30), b.result(timeout=30)
    assert changed.status_code == 200
    assert started.status_code in ((201, 404) if action == "archive" else (201, 409))
    if started.status_code == 201:
        assert started.json()["content"]["contentRevision"] == initial.json()["revision"]
        assert started.json()["content"]["title"] == initial.json()["title"]


def test_postgresql_stale_update_race(admin, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row locks")
    initial = create(client, admin)
    raw = client.cookies.get(auth.COOKIE)

    def run(title):
        with TestClient(create_app()) as device:
            device.cookies.set(auth.COOKIE, raw)
            return mutate(device, admin, initial, body={"title": title})

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, ["First", "Second"]))
    assert sorted(r.status_code for r in results) == [200, 412]


def test_migration_preserves_session_cache_and_content(admin, client, auth_env):
    content_key, session_key = str(uuid4()), str(uuid4())
    content = create(client, admin, key=content_key)
    session = test_practice.create(client, admin, key=session_key)
    assert content.status_code == session.status_code == 201
    config = make_alembic_config()
    command.downgrade(config, "0008")
    with Session(get_engine()) as db:
        rows = db.execute(text("SELECT key, resource_id FROM idempotency_results")).all()
        assert rows == [(session_key, session.json()["id"])]
        assert db.get(Content, content.json()["id"]) is not None
    command.upgrade(config, "head")
    with Session(get_engine()) as db:
        saved = db.get(IdempotencyResult, (auth_env, session_key))
        assert saved.resource_id == session.json()["id"] and saved.content_id is None
    replay = test_practice.create(client, admin, key=session_key)
    assert replay.status_code == 201 and replay.json() == session.json()
    assert create(client, admin).status_code == 201
