from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from app.api.v1 import profile
from app.core import auth
from app.core.config import get_settings
from app.core.errors import ProblemError
from app.db.engine import get_engine
from app.main import create_app
from tests import test_password_change, test_policy_consents
from tests.test_contract import SPEC

account = test_password_change.account
signup_env = test_password_change.signup_env
logged = test_password_change.logged
PATH = "/api/v1/users/me"
PREFS = {"largeText": True, "highContrast": False, "reducedMotion": True}


def patch(client, body, tag=None):
    return client.patch(
        PATH,
        json=body,
        headers={
            **test_policy_consents.headers(client),
            "If-Match": tag or client.get(PATH).headers["etag"],
        },
    )


def test_update_normalizes_and_replaces_preferences(logged, client):
    before = client.get(PATH)
    changed = patch(client, {"displayName": "  나무  ", "preferences": PREFS})
    assert changed.status_code == 200
    data = changed.json()
    schema = SPEC["paths"][PATH]["patch"]["responses"]["200"]["content"]["application/json"][
        "schema"
    ]
    Draft202012Validator({**schema, "components": SPEC["components"]}).validate(data)
    assert data["displayName"] == "나무" and data["preferences"] == PREFS
    assert data["revision"] == before.json()["revision"] + 1
    assert data["updatedAt"] >= before.json()["updatedAt"]
    assert changed.headers["etag"] != before.headers["etag"]
    assert client.get(PATH).json() == data
    repeated = patch(client, {"displayName": "나무", "preferences": PREFS})
    assert repeated.json() == data and repeated.headers["etag"] == changed.headers["etag"]
    renamed = patch(client, {"displayName": "새 이름"})
    assert renamed.json()["preferences"] == PREFS
    replaced = patch(client, {"preferences": {key: False for key in PREFS}})
    assert replaced.json()["displayName"] == "새 이름"
    assert replaced.json()["preferences"] == {key: False for key in PREFS}


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"displayName": None},
        {"preferences": None},
        {"displayName": "a"},
        {"displayName": "x" * 31},
        {"displayName": "  "},
        {"displayName": "hello\nworld"},
        {"displayName": "<b>name</b>"},
        {"preferences": {}},
        {"preferences": {"largeText": True}},
        {"preferences": {**PREFS, "largeText": 1}},
        {"preferences": {**PREFS, "extra": False}},
        {"role": "content_admin"},
        {"email": "other@example.com"},
        {"emailVerified": True},
        {"display_name": "wrong alias"},
    ],
)
def test_invalid_patch_preserves_profile(logged, client, body):
    before = client.get(PATH)
    assert patch(client, body).status_code == 422
    assert client.get(PATH).json() == before.json()


@pytest.mark.parametrize("tag", [None, "*", 'W/"weak"', '"one", "two"', '"stale"'])
def test_preconditions_before_body(logged, client, tag):
    headers = test_policy_consents.headers(client)
    if tag is not None:
        headers["If-Match"] = tag
    response = client.patch(PATH, json={"displayName": "new name"}, headers=headers)
    expected = 428 if tag is None else 412 if tag == '"stale"' else 400
    assert response.status_code == expected


def test_stale_etag_rejected_even_for_same_value(logged, client):
    old = client.get(PATH).headers["etag"]
    assert patch(client, {"displayName": "new name"}, old).status_code == 200
    assert patch(client, {"displayName": "new name"}, old).status_code == 412


def test_failed_update_rolls_back(logged, client, monkeypatch):
    before = client.get(PATH)
    original = profile.user_output
    calls = 0

    def fail_after_change(user):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise ProblemError(503, "SERVICE_UNAVAILABLE", "test rollback")
        return original(user)

    monkeypatch.setattr(profile, "user_output", fail_after_change)
    assert patch(client, {"displayName": "rollback name"}).status_code == 503
    assert client.get(PATH).json() == before.json()


def test_policy_change_etag_and_reconsent(logged, client, monkeypatch):
    old = client.get(PATH).headers["etag"]
    monkeypatch.setenv("CURRENT_TERMS_VERSION", "updated-version")
    get_settings.cache_clear()
    assert patch(client, {"displayName": "new name"}, old).status_code == 412
    current = client.get(PATH)
    assert current.json()["policyConsentRequired"] is True
    assert patch(client, {"displayName": "new name"}).status_code == 200
    old = client.get(PATH).headers["etag"]
    assert test_policy_consents.accept(client).status_code == 204
    assert patch(client, {"displayName": "new name"}, old).status_code == 412


def test_patch_requires_auth_csrf_and_rejects_query(logged, client):
    assert client.patch(PATH, json={"displayName": "new name"}).status_code == 403
    assert (
        client.patch(
            PATH + "?userId=other",
            json={"displayName": "new name"},
            headers={
                **test_policy_consents.headers(client),
                "If-Match": client.get(PATH).headers["etag"],
            },
        ).status_code
        == 422
    )
    client.cookies.clear()
    assert client.patch(PATH, json={"displayName": "new name"}).status_code == 401


def test_postgresql_simultaneous_patch_has_one_winner(logged, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL locks")
    tag = client.get(PATH).headers["etag"]
    raw = client.cookies.get(auth.COOKIE)

    def run(name):
        with TestClient(create_app()) as device:
            device.cookies.set(auth.COOKIE, raw)
            return patch(device, {"displayName": name}, tag)

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(run, name) for name in ("first name", "second name")]
        results = [future.result(timeout=30) for future in futures]
    assert sorted(r.status_code for r in results) == [200, 412]
    winner = next(r for r in results if r.status_code == 200)
    assert client.get(PATH).json() == winner.json()
