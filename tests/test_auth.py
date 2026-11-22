import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi import Depends
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import auth
from app.core.config import Settings, get_settings
from app.core.passwords import hasher
from app.core.requests import ContractRoute, no_query
from app.db.auth import AuthSession, RateBucket, User
from app.db.engine import get_engine
from app.main import create_app
from tests.test_errors import assert_problem

ORIGIN = "http://localhost:5173"
PASSWORD = "a test-only password 123!"
EMAIL = "learner@example.com"


@pytest.fixture(scope="session")
def password_hash():
    return hasher.hash(PASSWORD)


@pytest.fixture
def auth_env(migrated_env, monkeypatch, password_hash):
    monkeypatch.setenv("ALLOWED_ORIGINS", ORIGIN)
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("CURRENT_TERMS_VERSION", "test-terms-1")
    monkeypatch.setenv("CURRENT_PRIVACY_VERSION", "test-privacy-1")
    get_settings.cache_clear()
    with Session(get_engine()) as db, db.begin():
        user = User(
            email=EMAIL,
            password_hash=password_hash,
            display_name="테스트 회원",
            email_verified=True,
            terms_version="test-terms-1",
            privacy_version="test-privacy-1",
        )
        db.add(user)
        db.flush()
        user_id = user.id
    return user_id


def csrf(client):
    response = client.get("/api/v1/auth/csrf")
    assert response.status_code == 200, response.text
    return response.json()["csrfToken"]


def sign_in(client, *, email=EMAIL, password=PASSWORD):
    token = csrf(client)
    return client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
        headers={"Origin": ORIGIN, "X-CSRF-Token": token},
    )


def get_record(client):
    with Session(get_engine()) as db:
        return db.get(AuthSession, auth.token_hash(client.cookies.get(auth.COOKIE)))


def test_csrf_stable_anonymous_cookie_and_hash(auth_env, client):
    first = client.get("/api/v1/auth/csrf")
    raw = client.cookies.get(auth.COOKIE)
    assert len(raw) == 43 and raw not in first.text
    assert first.json()["authenticated"] is False and first.json()["userId"] is None
    header = first.headers["set-cookie"]
    assert "HttpOnly" in header and "SameSite=lax" in header and "Max-Age=1800" in header
    assert "Domain=" not in header and first.headers["cache-control"] == "no-store"
    record = get_record(client)
    assert record.token_hash != raw and len(record.token_hash) == 64
    assert auth.utc(record.expires_at) - auth.utc(record.created_at) == timedelta(minutes=30)
    second = client.get("/api/v1/auth/csrf")
    assert first.json() == second.json()
    assert "set-cookie" not in second.headers


def test_login_rotates_session_and_get_me(auth_env, client):
    old_token = csrf(client)
    old_raw = client.cookies.get(auth.COOKIE)
    response = sign_in(client, email=EMAIL.upper())
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["user"]["id"] == auth_env
    assert body["user"]["email"] == EMAIL
    assert body["user"]["policyConsentRequired"] is False
    assert body["csrfToken"] != old_token
    assert client.cookies.get(auth.COOKIE) != old_raw
    assert "Max-Age=86400" in response.headers["set-cookie"]
    assert PASSWORD not in response.text and "passwordHash" not in response.text
    with Session(get_engine()) as db:
        assert db.get(AuthSession, auth.token_hash(old_raw)) is None
    profile = client.get("/api/v1/users/me")
    assert profile.status_code == 200 and profile.json() == body["user"]
    assert profile.headers["etag"] == f'"profile:{auth_env}:r1:pc0"'
    check = client.get("/api/v1/auth/csrf").json()
    assert check["userId"] == auth_env and check["csrfToken"] == body["csrfToken"]
    with TestClient(create_app()) as other:
        other.cookies.set(auth.COOKIE, old_raw)
        assert other.get("/api/v1/users/me").status_code == 401


@pytest.mark.parametrize("email,password", [(EMAIL, "wrong"), ("absent@example.com", PASSWORD)])
def test_invalid_login_same_error(auth_env, client, email, password):
    response = sign_in(client, email=email, password=password)
    assert_problem(response, status=401, code="INVALID_CREDENTIALS", instance="/api/v1/auth/login")
    assert response.headers["www-authenticate"] == "Session"


