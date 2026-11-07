import json
import os
import re
import smtplib
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import mail_worker
from app.core import auth, signup
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.core.passwords import hasher, verify_password
from app.db.auth import AuthSession, User
from app.db.engine import get_engine
from app.db.registration import ActionToken, MailJob
from app.main import create_app
from tests import test_registration
from tests.test_auth import sign_in
from tests.test_registration import BLOCKED, EMAIL, PASSWORD, deliver, post

signup_env = test_registration.signup_env

NEW = "a different safe passphrase!"
PATH = "/password-resets"


@pytest.fixture
def account(signup_env):
    with Session(get_engine()) as db, db.begin():
        user = User(
            email=EMAIL,
            password_hash=hasher.hash(PASSWORD),
            display_name="Reset test",
            email_verified=True,
            terms_version="test-terms-1",
            privacy_version="test-privacy-1",
        )
        db.add(user)
        db.flush()
        return user.id


def request_reset(client, email=EMAIL):
    return post(client, PATH, {"email": email})


def confirm(client, token, password=NEW):
    return post(client, PATH + "/confirm", {"token": token, "newPassword": password})


def issue(client):
    assert request_reset(client).status_code == 202
    return deliver()


def test_reset_revokes_all_sessions_and_clears_anonymous_cookie(account, client):
    with TestClient(create_app()) as device:
        assert sign_in(device, email=EMAIL, password=PASSWORD).status_code == 200
        raw = device.cookies.get(auth.COOKIE)
        token = issue(client)
        assert device.get("/api/v1/users/me").status_code == 200
        anonymous = client.cookies.get(auth.COOKIE)
        with Session(get_engine()) as db:
            row = db.get(ActionToken, auth.token_hash(token))
            assert row.purpose == signup.RESET_PURPOSE
            assert 890 < (auth.utc(row.expires_at) - auth.now()).total_seconds() <= 900
            assert row.token_hash != token
        result = confirm(client, token)
        assert result.status_code == 204 and result.content == b""
        assert "Max-Age=0" in result.headers["set-cookie"]
        assert auth.COOKIE not in client.cookies
        assert client.get("/api/v1/users/me").status_code == 401
        assert device.get("/api/v1/users/me").status_code == 401
        with Session(get_engine()) as db:
            assert db.get(AuthSession, auth.token_hash(raw)) is None
            assert db.get(AuthSession, auth.token_hash(anonymous)) is None
            user = db.get(User, account)
            assert user.reset_generation == 2 and user.revision == 2
            assert verify_password(user.password_hash, NEW)
        assert confirm(client, token).json()["code"] == "INVALID_OR_EXPIRED_TOKEN"
        assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 401
        assert sign_in(client, email=EMAIL, password=NEW).status_code == 200


def test_unknown_unverified_and_address_suppression_are_indistinguishable(account, client):
    missing = request_reset(client, "missing@example.com")
    with Session(get_engine()) as db, db.begin():
        db.get(User, account).email_verified = False
    unverified = request_reset(client)
    with Session(get_engine()) as db, db.begin():
        assert db.scalar(select(func.count()).select_from(MailJob)) == 0
        db.get(User, account).email_verified = True
    first = request_reset(client)
    token = deliver()
    assert request_reset(client).status_code == 202
    assert request_reset(client).status_code == 202
    with Session(get_engine()) as db:
        before = [(x.id, x.status, x.request_generation) for x in db.scalars(select(MailJob))]
        generation = db.get(User, account).reset_generation
    suppressed = request_reset(client)
    assert missing.status_code == unverified.status_code == suppressed.status_code == 202
    assert missing.json() == unverified.json() == first.json() == suppressed.json()
    with Session(get_engine()) as db:
        assert [
            (x.id, x.status, x.request_generation) for x in db.scalars(select(MailJob))
        ] == before
        assert db.get(User, account).reset_generation == generation == 3
        assert db.get(ActionToken, auth.token_hash(token)).revoked_at is not None


