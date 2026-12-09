import hashlib
import json
from datetime import datetime, timedelta

from fastapi.responses import JSONResponse
from sqlalchemy import delete, func, select

from app.core.account_security import authenticated_user_for_update
from app.core.auth import utc
from app.core.errors import ProblemError
from app.db.practice import IdempotencyResult, PracticeSession

REPLAY_CLEANUP_BATCH = 100


def database_now(db):
    if db.bind.dialect.name == "postgresql":
        return utc(db.scalar(select(func.clock_timestamp())))
    return utc(datetime.fromisoformat(db.scalar(select(func.strftime("%Y-%m-%d %H:%M:%f", "now")))))


def not_found():
    return ProblemError(404, "NOT_FOUND", "요청한 정보를 찾을 수 없습니다.")


def owned_session(db, user_id, session_id, *, lock=False):
    stmt = select(PracticeSession).where(
        PracticeSession.id == session_id, PracticeSession.user_id == user_id
    )
    row = db.scalar(stmt.with_for_update() if lock else stmt)
    if row is None:
        raise not_found()
    return row


def begin_write(db, request, body, *, admin=False):
    user_id = request.state.auth_user_id
    key = request.headers["idempotency-key"]
    fingerprint = hashlib.sha256(
        json.dumps(
            [request.method, request.url.path, body, request.headers.get("if-match")],
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
        ).encode()
    ).hexdigest()
    # Transaction-scoped lock is released on both rollback and commit. Hash collisions
    # only produce a retry, never a wrong replay. No process-local mutex is used.
    if db.bind.dialect.name == "postgresql":
        lock_key = int.from_bytes(
            hashlib.sha256(f"idem:{user_id}:{key}".encode()).digest()[:8], signed=True
        )
        if not db.scalar(select(func.pg_try_advisory_xact_lock(lock_key))):
            raise ProblemError(
                409,
                "IDEMPOTENCY_IN_PROGRESS",
                "처리 중인 요청입니다.",
                headers={"Retry-After": "1"},
            )
    # Share the account-write lock and session revalidation with profile/password
    # changes. The idempotency advisory lock must remain before this user lock.
    user = authenticated_user_for_update(db, request)
    if admin and user.role != "content_admin":
        raise ProblemError(403, "FORBIDDEN", "관리자 권한이 필요합니다.")
    time = database_now(db)
    # The user lock serializes cleanup with every writer in this namespace.
    # Remove only expired response copies, never the underlying practice data.
    expired = (
        select(IdempotencyResult.key)
        .where(IdempotencyResult.user_id == user_id, IdempotencyResult.expires_at <= time)
        .order_by(IdempotencyResult.expires_at, IdempotencyResult.key)
        .limit(REPLAY_CLEANUP_BATCH)
    )
    db.execute(
        delete(IdempotencyResult).where(
            IdempotencyResult.user_id == user_id, IdempotencyResult.key.in_(expired)
        )
    )
    saved = db.get(IdempotencyResult, (user_id, key))
    if saved is not None and utc(saved.expires_at) <= time:
        db.delete(saved)
        db.flush()
        saved = None
    if saved is not None:
        if saved.fingerprint != fingerprint:
            raise ProblemError(
                409, "IDEMPOTENCY_KEY_REUSED", "다른 요청에는 새 멱등 키를 사용해 주세요."
            )
        if saved.resource_id is not None:
            owned_session(db, user_id, saved.resource_id)
        return (
            user,
            time,
            fingerprint,
            JSONResponse(
                saved.body,
                status_code=saved.status_code,
                headers={**saved.headers, "Idempotency-Replayed": "true"},
            ),
        )
    return user, time, fingerprint, None


def save_result(db, request, fingerprint, row, body, headers, status_code, *, content=False):
    db.add(
        IdempotencyResult(
            user_id=request.state.auth_user_id,
            key=request.headers["idempotency-key"],
            fingerprint=fingerprint,
            resource_id=None if content else row.id,
            content_id=row.id if content else None,
            body=body,
            headers=headers,
            status_code=status_code,
            expires_at=database_now(db) + timedelta(hours=24),
        )
    )
    return JSONResponse(body, status_code=status_code, headers=headers)