def test_unverified_blocked_only_after_matching_password(auth_env, client):
    with Session(get_engine()) as db, db.begin():
        db.get(User, auth_env).email_verified = False
    assert sign_in(client, password="wrong").status_code == 401
    response = sign_in(client)
    assert response.status_code == 403
    assert response.json()["code"] == "EMAIL_VERIFICATION_REQUIRED"


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Origin": "http://evil.example"},
        {"Origin": "null"},
        {"Origin": ORIGIN, "X-CSRF-Token": "bad"},
    ],
)
def test_csrf_origin_before_body_validation(auth_env, client, headers):
    csrf(client)
    response = client.post("/api/v1/auth/login", json={}, headers=headers)
    assert_problem(response, status=403, code="CSRF_FAILED", instance="/api/v1/auth/login")


def test_auth_error_precedence_and_no_input_leaks(auth_env, client):
    assert client.get("/api/v1/users/me?bad=1").status_code == 401
    assert (
        client.post(
            "/api/v1/auth/login", content="{", headers={"Content-Type": "application/json"}
        ).status_code
        == 400
    )
    assert client.post("/api/v1/auth/login", content="x").status_code == 415
    token = csrf(client)
    headers = {"Origin": ORIGIN, "X-CSRF-Token": token}
    response = client.post(
        "/api/v1/auth/login",
        json={"email": " bad@example.com", "password": PASSWORD},
        headers=headers,
    )
    assert response.status_code == 422 and PASSWORD not in response.text
    for body in (
        {"email": EMAIL, "password": PASSWORD, "role": "content_admin"},
        {"email": EMAIL, "password": 123},
        {"email": EMAIL, "password": ""},
    ):
        assert client.post("/api/v1/auth/login", json=body, headers=headers).status_code == 422


def test_logout_only_current_device_and_stale_token_rejected(auth_env, client):
    first = sign_in(client).json()
    raw = client.cookies.get(auth.COOKIE)
    with TestClient(create_app()) as other:
        assert sign_in(other).status_code == 200
        response = client.post(
            "/api/v1/auth/logout", headers={"Origin": ORIGIN, "X-CSRF-Token": first["csrfToken"]}
        )
        assert response.status_code == 204 and response.content == b""
        assert "Max-Age=0" in response.headers["set-cookie"]
        assert client.get("/api/v1/users/me").status_code == 401
        assert other.get("/api/v1/users/me").status_code == 200
        client.cookies.set(auth.COOKIE, raw)
        assert (
            client.post(
                "/api/v1/auth/logout",
                headers={"Origin": ORIGIN, "X-CSRF-Token": first["csrfToken"]},
            ).status_code
            == 403
        )


def test_idle_refresh_only_success_and_not_csrf_or_health(auth_env, client, monkeypatch):
    start = datetime(2030, 1, 1, tzinfo=UTC)
    monkeypatch.setattr(auth, "now", lambda: start)
    assert sign_in(client).status_code == 200
    initial = auth.utc(get_record(client).expires_at)
    monkeypatch.setattr(auth, "now", lambda: start + timedelta(minutes=10))
    for path in (
        "/api/v1/auth/csrf",
        "/api/v1/health",
        "/api/v1/users/me?bad=1",
        "/api/v1/contents/bad",
    ):
        client.get(path)
        assert auth.utc(get_record(client).expires_at) == initial
    assert client.get("/api/v1/contents").status_code == 200
    assert auth.utc(get_record(client).expires_at) == start + timedelta(minutes=40)
    profile = client.get("/api/v1/users/me")
    assert profile.headers["etag"] == f'"profile:{auth_env}:r1:pc0"'


@pytest.mark.parametrize("authenticated", [False, True])
def test_session_expiry_boundary(auth_env, client, monkeypatch, authenticated):
    start = datetime(2030, 1, 1, tzinfo=UTC)
    monkeypatch.setattr(auth, "now", lambda: start)
    token = sign_in(client).json()["csrfToken"] if authenticated else csrf(client)
    raw = client.cookies.get(auth.COOKIE)
    monkeypatch.setattr(auth, "now", lambda: start + timedelta(minutes=30))
    assert client.get("/api/v1/users/me").status_code == 401
    assert (
        client.post(
            "/api/v1/auth/logout", headers={"Origin": ORIGIN, "X-CSRF-Token": token}
        ).status_code
        == 403
    )
    response = client.get("/api/v1/auth/csrf")
    assert response.json()["authenticated"] is False
    assert client.cookies.get(auth.COOKIE) != raw


