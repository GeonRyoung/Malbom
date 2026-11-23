from alembic import context

from app.db import (  # noqa: F401
    analysis,
    attempt,
    auth,
    content,
    device,
    family,
    institution,
    institution_receipt,
    learning,
    practice,
    registration,
)
from app.db.base import Base
from app.db.engine import get_engine

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    context.configure(
        url=get_engine().url.render_as_string(hide_password=False),
        target_metadata=target_metadata,
        literal_binds=True,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    with get_engine().connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
