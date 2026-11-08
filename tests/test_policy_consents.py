from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.v1 import policy_consents
from app.core import auth
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.db.auth import User
from app.db.engine import get_engine
from app.db.registration import PolicyConsent
from app.db.seed import seed_development
from app.main import create_app
from tests import test_account_deletion, test_password_change, test_practice
from tests.test_auth import ORIGIN

account = test_password_change.account
signup_env = test_password_change.signup_env
logged = test_password_change.logged
PATH = "/api/v1/users/me/policy-consents"
ME = "/api/v1/users/me"


def payload(**changes):
    settings = get_settings()
    return {
        "termsVersion": settings.current_terms_version,
        "privacyVersion": settings.current_privacy_version,
        "termsAccepted": True,
        "privacyAccepted": True,
        **changes,
    }


def headers(client):
    return {"Origin": ORIGIN, "X-CSRF-Token": auth.csrf_token(client.cookies.get(auth.COOKIE))}


def accept(client, **changes):
    return client.post(PATH, json=payload(**changes), headers=headers(client))


def advance_policy(monkeypatch):
    monkeypatch.setenv("CURRENT_TERMS_VERSION", "test-terms-2")
    get_settings.cache_clear()


def consents(user_id):
    with Session(get_engine()) as db:
        return db.scalars(select(PolicyConsent).where(PolicyConsent.user_id == user_id)).all()


@pytest.fixture
def outdated(logged, monkeypatch):
    advance_policy(monkeypatch)
    return logged


def test_reconsent_changes_etag_not_profile_and_unblocks_practice(outdated, client):
    seed_development(get_engine())
    before = client.get(ME)
    assert before.json()["policyConsentRequired"] is True
    blocked = test_practice.create(client, headers(client))
    assert blocked.status_code == 403 and blocked.json()["code"] == "POLICY_CONSENT_REQUIRED"
    start = auth.now()
    response = accept(client)
    assert response.status_code == 204 and response.content == b""
    after = client.get(ME)
    assert after.json() == {**before.json(), "policyConsentRequired": False}
    assert after.headers["etag"] != before.headers["etag"]
    rows = consents(outdated)
    assert len(rows) == 1
    assert rows[0].terms_version == "test-terms-2"
    assert rows[0].privacy_version == "test-privacy-1"
    assert start <= auth.utc(rows[0].accepted_at) <= auth.now()
    assert accept(client).status_code == 204
    assert len(consents(outdated)) == 1
    assert consents(outdated)[0].accepted_at == rows[0].accepted_at
    assert client.get(ME).headers["etag"] == after.headers["etag"]
    assert test_practice.create(client, headers(client)).status_code == 201


def test_current_consent_is_noop(logged, client):
    before = client.get(ME)
    assert accept(client).status_code == 204
    after = client.get(ME)
    assert before.json() == after.json() and before.headers["etag"] == after.headers["etag"]
    assert consents(logged) == []


@pytest.mark.parametrize("field", ["termsVersion", "privacyVersion"])
def test_stale_or_future_version_does_not_write(outdated, client, field):
    response = accept(client, **{field: "not-current"})
    assert response.status_code == 409 and response.json()["code"] == "POLICY_VERSION_MISMATCH"
    assert consents(outdated) == []
    assert client.get(ME).json()["policyConsentRequired"] is True


@pytest.mark.parametrize(
    "changes",
    [
        {"termsAccepted": False},
        {"privacyAccepted": False},
        {"termsAccepted": 1},
        {"privacyAccepted": "true"},
        {"termsAccepted": None},
        {"termsVersion": ""},
        {"privacyVersion": "x" * 65},
        {"userId": "foreign-user"},
    ],
)
def test_invalid_consent_does_not_write(outdated, client, changes):
    assert accept(client, **changes).status_code == 422
    assert consents(outdated) == []


def test_auth_csrf_query_and_missing_field(outdated, client):
    assert client.post(PATH, json=payload()).status_code == 403
    assert (
        client.post(PATH + "?extra=1", json=payload(), headers=headers(client)).status_code == 422
    )
    body = payload()
    del body["privacyAccepted"]
    assert client.post(PATH, json=body, headers=headers(client)).status_code == 422
    client.cookies.clear()
    assert client.post(PATH, json=payload()).status_code == 401
    assert consents(outdated) == []


def test_policy_misconfiguration_fails_closed(outdated, client, monkeypatch):
    monkeypatch.setenv("TERMS_DOCUMENT_URL", "https://example.invalid/terms")
    get_settings.cache_clear()
    assert accept(client).status_code == 503
    assert consents(outdated) == []


def test_consent_independent_of_signup_and_smtp(outdated, client, monkeypatch):
    monkeypatch.setenv("REGISTRATION_ENABLED", "false")
    monkeypatch.delenv("SMTP_HOST")
    get_settings.cache_clear()
    assert accept(client).status_code == 204


def test_consent_insert_failure_rolls_back_user(outdated, client, monkeypatch):
    before = client.get(ME)

    def fail(**kwargs):
        raise ProblemError(503, "SERVICE_UNAVAILABLE", "test rollback")

    monkeypatch.setattr(policy_consents, "PolicyConsent", fail)
    assert accept(client).status_code == 503
    assert client.get(ME).json() == before.json()
    assert consents(outdated) == []


def test_existing_practice_can_save_and_finish_after_policy_change(logged, client, monkeypatch):
    seed_development(get_engine())
    created = test_practice.create(client, headers(client))
    assert created.status_code == 201
    advance_policy(monkeypatch)
    path = created.headers["location"]
    assert client.get(path).status_code == 200
    assert test_account_deletion.attempt(client, path).status_code == 201
    refreshed = client.get(path)
    assert test_practice.finish(client, headers(client), refreshed, "complete").status_code == 200
    assert test_practice.create(client, headers(client)).status_code == 403


@pytest.mark.parametrize("action", ["consent", "delete", "change", "practice"])
def test_postgresql_consent_races(outdated, client, action):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    seed_development(get_engine())
    raw = client.cookies.get(auth.COOKIE)

    def run(which):
        with TestClient(create_app()) as device:
            device.cookies.set(auth.COOKIE, raw)
            if which == "consent":
                return accept(device).status_code
            if which == "delete":
                return test_account_deletion.remove(device).status_code
            if which == "change":
                return test_password_change.change(device).status_code
            return test_practice.create(device, headers(device)).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(run, "consent")
        second = pool.submit(run, action)
        result, other = first.result(timeout=30), second.result(timeout=30)
    if action == "consent":
        assert (result, other) == (204, 204)
        assert len(consents(outdated)) == 1
    elif action == "practice":
        assert result == 204 and other in (201, 403)
        assert len(consents(outdated)) == 1
        assert client.get(ME).json()["policyConsentRequired"] is False
    else:
        assert result in (204, 401) and other == 204
        with Session(get_engine()) as db:
            user = db.get(User, outdated)
            if action == "delete":
                assert user is None and consents(outdated) == []
            else:
                assert user.revision == 2
                assert user.terms_version == ("test-terms-2" if result == 204 else "test-terms-1")
                assert len(consents(outdated)) == (1 if result == 204 else 0)