def test_absolute_expiry_caps_idle_extension(auth_env, client, monkeypatch):
    assert sign_in(client).status_code == 200
    record = get_record(client)
    absolute = auth.utc(record.absolute_expires_at)
    with Session(get_engine()) as db, db.begin():
        db.get(AuthSession, record.token_hash).expires_at = absolute - timedelta(minutes=1)
    monkeypatch.setattr(auth, "now", lambda: absolute - timedelta(minutes=10))
    assert client.get("/api/v1/users/me").status_code == 200
    assert auth.utc(get_record(client).expires_at) == absolute
    monkeypatch.setattr(auth, "now", lambda: absolute)
    assert client.get("/api/v1/users/me").status_code == 401


def test_user_change_revocation_and_policy_etag(auth_env, client):
    assert sign_in(client).status_code == 200
    with Session(get_engine()) as db, db.begin():
        user = db.get(User, auth_env)
        user.terms_version = "older"
        user.role = "content_admin"
        user.revision += 1
    result = client.get("/api/v1/users/me")
    assert result.json()["policyConsentRequired"] is True
    assert result.json()["role"] == "content_admin"
    assert result.headers["etag"] == f'"profile:{auth_env}:r2:pc1"'
    with Session(get_engine()) as db, db.begin():
        db.get(User, auth_env).email_verified = False
    assert client.get("/api/v1/users/me").status_code == 401
    assert client.get("/api/v1/auth/csrf").json()["authenticated"] is False


def test_login_rate_limit_normalized_email_and_shared_clients(auth_env, client, monkeypatch):
    start = datetime(2030, 1, 1, tzinfo=UTC)
    monkeypatch.setattr(auth, "now", lambda: start)
    for _ in range(5):
        assert sign_in(client, email=EMAIL.upper(), password="wrong").status_code == 401
    with TestClient(create_app()) as other:
        response = sign_in(other, password="wrong")
        assert response.status_code == 429 and response.headers["retry-after"] == "60"
    with Session(get_engine()) as db:
        assert all(
            EMAIL not in row.key and len(row.key) == 64 for row in db.scalars(select(RateBucket))
        )
    monkeypatch.setattr(auth, "now", lambda: start + timedelta(minutes=1))
    assert sign_in(client).status_code == 200


def test_login_ip_limit_ignores_forwarded_headers(auth_env, client):
    token = csrf(client)
    for index in range(10):
        response = client.post(
            "/api/v1/auth/login",
            json={"email": f"missing{index}@example.com", "password": "wrong"},
            headers={"Origin": ORIGIN, "X-CSRF-Token": token, "X-Forwarded-For": f"1.2.3.{index}"},
        )
        assert response.status_code == 401
    assert sign_in(client).status_code == 429


def test_atomic_rate_count(auth_env):
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(lambda _: auth.rate_limit("concurrent", "same", 100), range(12)))
    with Session(get_engine()) as db:
        assert db.scalar(select(RateBucket.count)) == 12


def test_secure_cookie_and_missing_policy_configuration(auth_env, monkeypatch):
    monkeypatch.setenv("COOKIE_SECURE", "true")
    monkeypatch.delenv("CURRENT_TERMS_VERSION")
    get_settings.cache_clear()
    with TestClient(create_app(), base_url="https://testserver") as client:
        response = client.get("/api/v1/auth/csrf")
        assert "Secure" in response.headers["set-cookie"]
        assert sign_in(client).json()["user"]["policyConsentRequired"] is True


def test_admin_audience_checks_current_role(auth_env):
    app = create_app()
    app.router.route_class = ContractRoute

    @app.get("/admin-test", openapi_extra={"x-audience": "admin"}, dependencies=[Depends(no_query)])
    def admin_test():
        return {"ok": True}

    with TestClient(app) as client:
        assert client.get("/admin-test?bad=1").status_code == 401
        assert sign_in(client).status_code == 200
        assert client.get("/admin-test?bad=1").status_code == 403
        with Session(get_engine()) as db, db.begin():
            db.get(User, auth_env).role = "content_admin"
        assert client.get("/admin-test").status_code == 200


