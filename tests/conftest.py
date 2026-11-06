import os
from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.db.engine import get_engine
from app.db.readiness import make_alembic_config
from app.main import create_app

TEST_CSRF_SECRET = "test-only-secret-value-with-32-characters"


def clear_caches() -> None:
    if get_engine.cache_info().currsize:
        get_engine().dispose()
    get_engine.cache_clear()
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def isolated_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """개발자의 .env가 테스트에 영향을 주지 않게 한다."""
    monkeypatch.setitem(Settings.model_config, "env_file", None)
    for name in (
        "DATABASE_URL",
        "CSRF_SECRET_KEY",
        "ALLOWED_ORIGINS",
        "COOKIE_SECURE",
        "CURRENT_TERMS_VERSION",
        "CURRENT_PRIVACY_VERSION",
    ):
        monkeypatch.delenv(name, raising=False)
    clear_caches()
    yield
    clear_caches()


@pytest.fixture
def configured_env(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Iterator[None]:
    """마이그레이션을 적용하지 않은 빈 DB로 환경을 구성한다.

    TEST_DATABASE_URL이 있으면 해당 DB를, 없으면 임시 SQLite를 사용한다.
    """
    external_url = os.environ.get("TEST_DATABASE_URL")
    url = external_url or f"sqlite:///{(tmp_path / 'test.db').as_posix()}"
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("CSRF_SECRET_KEY", TEST_CSRF_SECRET)
    if external_url:
        command.downgrade(make_alembic_config(), "base")
    yield
    if external_url:
        command.downgrade(make_alembic_config(), "base")


@pytest.fixture
def migrated_env(configured_env: None) -> None:
    command.upgrade(make_alembic_config(), "head")


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app())
