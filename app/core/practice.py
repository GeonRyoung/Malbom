import hashlib
import json
import re
from datetime import datetime, timedelta

from fastapi import Request
from fastapi.responses import JSONResponse
from sqlalchemy import func, select, update

from app.core.auth import session_record, utc
from app.core.errors import ProblemError
from app.core.requests import UUID4_PATTERN
from app.db.auth import User
from app.db.practice import IdempotencyResult, PracticeSession


def database_now(db):
    if db.bind.dialect.name == "postgresql":
        return utc(db.scalar(select(func.clock_timestamp())))
    return utc(datetime.fromisoformat(db.scalar(select(func.strftime("%Y-%m-%d %H:%M:%f", "now")))))


def write_headers(request: Request):
    if request.url.path.endswith(("/complete", "/abandon")):
        tags = request.headers.getlist("if-match")
        if not tags:
            raise ProblemError(428, "PRECONDITION_REQUIRED", "최신 ETag가 필요합니다.")
        if len(tags) != 1 or not re.fullmatch(r'"[^"\r\n]+"', tags[0]):
            raise ProblemError(400, "BAD_REQUEST", "강한 ETag 한 개만 허용합니다.")
    keys = request.headers.getlist("idempotency-key")
    if len(keys) != 1 or not re.fullmatch(UUID4_PATTERN, keys[0]):
        raise ProblemError(422, "VALIDATION_ERROR", "UUID v4 Idempotency-Key가 필요합니다.")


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


def begin_write(db, request, body):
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
    else:
        # SQLite has a single writer; obtain its write lock before reading business state.
        db.execute(update(User).where(User.id == user_id).values(revision=User.revision))
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    record = session_record(db, request.state.auth_raw)
    if user is None or record is None or record.user_id != user_id:
        raise ProblemError(401, "AUTHENTICATION_REQUIRED", "로그인이 필요합니다.")
    time = database_now(db)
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


def save_result(db, request, fingerprint, row, body, headers, status_code):
    db.add(
        IdempotencyResult(
            user_id=row.user_id,
            key=request.headers["idempotency-key"],
            fingerprint=fingerprint,
            resource_id=row.id,
            body=body,
            headers=headers,
            status_code=status_code,
            expires_at=database_now(db) + timedelta(hours=24),
        )
    )
    return JSONResponse(body, status_code=status_code, headers=headers)
