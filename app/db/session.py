import logging
from collections.abc import Iterator

from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.errors import service_unavailable
from app.db.engine import get_engine

logger = logging.getLogger(__name__)


def read_session() -> Iterator[Session]:
    try:
        engine = get_engine()
    except ValidationError:
        raise service_unavailable() from None
    try:
        with Session(engine) as session:
            yield session
    except SQLAlchemyError as exc:
        logger.warning("DB 읽기 실패: %s", type(exc).__name__)
        raise service_unavailable() from None
