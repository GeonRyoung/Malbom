from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import event, func, insert, select, update

from app.core import auth
from app.db.auth import RateBucket
from app.db.engine import get_engine


def test_different_expired_bucket_refreshes_do_not_deadlock(migrated_env):
    engine = get_engine()
    if engine.dialect.name != "postgresql":
        pytest.skip("PostgreSQL row-lock concurrency")
    for key in ("alpha", "beta"):
        auth.rate_limit("cleanup-test", key, 10)
    with auth.transaction() as db:
        db.execute(update(RateBucket).values(window=0))
    both_updated = Barrier(2)

    def synchronize(connection, cursor, statement, params, context, executemany):
        if statement.startswith("INSERT INTO rate_buckets"):
            both_updated.wait(timeout=10)

    event.listen(engine, "after_cursor_execute", synchronize)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            list(pool.map(lambda key: auth.rate_limit("cleanup-test", key, 10), ["alpha", "beta"]))
    finally:
        event.remove(engine, "after_cursor_execute", synchronize)
    with auth.transaction() as db:
        rows = db.scalars(select(RateBucket)).all()
        assert len(rows) == 2 and all(row.count == 1 and row.window > 0 for row in rows)


def test_cleanup_is_bounded_and_current_limit_still_enforced(migrated_env):
    with auth.transaction() as db:
        db.execute(
            insert(RateBucket),
            [
                {"key": f"{i:064x}", "window": 0, "count": 1}
                for i in range(auth.RATE_CLEANUP_BATCH + 1)
            ],
        )
    auth.rate_limit("cleanup-test", "active", 1)
    with auth.transaction() as db:
        assert (
            db.scalar(select(func.count()).select_from(RateBucket).where(RateBucket.window == 0))
            == 1
        )
    with pytest.raises(auth.ProblemError) as error:
        auth.rate_limit("cleanup-test", "active", 1)
    assert error.value.code == "RATE_LIMITED"
    with auth.transaction() as db:
        rows = db.scalars(select(RateBucket)).all()
        assert len(rows) == 1 and rows[0].count == 2
