from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import mail_worker
from app.api.v1 import account_deletion
from app.core import auth, signup
from app.core.errors import ProblemError
from app.db.attempt import PracticeAttempt
from app.db.auth import AuthSession, PasswordFailure, User
from app.db.content import Category, Content
from app.db.engine import get_engine
from app.db.practice import IdempotencyResult, PracticeSession
from app.db.registration import ActionToken, MailJob, PolicyConsent, SignupAddress
from app.db.seed import CONTENT_ID, seed_development
from app.main import create_app
from tests import test_password_change, test_password_reset
from tests.test_auth import ORIGIN, sign_in
from tests.test_registration import EMAIL, PASSWORD, register

account = test_password_reset.account
signup_env = test_password_reset.signup_env
logged = test_password_change.logged
PATH = "/api/v1/users/me/deletion"
OWNED = (
    User,
    AuthSession,
    PasswordFailure,
    PolicyConsent,
    ActionToken,
    MailJob,
    PracticeSession,
    IdempotencyResult,
)


def headers(client):
    return {"Origin": ORIGIN, "X-CSRF-Token": auth.csrf_token(client.cookies.get(auth.COOKIE))}


def remove(client, password=PASSWORD):
    return client.post(
        PATH, json={"currentPassword": password, "confirmation": "DELETE"}, headers=headers(client)
    )


def attempt(client, session_path):
    return client.post(
        session_path + "/attempts",
        json={
            "practiceDurationMs": 1500,
            "analysisStatus": "succeeded",
            "analysisSummary": {
                "feedbackCards": [{"title": "Fixture", "message": "Synthetic summary"}],
                "soundGraph": None,
            },
        },
        headers={**headers(client), "Idempotency-Key": str(uuid4())},
    )


@pytest.fixture
def populated(logged, client):
    seed_development(get_engine())
    started = client.post(
        "/api/v1/practice-sessions",
        json={"contentId": CONTENT_ID, "contentRevision": 1},
        headers={**headers(client), "Idempotency-Key": str(uuid4())},
    )
    assert started.status_code == 201
    path = started.headers["location"]
    saved = attempt(client, path)
    assert saved.status_code == 201
    with Session(get_engine()) as db, db.begin():
        db.add(
            PolicyConsent(
                user_id=logged,
                terms_version="test-terms-1",
                privacy_version="test-privacy-1",
                accepted_at=auth.now(),
            )
        )
    assert test_password_change.change(client, current="incorrect").status_code == 403
    token = test_password_reset.issue(client)
    return logged, path, saved.headers["location"], token


def assert_deleted(user_id):
    with Session(get_engine()) as db:
        for model in OWNED:
            column = model.id if model is User else model.user_id
            assert db.scalars(select(model).where(column == user_id)).all() == [], model.__name__


def test_deletes_all_personal_rows_and_revokes_all_devices(populated, client):
    user_id, path, attempt_path, token = populated
    public = client.get("/api/v1/contents").json()
    categories = client.get("/api/v1/content-categories").json()
    with TestClient(create_app()) as other:
        assert sign_in(other, email=EMAIL, password=PASSWORD).status_code == 200
        result = remove(client)
        assert result.status_code == 204 and result.content == b""
        assert "Max-Age=0" in result.headers["set-cookie"]
        assert auth.COOKIE not in client.cookies
        for route in ["/api/v1/users/me", path, attempt_path, "/api/v1/practice-sessions"]:
            assert other.get(route).status_code == 401
    assert_deleted(user_id)
    with Session(get_engine()) as db:
        assert db.scalars(select(PracticeAttempt)).all() == []
        assert db.get(SignupAddress, signup.address_key(EMAIL)) is None
    assert client.get("/api/v1/contents").json() == public
    assert client.get("/api/v1/content-categories").json() == categories
    assert test_password_reset.confirm(client, token).status_code == 400
    assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 401
    assert (
        client.post(PATH, json={"currentPassword": PASSWORD, "confirmation": "DELETE"}).status_code
        == 401
    )


def test_other_account_and_public_content_are_untouched(populated, client):
    with Session(get_engine()) as db, db.begin():
        user = User(
            email="other@example.com",
            password_hash=db.get(User, populated[0]).password_hash,
            display_name="Other",
            email_verified=True,
            terms_version="test-terms-1",
            privacy_version="test-privacy-1",
        )
        db.add(user)
        db.flush()
        other_id = user.id
    with TestClient(create_app()) as other:
        assert sign_in(other, email="other@example.com", password=PASSWORD).status_code == 200
        started = other.post(
            "/api/v1/practice-sessions",
            json={"contentId": CONTENT_ID, "contentRevision": 1},
            headers={**headers(other), "Idempotency-Key": str(uuid4())},
        )
        saved = attempt(other, started.headers["location"])
        assert saved.status_code == 201
        assert remove(client).status_code == 204
        assert other.get("/api/v1/users/me").json()["id"] == other_id
        assert other.get(saved.headers["location"]).json() == saved.json()
    with Session(get_engine()) as db:
        assert db.get(Content, CONTENT_ID) is not None
        assert db.scalars(select(Category)).all()


@pytest.mark.parametrize(
    "body",
    [
        {"currentPassword": PASSWORD},
        {"currentPassword": PASSWORD, "confirmation": "delete"},
        {"currentPassword": PASSWORD, "confirmation": True},
        {"currentPassword": None, "confirmation": "DELETE"},
        {"currentPassword": PASSWORD, "confirmation": "DELETE", "userId": str(uuid4())},
    ],
)
def test_strict_confirmation_and_no_target_id(logged, client, body):
    assert client.post(PATH, json=body, headers=headers(client)).status_code == 422
    with Session(get_engine()) as db:
        assert db.get(User, logged) is not None
        assert db.get(PasswordFailure, logged) is None


