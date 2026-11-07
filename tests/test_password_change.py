from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import mail_worker
from app.api.v1 import password_change
from app.core import auth
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.core.passwords import verify_password
from app.db.auth import AuthSession, PasswordFailure, User
from app.db.engine import get_engine
from app.db.registration import ActionToken, MailJob
from app.main import create_app
from tests import test_password_reset
from tests.test_auth import ORIGIN, sign_in
from tests.test_registration import BLOCKED, EMAIL, PASSWORD

account = test_password_reset.account
signup_env = test_password_reset.signup_env
NEW = "changed secure passphrase!"
PATH = "/api/v1/users/me/password"


@pytest.fixture
def logged(account, client):
    assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 200
    return account


def change(client, current=PASSWORD, new=NEW):
    raw = client.cookies.get(auth.COOKIE)
    return client.post(
        PATH,
        json={"currentPassword": current, "newPassword": new},
        headers={"Origin": ORIGIN, "X-CSRF-Token": auth.csrf_token(raw)},
    )


def test_change_revokes_all_devices_tokens_and_prepared_worker(logged, client):
    test_password_reset.request_reset(client)
    delivery = mail_worker.prepare_delivery(mail_worker.claim_job())
    with TestClient(create_app()) as other:
        assert sign_in(other, email=EMAIL, password=PASSWORD).status_code == 200
        result = change(client)
        assert result.status_code == 204 and result.content == b""
        assert "Max-Age=0" in result.headers["set-cookie"]
        assert auth.COOKIE not in client.cookies
        assert other.get("/api/v1/users/me").status_code == 401
    assert client.get("/api/v1/users/me").status_code == 401
    mail_worker.finish_delivery(delivery, True)
    with Session(get_engine()) as db:
        user = db.get(User, logged)
        assert verify_password(user.password_hash, NEW)
        assert user.revision == 2 and user.reset_generation == 2
        assert db.scalars(select(AuthSession).where(AuthSession.user_id == logged)).all() == []
        assert db.get(ActionToken, auth.token_hash(delivery.token)).revoked_at is not None
        assert db.get(MailJob, delivery.job_id).status == "cancelled"
    assert test_password_reset.confirm(client, delivery.token).status_code == 400
    assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 401
    assert sign_in(client, email=EMAIL, password=NEW).status_code == 200


def test_pending_worker_cannot_issue_after_change(logged, client):
    test_password_reset.request_reset(client)
    claim = mail_worker.claim_job()
    assert change(client).status_code == 204
    assert mail_worker.prepare_delivery(claim) is None


def test_failure_limit_shared_between_devices_and_survives_login(logged, client):
    with TestClient(create_app()) as other:
        assert sign_in(other, email=EMAIL, password=PASSWORD).status_code == 200
        for i in range(5):
            response = change(client if i % 2 else other, current="incorrect")
            assert (
                response.status_code == 403
                and response.json()["code"] == "CURRENT_PASSWORD_INVALID"
            )
        blocked = change(other)
        assert blocked.status_code == 429 and 1 <= int(blocked.headers["retry-after"]) <= 900
        assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 200
        assert change(client).status_code == 429
    with Session(get_engine()) as db:
        assert db.get(PasswordFailure, logged).failures == 5
        user = db.get(User, logged)
        assert user.revision == 1 and verify_password(user.password_hash, PASSWORD)


def test_window_expires_exactly_after_fifteen_minutes(logged, client, monkeypatch):
    for _ in range(5):
        assert change(client, current="incorrect").status_code == 403
    with Session(get_engine()) as db:
        expiry = auth.utc(db.get(PasswordFailure, logged).window_started_at) + timedelta(minutes=15)
    with monkeypatch.context() as clock:
        clock.setattr(auth, "now", lambda: expiry - timedelta(microseconds=1))
        assert change(client).status_code == 429
    with monkeypatch.context() as clock:
        clock.setattr(auth, "now", lambda: expiry)
        assert change(client).status_code == 204
    with Session(get_engine()) as db:
        assert db.get(PasswordFailure, logged) is None


def test_reset_can_recover_locked_account_and_clear_failure_window(logged, client):
    token = test_password_reset.issue(client)
    for _ in range(5):
        assert change(client, current="incorrect").status_code == 403
    assert test_password_reset.confirm(client, token).status_code == 204
    with Session(get_engine()) as db:
        assert db.get(PasswordFailure, logged) is None
    assert sign_in(client, email=EMAIL, password=test_password_reset.NEW).status_code == 200
    assert change(client, current=test_password_reset.NEW).status_code == 204


