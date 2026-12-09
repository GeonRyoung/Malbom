from datetime import timedelta
from math import ceil

from sqlalchemy import delete, select, update

from app.core import auth, signup
from app.core.errors import ProblemError
from app.core.passwords import hasher, verify_password
from app.db.auth import AuthSession, PasswordFailure, User


def authenticated_user_for_update(db, request):
    user_id = request.state.auth_user_id
    if db.bind.dialect.name == "sqlite":
        db.execute(update(User).where(User.id == user_id).values(revision=User.revision))
    user = db.scalar(select(User).where(User.id == user_id).with_for_update())
    record = auth.session_record(db, request.state.auth_raw)
    if user is None or record is None or record.user_id != user_id:
        raise ProblemError(401, "AUTHENTICATION_REQUIRED", "로그인이 필요합니다.")
    return user


def check_current_password(db, user, password):
    """Caller holds the user lock and commits returned errors to retain failed attempts."""
    time = auth.now()
    failure = db.get(PasswordFailure, user.id)
    if failure is not None and auth.utc(failure.window_started_at) + timedelta(minutes=15) <= time:
        failure.failures = 0
        failure.window_started_at = time
    if failure is not None and failure.failures >= 5:
        seconds = ceil(
            (auth.utc(failure.window_started_at) + timedelta(minutes=15) - time).total_seconds()
        )
        return ProblemError(
            429,
            "RATE_LIMITED",
            "잠시 후 다시 시도해 주세요.",
            headers={"Retry-After": str(max(1, seconds))},
        )
    if verify_password(user.password_hash, password):
        return None
    if failure is None:
        failure = PasswordFailure(user_id=user.id, failures=0, window_started_at=time)
        db.add(failure)
    failure.failures += 1
    return ProblemError(403, "CURRENT_PASSWORD_INVALID", "현재 비밀번호를 확인해 주세요.")


def replace_password(db, user, password):
    """Caller validates the new password and holds the user lock; all effects are atomic."""
    user.password_hash = hasher.hash(password)
    user.revision += 1
    user.updated_at = auth.now()
    signup.invalidate_action(db, user, purpose=signup.RESET_PURPOSE)
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    db.execute(delete(PasswordFailure).where(PasswordFailure.user_id == user.id))
