import hashlib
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
from app.core import auth
from app.core.config import get_settings
from app.core.passwords import verify_password
from app.db.auth import User
from app.db.engine import get_engine
from app.db.registration import ActionToken, MailJob, PolicyConsent
from app.main import create_app
from tests.test_auth import ORIGIN, csrf, sign_in

BASE = "/api/v1/auth"
EMAIL = "new@example.com"
PASSWORD = "correct horse battery staple!"
BLOCKED = "passwordpassword"


@pytest.fixture
def signup_env(migrated_env, monkeypatch, tmp_path):
    blocklist = tmp_path / "blocked.sha256"
    blocklist.write_text(hashlib.sha256(BLOCKED.encode()).hexdigest(), encoding="utf-8")
    values = {
        "ALLOWED_ORIGINS": ORIGIN,
        "COOKIE_SECURE": "false",
        "REGISTRATION_ENABLED": "true",
        "CURRENT_TERMS_VERSION": "test-terms-1",
        "CURRENT_PRIVACY_VERSION": "test-privacy-1",
        "TERMS_DOCUMENT_URL": "https://policies.example.test/terms",
        "PRIVACY_DOCUMENT_URL": "https://policies.example.test/privacy",
        "TERMS_EFFECTIVE_AT": "2026-01-01T00:00:00Z",
        "PRIVACY_EFFECTIVE_AT": "2026-01-01T00:00:00Z",
        "PASSWORD_BLOCKLIST_PATH": str(blocklist),
        "MAIL_WEB_ORIGIN": ORIGIN,
        "SMTP_HOST": "localhost",
        "SMTP_PORT": "1025",
        "SMTP_SECURITY": "plain",
        "SMTP_FROM": "no-reply@example.com",
    }
    for key, value in values.items():
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()


def payload(**changes):
    return {
        "email": EMAIL,
        "password": PASSWORD,
        "displayName": "테스트 가입",
        "consent": {
            "termsVersion": "test-terms-1",
            "privacyVersion": "test-privacy-1",
            "termsAccepted": True,
            "privacyAccepted": True,
        },
        **changes,
    }


def post(client, path, body):
    return client.post(
        BASE + path, json=body, headers={"Origin": ORIGIN, "X-CSRF-Token": csrf(client)}
    )


def register(client, **changes):
    result = post(client, "/registrations", payload(**changes))
    assert result.status_code == 202, result.text
    return result


def deliver():
    messages = []
    assert mail_worker.run_once(lambda recipient, token: messages.append((recipient, token)))
    assert len(messages) == 1
    return messages[0][1]


def user_record(email=EMAIL):
    with Session(get_engine()) as db:
        return db.scalar(select(User).where(User.email == email))


def test_signup_verification_login_flow_and_policy_contract(signup_env, client):
    policy = client.get("/api/v1/policies/current")
    assert policy.status_code == 200 and policy.json()["terms"]["version"] == "test-terms-1"
    result = register(client, email=EMAIL.upper(), displayName="  나무  ")
    assert result.json()["status"] == "accepted"
    user = user_record()
    assert not user.email_verified and user.role == "member" and user.display_name == "나무"
    assert verify_password(user.password_hash, PASSWORD)
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(PolicyConsent)) == 1
        assert db.scalar(select(func.count()).select_from(ActionToken)) == 0
    assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 403
    token = deliver()
    with Session(get_engine()) as db:
        saved = db.get(ActionToken, auth.token_hash(token))
        assert saved is not None and saved.token_hash != token
        job = db.get(MailJob, saved.job_id)
        assert job.status == "sent" and "recipient" not in MailJob.__table__.columns
    response = post(client, "/email-verifications/confirm", {"token": token, "password": PASSWORD})
    assert response.status_code == 204 and not response.content
    assert client.get("/api/v1/users/me").status_code == 401
    assert (
        post(
            client, "/email-verifications/confirm", {"token": token, "password": PASSWORD}
        ).status_code
        == 400
    )
    login = sign_in(client, email=EMAIL, password=PASSWORD)
    assert login.status_code == 200 and login.json()["user"]["policyConsentRequired"] is False


