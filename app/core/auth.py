import base64
import hashlib
import hmac
import re
import secrets
from contextlib import contextmanager, nullcontext
from datetime import UTC, datetime, timedelta

from fastapi import Request, Response
from pydantic import ValidationError
from sqlalchemy import case, delete, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import ProblemError, service_unavailable
from app.db.auth import AuthSession, RateBucket, User
from app.db.engine import get_engine

COOKIE = "malbom_session"
IDLE = timedelta(minutes=30)
ABSOLUTE = timedelta(hours=24)
TOKEN_PATTERN = r"^[A-Za-z0-9_-]{43}$"
RATE_CLEANUP_BATCH = 500


def now() -> datetime:
    return datetime.now(UTC)


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def timestamp(value: datetime) -> str:
    return utc(value).isoformat().replace("+00:00", "Z")


def token_hash(raw: str) -> str:
    return hashlib.sha256(raw.encode("ascii")).hexdigest()


def auth_settings():
    try:
        return get_settings()
    except ValidationError:
        raise service_unavailable() from None


def csrf_token(raw: str) -> str:
    key = auth_settings().csrf_secret_key.get_secret_value().encode()
    return (
        base64.urlsafe_b64encode(hmac.digest(key, raw.encode("ascii"), "sha256"))
        .decode()
        .rstrip("=")
    )


@contextmanager
def transaction():
    try:
        engine = get_engine()
    except ValidationError:
        raise service_unavailable() from None
    try:
        with Session(engine, expire_on_commit=False) as db, db.begin():
            yield db
    except SQLAlchemyError:
        # SQL 파라미터와 세션 비밀값을 로그에 기록하지 않는다.
        raise service_unavailable() from None


def fail_csrf() -> ProblemError:
    return ProblemError(403, "CSRF_FAILED", "보안 토큰을 다시 확인해 주세요.")


def session_record(db: Session, raw: str | None, *, lock: bool = False) -> AuthSession | None:
    if raw is None or not re.fullmatch(TOKEN_PATTERN, raw):
        return None
    statement = select(AuthSession).where(AuthSession.token_hash == token_hash(raw))
    if lock:
        statement = statement.with_for_update()
    record = db.scalar(statement)
    if record is None or min(utc(record.expires_at), utc(record.absolute_expires_at)) <= now():
        return None
    if record.user_id is not None:
        user = db.get(User, record.user_id)
        if user is None or not user.email_verified:
            return None
    return record


def new_session(db: Session, user_id: str | None = None) -> tuple[str, AuthSession]:
    raw = secrets.token_urlsafe(32)
    time = now()
    return raw, store_session(db, raw, user_id, time)


def store_session(db: Session, raw: str, user_id: str | None, time: datetime) -> AuthSession:
    record = AuthSession(
        token_hash=token_hash(raw),
        user_id=user_id,
        created_at=time,
        expires_at=time + IDLE,
        absolute_expires_at=time + (ABSOLUTE if user_id else IDLE),
    )
    db.add(record)
    return record


def set_cookie(response: Response, raw: str, *, authenticated: bool) -> None:
    response.set_cookie(
        COOKIE,
        raw,
        max_age=86400 if authenticated else 1800,
        httponly=True,
        secure=auth_settings().cookie_secure,
        samesite="lax",
        path="/",
    )