def test_suppressed_request_preserves_latest_token(account, client):
    request_reset(client)
    request_reset(client)
    token = issue(client)
    assert request_reset(client).status_code == 202
    assert confirm(client, token).status_code == 204


@pytest.mark.parametrize(
    "case",
    ["expired", "consumed", "revoked", "wrong-purpose", "generation", "unverified", "unknown"],
)
def test_invalid_tokens_do_not_change_password(account, client, case):
    token = issue(client)
    with Session(get_engine()) as db, db.begin():
        row = db.get(ActionToken, auth.token_hash(token))
        if case == "expired":
            row.expires_at = auth.now() - timedelta(seconds=1)
        elif case == "consumed":
            row.consumed_at = auth.now()
        elif case == "revoked":
            row.revoked_at = auth.now()
        elif case == "wrong-purpose":
            row.purpose = signup.PURPOSE
        elif case == "generation":
            db.get(User, account).reset_generation += 1
        elif case == "unverified":
            db.get(User, account).email_verified = False
        elif case == "unknown":
            token = "A" * 43
    result = confirm(client, token)
    assert result.status_code == 400 and result.json()["code"] == "INVALID_OR_EXPIRED_TOKEN"
    with Session(get_engine()) as db:
        assert verify_password(db.get(User, account).password_hash, PASSWORD)


@pytest.mark.parametrize("password", [PASSWORD, BLOCKED, "short", "x" * 129, True])
def test_bad_new_password_does_not_consume_token(account, client, password):
    token = issue(client)
    result = confirm(client, token, password)
    assert result.status_code == 422
    assert token not in result.text and str(password) not in result.text
    assert confirm(client, token).status_code == 204


def test_purpose_isolation_and_worker_stale_claim(account, client):
    request_reset(client)
    stale = mail_worker.claim_job()
    token = issue(client)
    assert mail_worker.prepare_delivery(stale) is None
    assert (
        post(
            client, "/email-verifications/confirm", {"token": token, "password": PASSWORD}
        ).status_code
        == 400
    )
    assert confirm(client, token).status_code == 204
    assert mail_worker.prepare_delivery(stale) is None
    assert not mail_worker.run_once(lambda *args: pytest.fail("Stale mail sent"))


def test_success_cancels_pending_recovery_and_rolls_back_on_failure(account, client, monkeypatch):
    token = issue(client)
    original = signup.invalidate_action

    def fail(*args, **kwargs):
        original(*args, **kwargs)
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "test")

    monkeypatch.setattr(signup, "invalidate_action", fail)
    assert confirm(client, token).status_code == 503
    with Session(get_engine()) as db:
        assert verify_password(db.get(User, account).password_hash, PASSWORD)
        assert db.get(ActionToken, auth.token_hash(token)).consumed_at is None
        assert db.get(User, account).reset_generation == 1
    monkeypatch.setattr(signup, "invalidate_action", original)
    # A retry from an ambiguous SMTP result may remain queued with a valid token.
    with Session(get_engine()) as db, db.begin():
        db.scalar(select(MailJob)).status = "retry"
    assert confirm(client, token).status_code == 204
    with Session(get_engine()) as db:
        assert db.scalar(select(MailJob)).status == "cancelled"


def test_retry_invalidates_previous_token_and_uses_reset_sender(account, client, monkeypatch):
    request_reset(client)
    sent = []

    def failed(recipient, token):
        sent.append(token)
        raise smtplib.SMTPException("secret must not be logged")

    monkeypatch.setattr(mail_worker, "send_reset", failed)
    assert mail_worker.run_once()
    with Session(get_engine()) as db, db.begin():
        db.scalar(select(MailJob)).available_at = auth.now()
    monkeypatch.setattr(mail_worker, "send_reset", lambda recipient, token: sent.append(token))
    assert mail_worker.run_once()
    assert len(sent) == 2 and sent[0] != sent[1]
    assert confirm(client, sent[0]).status_code == 400
    assert confirm(client, sent[1]).status_code == 204