@pytest.mark.parametrize(
    "field,value",
    [
        ("password", "short"),
        ("password", 123),
        ("displayName", "  "),
        ("displayName", "<b>name</b>"),
        ("email", " user@example.com"),
        ("role", "content_admin"),
    ],
)
def test_signup_invalid_input(signup_env, client, field, value):
    assert post(client, "/registrations", payload(**{field: value})).status_code == 422


@pytest.mark.parametrize("value", [False, 1, "true", None])
def test_consent_requires_explicit_true(signup_env, client, value):
    data = payload()
    data["consent"]["termsAccepted"] = value
    assert post(client, "/registrations", data).status_code == 422


def test_policy_version_password_blocklist_and_missing_config(signup_env, client, monkeypatch):
    data = payload()
    data["consent"]["termsVersion"] = "old"
    assert post(client, "/registrations", data).json()["code"] == "POLICY_VERSION_MISMATCH"
    assert (
        post(client, "/registrations", payload(password=BLOCKED)).json()["code"]
        == "PASSWORD_NOT_ALLOWED"
    )
    monkeypatch.setenv("REGISTRATION_ENABLED", "false")
    get_settings.cache_clear()
    assert post(client, "/registrations", payload()).status_code == 503
    monkeypatch.setenv("TERMS_DOCUMENT_URL", "https://example.invalid/terms")
    get_settings.cache_clear()
    assert client.get("/api/v1/policies/current").status_code == 503
    assert user_record() is None


def test_verified_duplicate_does_not_change_account(signup_env, client):
    initial = register(client)
    token = deliver()
    assert (
        post(
            client, "/email-verifications/confirm", {"token": token, "password": PASSWORD}
        ).status_code
        == 204
    )
    before = user_record()
    repeated = register(client, password="another valid password!!", displayName="다른 이름")
    after = user_record()
    assert repeated.json() == initial.json()
    assert (
        after.password_hash,
        after.display_name,
        after.revision,
        after.verification_generation,
    ) == (
        before.password_hash,
        before.display_name,
        before.revision,
        before.verification_generation,
    )
    assert not mail_worker.run_once(lambda *_: pytest.fail("duplicate email sent"))


def test_unverified_reregistration_replaces_credentials_and_old_token(signup_env, client):
    register(client)
    first = deliver()
    register(client, password="a changed valid password!", displayName="교체 이름")
    second = deliver()
    assert first != second
    assert (
        post(
            client, "/email-verifications/confirm", {"token": first, "password": PASSWORD}
        ).status_code
        == 400
    )
    assert (
        post(
            client, "/email-verifications/confirm", {"token": second, "password": PASSWORD}
        ).status_code
        == 403
    )
    assert (
        post(
            client,
            "/email-verifications/confirm",
            {"token": second, "password": "a changed valid password!"},
        ).status_code
        == 204
    )
    assert user_record().display_name == "교체 이름"


def test_address_limit_skips_all_replacement(signup_env, client):
    for _ in range(3):
        register(client)
    before = user_record()
    register(client, password="do not replace this password", displayName="바꾸지 않음")
    after = user_record()
    assert after.password_hash == before.password_hash
    assert after.verification_generation == before.verification_generation
    assert after.registration_requested_at == before.registration_requested_at
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(MailJob)) == 3


def test_resend_unknown_verified_and_unverified_same_response(signup_env, client):
    missing = post(client, "/email-verifications", {"email": "missing@example.com"})
    register(client)
    old_token = deliver()
    pending = post(client, "/email-verifications", {"email": EMAIL})
    new_token = deliver()
    assert (
        post(
            client, "/email-verifications/confirm", {"token": old_token, "password": PASSWORD}
        ).status_code
        == 400
    )
    assert (
        post(
            client, "/email-verifications/confirm", {"token": new_token, "password": PASSWORD}
        ).status_code
        == 204
    )
    verified = post(client, "/email-verifications", {"email": EMAIL})
    assert missing.json() == pending.json() == verified.json()


def test_five_password_failures_persist_and_revoke_token(signup_env, client):
    register(client)
    token = deliver()
    for _ in range(5):
        response = post(
            client, "/email-verifications/confirm", {"token": token, "password": "wrong"}
        )
        assert response.json()["code"] == "VERIFICATION_PASSWORD_INVALID"
    assert (
        post(
            client, "/email-verifications/confirm", {"token": token, "password": PASSWORD}
        ).status_code
        == 400
    )
    with Session(get_engine()) as db:
        saved = db.get(ActionToken, auth.token_hash(token))
        assert saved.password_failures == 5 and saved.revoked_at is not None
    assert not user_record().email_verified


