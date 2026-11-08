from datetime import timedelta
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.practice import REPLAY_CLEANUP_BATCH, database_now
from app.db.auth import User
from app.db.engine import get_engine
from app.db.practice import IdempotencyResult, PracticeSession
from app.db.seed import CONTENT_ID
from tests import test_practice

auth_env = test_practice.auth_env
password_hash = test_practice.password_hash
practice_env = test_practice.practice_env
create = test_practice.create


def test_cleanup_is_bounded_scoped_and_transactional(practice_env, client, auth_env):
    key = str(uuid4())
    created = create(client, practice_env, key=key)
    assert created.status_code == 201
    other_id = str(uuid4())
    with Session(get_engine()) as db, db.begin():
        db.add(
            User(
                id=other_id,
                email="cleanup-other@example.com",
                password_hash="unused",
                display_name="Other",
            )
        )
        db.flush()
        expiry = database_now(db) - timedelta(seconds=1)
        for owner, count in [(auth_env, REPLAY_CLEANUP_BATCH + 1), (other_id, 1)]:
            for _ in range(count):
                db.add(
                    IdempotencyResult(
                        user_id=owner,
                        key=str(uuid4()),
                        fingerprint="f" * 64,
                        content_id=CONTENT_ID,
                        status_code=201,
                        body={},
                        headers={},
                        expires_at=expiry,
                    )
                )

    def expired_count(db, owner):
        return db.scalar(
            select(func.count())
            .select_from(IdempotencyResult)
            .where(IdempotencyResult.user_id == owner, IdempotencyResult.expires_at <= expiry)
        )

    # A rejected mutation must roll back cache cleanup with the business transaction.
    rejected = create(client, practice_env, key=key, revision=2)
    assert rejected.status_code == 409
    with Session(get_engine()) as db:
        assert expired_count(db, auth_env) == REPLAY_CLEANUP_BATCH + 1

    replay = create(client, practice_env, key=key)
    assert replay.status_code == 201 and replay.json() == created.json()
    assert replay.headers["idempotency-replayed"] == "true"
    with Session(get_engine()) as db:
        assert expired_count(db, auth_env) == 1
        assert expired_count(db, other_id) == 1
        assert db.get(IdempotencyResult, (auth_env, key)) is not None
        assert db.get(PracticeSession, created.json()["id"]) is not None
