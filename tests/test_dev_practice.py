from app.core.config import get_settings
from app.db.engine import get_engine
from app.db.seed import seed_development
from tests import test_auth, test_practice

auth_env = test_auth.auth_env
password_hash = test_auth.password_hash


def test_dev_member_can_accept_and_start_single_example(auth_env, monkeypatch, client):
    monkeypatch.setenv("DEV_TEST_NOTICES", "true")
    monkeypatch.delenv("CURRENT_TERMS_VERSION")
    monkeypatch.delenv("CURRENT_PRIVACY_VERSION")
    get_settings.cache_clear()
    engine = get_engine()
    assert seed_development(engine, word_only=True) == {"content_categories": 1, "contents": 1}
    assert seed_development(engine, word_only=True) == {"content_categories": 0, "contents": 0}
    contents = client.get("/api/v1/contents").json()
    assert [row["practiceText"] for row in contents["items"]] == ["나무"]
    login = test_auth.sign_in(client).json()
    assert login["user"]["policyConsentRequired"]
    headers = {"Origin": test_auth.ORIGIN, "X-CSRF-Token": login["csrfToken"]}
    policies = client.get("/api/v1/policies/current").json()
    accepted = client.post(
        "/api/v1/users/me/policy-consents",
        headers=headers,
        json={
            "termsVersion": policies["terms"]["version"],
            "privacyVersion": policies["privacy"]["version"],
            "termsAccepted": True,
            "privacyAccepted": True,
        },
    )
    assert accepted.status_code == 204
    session = test_practice.create(client, headers)
    assert session.status_code == 201 and session.json()["content"]["practiceText"] == "나무"


def test_team_notice_does_not_fill_partial_operator_settings(configured_env, monkeypatch, client):
    monkeypatch.setenv("DEV_TEST_NOTICES", "true")
    monkeypatch.setenv("CURRENT_TERMS_VERSION", "operator-version")
    assert client.get("/api/v1/policies/current").status_code == 503


def test_public_registration_does_not_adopt_team_notice(configured_env, monkeypatch, client):
    monkeypatch.setenv("DEV_TEST_NOTICES", "true")
    monkeypatch.setenv("REGISTRATION_ENABLED", "true")
    assert client.get("/api/v1/policies/current").status_code == 503