@pytest.mark.parametrize("condition", ["expiry", "purpose", "generation"])
def test_invalid_token_conditions(signup_env, client, condition):
    register(client)
    token = deliver()
    with Session(get_engine()) as db, db.begin():
        saved = db.get(ActionToken, auth.token_hash(token))
        if condition == "expiry":
            saved.expires_at = auth.now()
        elif condition == "purpose":
            saved.purpose = "password_reset"
        else:
            saved.request_generation -= 1
    assert (
        post(client, "/email-verifications/confirm", {"token": token, "password": PASSWORD}).json()[
            "code"
        ]
        == "INVALID_OR_EXPIRED_TOKEN"
    )


def test_stale_claim_cannot_issue_or_revoke_current_token(signup_env, client):
    register(client)
    old_claim = mail_worker.claim_job()
    assert post(client, "/email-verifications", {"email": EMAIL}).status_code == 202
    current_token = deliver()
    assert mail_worker.prepare_delivery(old_claim) is None
    with Session(get_engine()) as db:
        assert db.get(ActionToken, auth.token_hash(current_token)).revoked_at is None
    assert (
        post(
            client, "/email-verifications/confirm", {"token": current_token, "password": PASSWORD}
        ).status_code
        == 204
    )


def test_worker_retry_new_token_same_generation_and_committed_before_send(
    signup_env, client, monkeypatch
):
    register(client)
    failed = []

    def fail(recipient, token):
        with Session(get_engine()) as db:
            assert db.get(ActionToken, auth.token_hash(token)) is not None
        failed.append(token)
        raise smtplib.SMTPException("private SMTP details")

    assert mail_worker.run_once(fail)
    generation = user_record().verification_generation
    time = auth.now() + timedelta(seconds=61)
    monkeypatch.setattr(auth, "now", lambda: time)
    current = deliver()
    assert current != failed[0] and user_record().verification_generation == generation
    with Session(get_engine()) as db:
        assert db.get(ActionToken, auth.token_hash(failed[0])).revoked_at is not None


def test_lease_prevents_duplicate_delivery_and_can_recover(signup_env, client, monkeypatch):
    register(client)
    claim = mail_worker.claim_job()
    assert mail_worker.claim_job() is None
    time = auth.now() + timedelta(seconds=121)
    monkeypatch.setattr(auth, "now", lambda: time)
    fresh = mail_worker.claim_job()
    assert fresh[2] != claim[2]
    assert mail_worker.prepare_delivery(claim) is None
    assert mail_worker.prepare_delivery(fresh) is not None


def test_cleanup_only_stale_unverified_accounts(signup_env, client):
    register(client)
    deliver()
    register(client, email="keep@example.com")
    with Session(get_engine()) as db, db.begin():
        old = db.scalar(select(User).where(User.email == EMAIL))
        old.registration_requested_at = auth.now() - timedelta(days=7)
    assert mail_worker.cleanup_unverified() == 1
    assert user_record() is None and user_record("keep@example.com") is not None
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(ActionToken)) == 0
        assert db.scalar(select(func.count()).select_from(MailJob)) == 1
        assert db.scalar(select(func.count()).select_from(PolicyConsent)) == 1


def test_cleanup_scans_all_batches_without_skipping_deleted_rows(migrated_env, monkeypatch):
    monkeypatch.setattr(mail_worker, "CLEANUP_SCAN_BATCH", 2)
    old = auth.now() - timedelta(days=8)
    with Session(get_engine()) as db, db.begin():
        for index in range(8):
            db.add(
                User(
                    email=f"batch-{index}@example.com",
                    password_hash="unused",
                    display_name="Cleanup",
                    email_verified=index == 5,
                    registration_requested_at=(
                        None if index == 7 else auth.now() if index == 6 else old
                    ),
                )
            )
    assert mail_worker.cleanup_unverified() == 5
    with Session(get_engine()) as db:
        assert set(db.scalars(select(User.email))) == {
            "batch-5@example.com",
            "batch-6@example.com",
            "batch-7@example.com",
        }
    assert mail_worker.cleanup_unverified() == 0


