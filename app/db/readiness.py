import logging
from functools import lru_cache
from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.db.engine import get_engine

logger = logging.getLogger(__name__)

MIGRATIONS_DIR = Path(__file__).resolve().parents[2] / "migrations"


def make_alembic_config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS_DIR).replace("%", "%%"))
    return config


@lru_cache(maxsize=1)
def expected_heads() -> frozenset[str]:
    # Migration source files are immutable in a deployed image. Cache only this
    # build metadata, never the live DB connection or applied migration state.
    return frozenset(ScriptDirectory.from_config(make_alembic_config()).get_heads())


def is_ready() -> bool:
    """필수 설정, DB 연결, 최신 마이그레이션 적용을 모두 만족하면 True를 반환한다."""
    try:
        engine = get_engine()
    except ValidationError as exc:
        # 오류 내용에 설정값이 포함될 수 있어 개수만 남긴다.
        logger.error("필수 설정 오류 %d건", exc.error_count())
        return False

    try:
        with engine.connect() as connection:
            applied = set(MigrationContext.configure(connection).get_current_heads())
    except SQLAlchemyError as exc:
        # 예외 메시지에 접속 정보가 포함될 수 있어 종류만 남긴다.
        logger.error("DB 연결 실패 %s", type(exc).__name__)
        return False

    expected = expected_heads()
    if applied != expected:
        logger.error("마이그레이션 미적용 applied=%s expected=%s", applied, expected)
        return False
    return True
