import re

import pytest
from alembic import command
from fastapi.testclient import TestClient

from app.db import readiness

UUID4 = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
PATH = "/api/v1/health"


def assert_unavailable(response) -> None:
    assert response.status_code == 503
    assert response.headers["content-type"] == "application/problem+json"
    body = response.json()
    assert body["code"] == "SERVICE_UNAVAILABLE"
    assert body["instance"] == PATH
    assert body["requestId"] == response.headers["x-request-id"]


def test_ready_returns_contract_body_and_headers(migrated_env: None, client: TestClient) -> None:
    response = client.get(PATH)

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "malbom-was",
        "contractVersion": "0.2.5",
    }
    assert UUID4.match(response.headers["x-request-id"])
    assert response.headers["cache-control"] == "no-store"


def test_unapplied_migration_returns_503(configured_env: None, client: TestClient) -> None:
    assert_unavailable(client.get(PATH))


def test_unreachable_db_returns_503_without_leaking_secret(
    monkeypatch: pytest.MonkeyPatch, client: TestClient
) -> None:
    secret = "do-not-leak-this-password"
    monkeypatch.setenv("DATABASE_URL", f"postgresql+psycopg://malbom:{secret}@127.0.0.1:1/malbom")
    monkeypatch.setenv("CSRF_SECRET_KEY", "test-only-secret-value-with-32-characters")

    response = client.get(PATH)

    assert_unavailable(response)
    assert secret not in response.text
    assert "127.0.0.1" not in response.text


def test_missing_required_setting_returns_503(client: TestClient) -> None:
    assert_unavailable(client.get(PATH))


def test_short_csrf_secret_returns_503(monkeypatch: pytest.MonkeyPatch, client: TestClient) -> None:
    monkeypatch.setenv("DATABASE_URL", "sqlite://")
    monkeypatch.setenv("CSRF_SECRET_KEY", "too-short")

    assert_unavailable(client.get(PATH))


def test_build_metadata_cached_but_live_revision_is_always_checked(
    migrated_env, client, monkeypatch
):
    readiness.expected_heads.cache_clear()
    original = readiness.ScriptDirectory.from_config
    discoveries = []

    def discover(config):
        discoveries.append(True)
        return original(config)

    monkeypatch.setattr(readiness.ScriptDirectory, "from_config", discover)
    try:
        assert client.get(PATH).status_code == 200
        assert client.get(PATH).status_code == 200
        assert len(discoveries) == 1
        # A cached successful health result must never hide rollback/migration state.
        command.downgrade(readiness.make_alembic_config(), "0008")
        assert_unavailable(client.get(PATH))
        command.upgrade(readiness.make_alembic_config(), "head")
        assert client.get(PATH).status_code == 200
    finally:
        readiness.expected_heads.cache_clear()