def test_combined_mail_request_ip_limit(signup_env, client, monkeypatch):
    # Keep all requests in one fixed window even if the test crosses a wall-clock minute.
    fixed = auth.now()
    monkeypatch.setattr(auth, "now", lambda: fixed)
    for _ in range(10):
        assert (
            post(client, "/email-verifications", {"email": "missing@example.com"}).status_code
            == 202
        )
    response = post(client, "/registrations", payload())
    assert response.status_code == 429 and "retry-after" in response.headers


@pytest.mark.parametrize("operation", ["register", "confirm"])
def test_postgresql_concurrent_requests(signup_env, client, operation):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL concurrency integration")
    token = csrf(client)
    raw = client.cookies.get(auth.COOKIE)
    if operation == "confirm":
        register(client)
        action_token = deliver()

    def attempt(_):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            path = "/registrations" if operation == "register" else "/email-verifications/confirm"
            body = (
                payload()
                if operation == "register"
                else {"token": action_token, "password": PASSWORD}
            )
            return other.post(
                BASE + path, json=body, headers={"Origin": ORIGIN, "X-CSRF-Token": token}
            ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert sorted(results) == ([202, 202] if operation == "register" else [204, 400])
    with Session(get_engine()) as db:
        assert db.scalar(select(func.count()).select_from(User)) == 1


def test_registration_responses_match_contract(signup_env, client):
    spec = json.loads(
        (Path(__file__).resolve().parents[1] / "contracts/openapi.draft.json").read_text(
            encoding="utf-8"
        )
    )
    for path, method, response in [
        ("/api/v1/policies/current", "get", client.get("/api/v1/policies/current")),
        (BASE + "/registrations", "post", register(client)),
        (
            BASE + "/email-verifications",
            "post",
            post(client, "/email-verifications", {"email": EMAIL}),
        ),
    ]:
        schema = spec["paths"][path][method]["responses"][str(response.status_code)]["content"][
            "application/json"
        ]["schema"]
        Draft202012Validator({**schema, "components": spec["components"]}).validate(response.json())


def test_real_smtp_mailpit_to_verification_to_login(signup_env, client, monkeypatch):
    mailbox = os.environ.get("TEST_MAILPIT_URL")
    if not mailbox:
        pytest.skip("Set TEST_MAILPIT_URL and TEST_SMTP_PORT for SMTP integration")
    monkeypatch.setenv("SMTP_HOST", "127.0.0.1")
    monkeypatch.setenv("SMTP_PORT", os.environ["TEST_SMTP_PORT"])
    get_settings.cache_clear()
    register(client)
    assert mail_worker.run_once()
    with urllib.request.urlopen(mailbox + "/view/latest.txt", timeout=10) as response:
        message = response.read().decode("utf-8")
    token = re.search(r"/verify-email#token=([A-Za-z0-9_-]{43})", message).group(1)
    assert "?token=" not in message and PASSWORD not in message
    assert (
        post(
            client, "/email-verifications/confirm", {"token": token, "password": PASSWORD}
        ).status_code
        == 204
    )
    assert sign_in(client, email=EMAIL, password=PASSWORD).status_code == 200


def test_retry_respects_address_send_budget(signup_env, client, monkeypatch):
    register(client)
    clock = [auth.now()]
    monkeypatch.setattr(auth, "now", lambda: clock[0])
    sent = []

    def fail(recipient, token):
        sent.append(token)
        raise smtplib.SMTPException("transient")

    for _ in range(3):
        assert mail_worker.run_once(fail)
        clock[0] += timedelta(seconds=241)
    assert len(sent) == 3
    assert mail_worker.run_once(fail)
    assert len(sent) == 3
    with Session(get_engine()) as db:
        job = db.scalar(select(MailJob))
        assert job.status == "retry" and job.attempts == 3


def test_stale_worker_completion_does_not_overwrite_new_lease(signup_env, client, monkeypatch):
    register(client)
    claim = mail_worker.claim_job()
    delivery = mail_worker.prepare_delivery(claim)
    later = auth.now() + timedelta(seconds=121)
    monkeypatch.setattr(auth, "now", lambda: later)
    second = mail_worker.claim_job()
    mail_worker.finish_delivery(delivery, True)
    with Session(get_engine()) as db:
        job = db.get(MailJob, second[0])
        assert job.status == "processing" and job.lease_id == second[2]