@pytest.mark.parametrize("new", [PASSWORD, BLOCKED, "short", "x" * 129, None, True])
def test_invalid_new_password_does_not_mutate_account(logged, client, new):
    result = change(client, new=new)
    assert result.status_code == 422
    assert PASSWORD not in result.text
    assert client.get("/api/v1/users/me").status_code == 200
    with Session(get_engine()) as db:
        assert db.get(User, logged).revision == 1
        assert db.get(PasswordFailure, logged) is None


def test_input_and_auth_guards(logged, client):
    body = {"currentPassword": PASSWORD, "newPassword": NEW}
    assert client.post(PATH, json=body).status_code == 403
    headers = {"Origin": ORIGIN, "X-CSRF-Token": auth.csrf_token(client.cookies.get(auth.COOKIE))}
    for altered in [
        {**body, "userId": logged},
        {"newPassword": NEW},
        {**body, "currentPassword": None},
    ]:
        assert client.post(PATH, json=altered, headers=headers).status_code == 422
    assert client.post(PATH + "?extra=1", json=body, headers=headers).status_code == 422
    with TestClient(create_app()) as anonymous:
        assert anonymous.post(PATH, json=body).status_code == 401
    with Session(get_engine()) as db:
        assert db.get(PasswordFailure, logged) is None


def test_failure_window_is_per_user(logged, client):
    assert change(client, current="incorrect").status_code == 403
    with Session(get_engine()) as db, db.begin():
        source = db.get(User, logged)
        second = User(
            email="other@example.com",
            password_hash=source.password_hash,
            display_name="Other",
            email_verified=True,
        )
        db.add(second)
        db.flush()
        second_id = second.id
    with TestClient(create_app()) as other:
        assert sign_in(other, email="other@example.com", password=PASSWORD).status_code == 200
        assert change(other).status_code == 204
    with Session(get_engine()) as db:
        assert db.get(PasswordFailure, logged).failures == 1
        assert db.get(PasswordFailure, second_id) is None


def test_failure_after_password_replace_rolls_everything_back(logged, client, monkeypatch):
    token = test_password_reset.issue(client)
    assert change(client, current="incorrect").status_code == 403
    original = password_change.replace_password

    def fail(*args):
        original(*args)
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "test")

    monkeypatch.setattr(password_change, "replace_password", fail)
    assert change(client).status_code == 503
    assert client.get("/api/v1/users/me").status_code == 200
    with Session(get_engine()) as db:
        assert verify_password(db.get(User, logged).password_hash, PASSWORD)
        assert db.get(User, logged).reset_generation == 1
        assert db.get(ActionToken, auth.token_hash(token)).revoked_at is None
        assert db.get(PasswordFailure, logged).failures == 1


def test_blocklist_unavailable_does_not_revoke_session(logged, client, monkeypatch):
    monkeypatch.delenv("PASSWORD_BLOCKLIST_PATH")
    get_settings.cache_clear()
    assert change(client).status_code == 503
    assert client.get("/api/v1/users/me").status_code == 200


def test_postgresql_concurrent_failures_do_not_lose_counts(logged, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    raw = client.cookies.get(auth.COOKIE)

    def run(_):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return change(other, current="incorrect").status_code

    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(run, range(6)))
    assert sorted(results) == [403] * 5 + [429]
    with Session(get_engine()) as db:
        assert db.get(PasswordFailure, logged).failures == 5


@pytest.mark.parametrize("opponent", ["change", "reset", "login"])
def test_postgresql_change_races(logged, client, opponent):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    token = test_password_reset.issue(client)
    raw = client.cookies.get(auth.COOKIE)

    def run(action):
        with TestClient(create_app()) as other:
            if action in ("change", "login"):
                other.cookies.set(auth.COOKIE, raw)
            if action == "reset":
                return test_password_reset.confirm(other, token).status_code
            if action == "login":
                return sign_in(other, email=EMAIL, password=PASSWORD).status_code
            return change(other).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(run, "change")
        second = pool.submit(run, opponent)
        changed, other = first.result(timeout=30), second.result(timeout=30)
    if opponent == "change":
        assert sorted([changed, other]) == [204, 401]
    elif opponent == "reset":
        assert (changed, other) in [(204, 400), (401, 204)]
    else:
        assert (changed, other) in [(204, 200), (204, 401), (204, 403), (401, 200)]
    with Session(get_engine()) as db:
        sessions = db.scalars(select(AuthSession).where(AuthSession.user_id == logged)).all()
        if opponent == "login" and changed == 401:
            # Login rotated the caller's session first; the stale change must not mutate it.
            assert len(sessions) == 1
            assert db.get(User, logged).revision == 1
            assert verify_password(db.get(User, logged).password_hash, PASSWORD)
        else:
            assert sessions == []
            assert db.get(User, logged).revision == 2