def test_auth_success_responses_match_contract(auth_env, client):
    spec = json.loads(
        (Path(__file__).resolve().parents[1] / "contracts/openapi.draft.json").read_text(
            encoding="utf-8"
        )
    )
    responses = [
        ("/api/v1/auth/csrf", "get", client.get("/api/v1/auth/csrf")),
        ("/api/v1/auth/login", "post", sign_in(client)),
        ("/api/v1/users/me", "get", client.get("/api/v1/users/me")),
    ]
    for path, method, response in responses:
        assert response.status_code == 200
        schema = spec["paths"][path][method]["responses"]["200"]["content"]["application/json"][
            "schema"
        ]
        Draft202012Validator({**schema, "components": spec["components"]}).validate(response.json())


def test_anonymous_logout_and_duplicate_security_headers(auth_env, client):
    token = csrf(client)
    headers = [("Origin", ORIGIN), ("Origin", ORIGIN), ("X-CSRF-Token", token)]
    assert client.post("/api/v1/auth/logout", headers=headers).status_code == 403
    response = client.post("/api/v1/auth/logout", headers={"Origin": ORIGIN, "X-CSRF-Token": token})
    assert response.status_code == 204


def test_csrf_limit_and_anonymous_lifetime_not_extended(auth_env, client, monkeypatch):
    start = datetime(2030, 1, 1, tzinfo=UTC)
    monkeypatch.setattr(auth, "now", lambda: start)
    csrf(client)
    initial = get_record(client).expires_at
    for _ in range(59):
        csrf(client)
    assert client.get("/api/v1/auth/csrf").status_code == 429
    monkeypatch.setattr(auth, "now", lambda: start + timedelta(minutes=1))
    csrf(client)
    assert get_record(client).expires_at == initial


def test_user_context_changes_after_relogin(auth_env, client, password_hash):
    first = sign_in(client).json()
    with Session(get_engine()) as db, db.begin():
        other = User(
            email="other@example.com",
            password_hash=password_hash,
            display_name="다른 회원",
            email_verified=True,
        )
        db.add(other)
        db.flush()
        other_id = other.id
    second = sign_in(client, email="other@example.com").json()
    assert second["user"]["id"] == other_id
    assert second["csrfToken"] != first["csrfToken"]
    assert client.get("/api/v1/auth/csrf").json()["userId"] == other_id
    assert (
        client.post(
            "/api/v1/auth/logout", headers={"Origin": ORIGIN, "X-CSRF-Token": first["csrfToken"]}
        ).status_code
        == 403
    )


@pytest.mark.parametrize(
    "origin",
    ["*", "null", "https://example.com/path", "https://u@example.com", "https://*.example.com"],
)
def test_invalid_allowlist_config_rejected(origin):
    with pytest.raises(ValidationError):
        Settings(database_url="sqlite://", csrf_secret_key="s" * 32, allowed_origins=[origin])


def test_postgresql_concurrent_session_rotation(auth_env, client):
    if get_engine().dialect.name != "postgresql":
        pytest.skip("PostgreSQL row-lock integration test")
    token = csrf(client)
    raw = client.cookies.get(auth.COOKIE)

    def attempt(_):
        with TestClient(create_app()) as other:
            other.cookies.set(auth.COOKIE, raw)
            return other.post(
                "/api/v1/auth/login",
                json={"email": EMAIL, "password": PASSWORD},
                headers={"Origin": ORIGIN, "X-CSRF-Token": token},
            ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert sorted(results) == [200, 403]


def test_password_is_verified_without_trimming_or_unicode_normalization(auth_env, client):
    raw = "  raw password 나무  "
    with Session(get_engine()) as db, db.begin():
        user = db.get(User, auth_env)
        user.password_hash = hasher.hash(raw)
        user.display_name = "  나무  "
    assert sign_in(client, password=raw.strip()).status_code == 401
    assert sign_in(client, password="  raw password 나무  ").status_code == 401
    response = sign_in(client, password=raw)
    assert response.status_code == 200
    assert response.json()["user"]["displayName"] == "나무"


def test_csrf_unconfigured_database_returns_safe_503(client):
    assert_problem(
        client.get("/api/v1/auth/csrf"),
        status=503,
        code="SERVICE_UNAVAILABLE",
        instance="/api/v1/auth/csrf",
    )