def rate_limit(scope: str, key: str, limit: int) -> None:
    time = now().timestamp()
    window = int(time // 60)
    secret = auth_settings().csrf_secret_key.get_secret_value().encode()
    bucket_key = hmac.digest(secret, f"rate:{scope}:{key}".encode(), "sha256").hex()
    with transaction() as db:
        insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
        statement = insert(RateBucket).values(key=bucket_key, window=window, count=1)
        count = db.scalar(
            statement.on_conflict_do_update(
                index_elements=["key"],
                set_={
                    # A request timestamped before a minute boundary may acquire the
                    # row after a newer request. Never rewind/reset that newer bucket.
                    "window": case((RateBucket.window > window, RateBucket.window), else_=window),
                    "count": case((RateBucket.window >= window, RateBucket.count + 1), else_=1),
                },
            ).returning(RateBucket.count)
        )
        # Another request can be refreshing a different expired bucket. Waiting for
        # that row after locking our own creates an A->B / B->A deadlock. Cleanup is
        # best-effort: skip in-use rows and cap work without weakening the counter.
        expired = (
            select(RateBucket.key)
            .where(RateBucket.window < window - 1)
            .order_by(RateBucket.key)
            .limit(RATE_CLEANUP_BATCH)
            .with_for_update(skip_locked=True)
        )
        db.execute(delete(RateBucket).where(RateBucket.key.in_(expired)))
    if count > limit:
        raise ProblemError(
            429,
            "RATE_LIMITED",
            "잠시 후 다시 시도해 주세요.",
            headers={"Retry-After": str(max(1, 60 - int(time % 60)))},
        )


def prepare_request(
    request: Request, audience: str = "public", operation: str | None = None
) -> None:
    raw = request.cookies.get(COOKIE)
    request.state.auth_raw = raw
    request.state.auth_user_id = None
    record = None
    if raw and re.fullmatch(TOKEN_PATTERN, raw):
        with transaction() as db:
            record = session_record(db, raw)
            if record:
                request.state.auth_user_id = record.user_id
                if record.user_id is not None:
                    from app.core.institution import check_device_session

                    request.state.device_learner_id = check_device_session(db, record, operation)
    if audience in ("member", "admin") and (record is None or record.user_id is None):
        raise ProblemError(401, "AUTHENTICATION_REQUIRED", "로그인이 필요합니다.")
    if request.method in ("POST", "PATCH", "PUT", "DELETE") and audience != "public":
        origins = request.headers.getlist("origin")
        tokens = request.headers.getlist("x-csrf-token")
        if (
            record is None
            or len(origins) != 1
            or origins[0] not in auth_settings().allowed_origins
            or len(tokens) != 1
            or not re.fullmatch(TOKEN_PATTERN, tokens[0])
            or not hmac.compare_digest(tokens[0], csrf_token(raw))
        ):
            raise fail_csrf()
    if audience == "admin":
        with transaction() as db:
            user = db.get(User, record.user_id)
            if user is None or user.role != "content_admin":
                raise ProblemError(403, "FORBIDDEN", "권한이 없습니다.")
    ip = request.client.host if request.client else "unknown"
    # IP는 ASGI 서버의 신뢰 proxy 설정을 거친 peer만 사용한다.
    if request.url.path == "/api/v1/auth/csrf":
        rate_limit("csrf-ip", ip, 60)
    elif request.url.path == "/api/v1/auth/login":
        rate_limit("login-ip", ip, 10)
    elif request.url.path == "/api/v1/auth/logout":
        rate_limit("logout-ip", ip, 60)
    elif request.url.path in {
        "/api/v1/auth/registrations",
        "/api/v1/auth/email-verifications",
        "/api/v1/auth/password-resets",
    }:
        rate_limit("mail-request-ip", ip, 10)
    elif request.url.path in {
        "/api/v1/auth/email-verifications/confirm",
        "/api/v1/auth/password-resets/confirm",
    }:
        rate_limit("mail-confirm-ip", ip, 10)
    elif request.method in ("POST", "PATCH", "PUT", "DELETE") and audience in ("member", "admin"):
        rate_limit("member-write", record.user_id, 30 if audience == "admin" else 60)
    elif request.method == "GET" and record is not None and record.user_id is not None:
        if request.url.path != "/api/v1/health":
            rate_limit("member-get", record.user_id, 120)


def refresh_idle(request: Request, response: Response) -> None:
    if (
        not 200 <= response.status_code < 300
        or not request.state.auth_user_id
        or request.url.path
        in {"/api/v1/auth/csrf", "/api/v1/health", "/api/v1/auth/login", "/api/v1/auth/logout"}
    ):
        return
    time = now()
    candidate = time + IDLE
    current_db = getattr(request.state, "institution_transaction", None)
    with nullcontext(current_db) if current_db is not None else transaction() as db:
        if learner_id := getattr(request.state, "device_learner_id", None):
            from app.db.device import DeviceBinding

            db.execute(
                update(DeviceBinding)
                .where(
                    DeviceBinding.learner_id == learner_id,
                    DeviceBinding.session_hash == token_hash(request.state.auth_raw),
                    DeviceBinding.last_seen_at.is_(None) | (DeviceBinding.last_seen_at < time),
                )
                .values(last_seen_at=time)
            )
        # 폐기/만료된 세션을 되살리거나 동시 요청으로 기한을 뒤로 줄이지 않는다.
        db.execute(
            update(AuthSession)
            .where(
                AuthSession.token_hash == token_hash(request.state.auth_raw),
                AuthSession.expires_at > time,
                AuthSession.absolute_expires_at > time,
                AuthSession.expires_at < candidate,
            )
            .values(
                expires_at=case(
                    (AuthSession.absolute_expires_at < candidate, AuthSession.absolute_expires_at),
                    else_=candidate,
                )
            )
        )