def test_auth_csrf_and_query_guards(logged, client):
    body = {"currentPassword": PASSWORD, "confirmation": "DELETE"}
    assert client.post(PATH, json=body).status_code == 403
    assert client.post(PATH + "?extra=1", json=body, headers=headers(client)).status_code == 422
    with TestClient(create_app()) as anonymous:
        assert anonymous.post(PATH, json=body).status_code == 401


def test_password_failure_budget_shared_with_change(logged, client, monkeypatch):
    for _ in range(3):
        assert test_password_change.change(client, current="incorrect").status_code == 403
    for _ in range(2):
        result = remove(client, password="incorrect")
        assert result.status_code == 403 and result.json()["code"] == "CURRENT_PASSWORD_INVALID"
    blocked = remove(client)
    assert blocked.status_code == 429 and 1 <= int(blocked.headers["retry-after"]) <= 900
    assert test_password_change.change(client).status_code == 429
    with Session(get_engine()) as db:
        expiry = auth.utc(db.get(PasswordFailure, logged).window_started_at) + timedelta(minutes=15)
    monkeypatch.setattr(auth, "now", lambda: expiry)
    assert remove(client).status_code == 204
    assert_deleted(logged)


def test_full_rollback_on_deletion_failure(populated, client, monkeypatch):
    original = account_deletion.delete_account_data

    def fail(*args):
        original(*args)
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "test")

    monkeypatch.setattr(account_deletion, "delete_account_data", fail)
    assert remove(client).status_code == 503
    user_id, path, attempt_path, token = populated
    assert client.get(attempt_path).status_code == 200
    with Session(get_engine()) as db:
        for model in OWNED:
            column = model.id if model is User else model.user_id
            assert db.scalars(select(model).where(column == user_id)).all(), model.__name__
        assert db.get(ActionToken, auth.token_hash(token)).revoked_at is None
        assert db.get(SignupAddress, signup.address_key(EMAIL)) is not None
    monkeypatch.setattr(account_deletion, "delete_account_data", original)
    assert remove(client).status_code == 204


@pytest.mark.parametrize("prepared", [False, True])
def test_old_worker_cannot_issue_or_restore_delivery_after_deletion(logged, client, prepared):
    test_password_reset.request_reset(client)
    claim = mail_worker.claim_job()
    delivery = mail_worker.prepare_delivery(claim) if prepared else None
    assert remove(client).status_code == 204
    assert mail_worker.prepare_delivery(claim) is None
    if delivery:
        mail_worker.finish_delivery(delivery, True)
        assert test_password_reset.confirm(client, delivery.token).status_code == 400
    assert_deleted(logged)


def test_reregistration_does_not_restore_old_records_or_tokens(populated, client):
    old_id, path, attempt_path, token = populated
    assert remove(client).status_code == 204
    register(client)
    with Session(get_engine()) as db:
        new_user = db.scalar(select(User).where(User.email == EMAIL))
        assert new_user.id != old_id and not new_user.email_verified
        assert db.scalars(select(PracticeAttempt)).all() == []
        assert db.get(ActionToken, auth.token_hash(token)) is None
    assert_deleted(old_id)
    assert test_password_reset.confirm(client, token).status_code == 400


@pytest.mark.parametrize(
    ("opponent", "winner"),
    [
        ("delete", None),
        ("attempt", None),
        ("change", None),
        ("reset", None),
        ("worker", None),
        pytest.param("delete", 0, id="first-delete-wins"),
        pytest.param("delete", 1, id="second-delete-wins"),
    ],
)
def test_postgresql_deletion_races(populated, client, opponent, winner):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    user_id, path, _, token = populated
    claim = None
    if opponent == "worker":
        test_password_reset.request_reset(client)
        claim = mail_worker.claim_job()
    raw = client.cookies.get(auth.COOKIE)

    def run(action):
        if action == "worker":
            return mail_worker.prepare_delivery(claim)
        with TestClient(create_app()) as other:
            if action != "reset":
                other.cookies.set(auth.COOKIE, raw)
            if action == "delete":
                return remove(other).status_code
            if action == "attempt":
                return attempt(other, path).status_code
            if action == "change":
                return test_password_change.change(other).status_code
            return test_password_reset.confirm(other, token).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        # Keep the uncontrolled races and also cover both deletion result orderings.
        if winner == 1:
            racing = pool.submit(run, opponent)
            assert racing.result(timeout=30) == 204
            deleting = pool.submit(run, "delete")
        else:
            deleting = pool.submit(run, "delete")
            if winner == 0:
                assert deleting.result(timeout=30) == 204
            racing = pool.submit(run, opponent)
        deleted, other = deleting.result(timeout=30), racing.result(timeout=30)
    if opponent == "delete":
        assert sorted([deleted, other]) == [204, 401]
    elif opponent == "attempt":
        assert deleted == 204 and other in (201, 401)
    elif opponent == "worker":
        assert deleted == 204
        if other:
            mail_worker.finish_delivery(other, True)
    elif opponent == "change":
        assert (deleted, other) in [(204, 401), (401, 204)]
    else:
        assert (deleted, other) in [(204, 400), (401, 204)]
    if deleted == 401 and opponent in ("change", "reset"):
        # Password mutation won and revoked the deleting session; fresh authentication is required.
        password = test_password_change.NEW if opponent == "change" else test_password_reset.NEW
        assert sign_in(client, email=EMAIL, password=password).status_code == 200
        assert remove(client, password=password).status_code == 204
    assert_deleted(user_id)
    with Session(get_engine()) as db:
        assert db.scalars(select(PracticeAttempt)).all() == []