def test_reset_does_not_depend_on_registration_or_policy_enablement(account, client, monkeypatch):
    monkeypatch.setenv("REGISTRATION_ENABLED", "false")
    monkeypatch.delenv("CURRENT_TERMS_VERSION")
    get_settings.cache_clear()
    assert confirm(client, issue(client)).status_code == 204


def test_exact_expiry_and_prepared_delivery_cannot_revive_token(account, client, monkeypatch):
    request_reset(client)
    delivery = mail_worker.prepare_delivery(mail_worker.claim_job())
    with Session(get_engine()) as db:
        expiry = auth.utc(db.get(ActionToken, auth.token_hash(delivery.token)).expires_at)
    with monkeypatch.context() as clock:
        clock.setattr(auth, "now", lambda: expiry)
        assert confirm(client, delivery.token).status_code == 400
    assert confirm(client, delivery.token).status_code == 204
    mail_worker.finish_delivery(delivery, True)
    with Session(get_engine()) as db:
        assert db.get(MailJob, delivery.job_id).status == "cancelled"
    assert confirm(client, delivery.token).status_code == 400


def test_request_guards_and_shared_rate_limits(account, client):
    assert client.post("/api/v1/auth" + PATH, json={"email": EMAIL}).status_code == 403
    assert request_reset(client, "invalid").status_code == 422
    for _ in range(9):
        assert (
            post(client, "/email-verifications", {"email": "missing@example.com"}).status_code
            == 202
        )
    limited = request_reset(client)
    assert limited.status_code == 429 and int(limited.headers["retry-after"]) >= 1


def test_shared_confirmation_rate_limit(account, client):
    for _ in range(10):
        assert (
            post(
                client, "/email-verifications/confirm", {"token": "A" * 43, "password": PASSWORD}
            ).status_code
            == 400
        )
    assert confirm(client, "A" * 43).status_code == 429


def test_smtp_mail_and_contract(account, client, monkeypatch):
    mailbox = os.environ.get("TEST_MAILPIT_URL")
    if not mailbox:
        pytest.skip("Requires local Mailpit")
    monkeypatch.setenv("SMTP_HOST", "127.0.0.1")
    monkeypatch.setenv("SMTP_PORT", os.environ["TEST_SMTP_PORT"])
    get_settings.cache_clear()
    accepted = request_reset(client)
    assert mail_worker.run_once()
    with urllib.request.urlopen(mailbox + "/view/latest.txt", timeout=10) as response:
        message = response.read().decode()
    token = re.search(r"/reset-password#token=([A-Za-z0-9_-]{43})", message).group(1)
    assert "?token=" not in message and PASSWORD not in message
    spec = json.loads(
        (Path(__file__).resolve().parents[1] / "contracts/openapi.draft.json").read_text(
            encoding="utf-8"
        )
    )
    schema = spec["paths"]["/api/v1/auth/password-resets"]["post"]["responses"]["202"]["content"][
        "application/json"
    ]["schema"]
    Draft202012Validator({**schema, "components": spec["components"]}).validate(accepted.json())
    assert confirm(client, token).status_code == 204
    assert sign_in(client, email=EMAIL, password=NEW).status_code == 200


def test_postgresql_concurrent_confirm_once(account, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    token = issue(client)

    def run(_):
        with TestClient(create_app()) as other:
            return confirm(other, token).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, range(2)))
    assert sorted(results) == [204, 400]


def test_postgresql_login_vs_reset(account, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    token = issue(client)
    with TestClient(create_app()) as device:
        assert sign_in(device, email=EMAIL, password=PASSWORD).status_code == 200

        def login():
            return sign_in(device, email=EMAIL, password=PASSWORD)

        with ThreadPoolExecutor(max_workers=2) as pool:
            login_future = pool.submit(login)
            reset_future = pool.submit(confirm, client, token)
            logged, reset = login_future.result(timeout=20), reset_future.result(timeout=20)
        assert reset.status_code == 204
        assert logged.status_code in (200, 401, 403)
        assert device.get("/api/v1/users/me").status_code == 401
