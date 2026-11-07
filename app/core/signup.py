import hashlib
import hmac
import re
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from app.core import auth
from app.core.errors import ProblemError, service_unavailable
from app.db.auth import User
from app.db.registration import ActionToken, MailJob, SignupAddress

PURPOSE = "email_verification"
RESET_PURPOSE = "password_reset"


def generation_field(purpose: str) -> str:
    return {PURPOSE: "verification_generation", RESET_PURPOSE: "reset_generation"}[purpose]


def policy_settings():
    settings = auth.auth_settings()
    for version, url, effective in (
        (settings.current_terms_version, settings.terms_document_url, settings.terms_effective_at),
        (
            settings.current_privacy_version,
            settings.privacy_document_url,
            settings.privacy_effective_at,
        ),
    ):
        parts = urlsplit(url or "")
        if (
            not version
            or not effective
            or effective.tzinfo is None
            or parts.scheme != "https"
            or not parts.hostname
            or parts.username
            or parts.hostname.endswith(".invalid")
            or parts.hostname == "example.invalid"
        ):
            raise service_unavailable()
    return settings


def mail_settings():
    settings = auth.auth_settings()
    if not settings.smtp_host or not settings.smtp_from or not settings.mail_web_origin:
        raise service_unavailable()
    try:
        validate_email(settings.smtp_from, check_deliverability=False, allow_smtputf8=False)
    except EmailNotValidError:
        raise service_unavailable() from None
    if settings.mail_web_origin not in settings.allowed_origins:
        raise service_unavailable()
    if settings.smtp_security == "plain" and settings.smtp_host not in {
        "localhost",
        "127.0.0.1",
        "::1",
        "mailpit",
    }:
        raise service_unavailable()
    if bool(settings.smtp_username) != bool(settings.smtp_password):
        raise service_unavailable()
    return settings


def registration_settings():
    settings = policy_settings()
    if not settings.registration_enabled:
        raise service_unavailable()
    mail_settings()
    return settings


def validate_new_password(password: str) -> None:
    path = auth.auth_settings().password_blocklist_path
    if not path:
        raise service_unavailable()
    try:
        hashes = {
            line.strip().lower()
            for line in Path(path).read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.startswith("#")
        }
        if not hashes or any(not re.fullmatch(r"[0-9a-f]{64}", value) for value in hashes):
            raise ValueError("Invalid blocklist")
    except (OSError, UnicodeError, ValueError):
        raise service_unavailable() from None
    if hashlib.sha256(password.encode("utf-8")).hexdigest() in hashes:
        raise ProblemError(422, "PASSWORD_NOT_ALLOWED", "다른 비밀번호를 사용해 주세요.")


def address_key(email: str) -> str:
    secret = auth.auth_settings().csrf_secret_key.get_secret_value().encode()
    return hmac.digest(secret, f"signup:{email}".encode(), "sha256").hex()


def lock_address(db: Session, email: str) -> SignupAddress:
    time = auth.now()
    key = address_key(email)
    insert = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
    db.execute(
        insert(SignupAddress)
        .values(key=key, window_started_at=time, reserved_count=0, updated_at=time)
        .on_conflict_do_update(index_elements=["key"], set_={"updated_at": time})
    )
    return db.scalar(select(SignupAddress).where(SignupAddress.key == key).with_for_update())


def reserve_mail(address: SignupAddress) -> bool:
    time = auth.now()
    if auth.utc(address.window_started_at) + timedelta(minutes=15) <= time:
        address.window_started_at = time
        address.reserved_count = 0
    address.updated_at = time
    if address.reserved_count >= 3:
        return False
    address.reserved_count += 1
    return True


def invalidate_action(db: Session, user: User, *, purpose: str = PURPOSE) -> None:
    field = generation_field(purpose)
    setattr(user, field, getattr(user, field) + 1)
    db.execute(
        update(ActionToken)
        .where(
            ActionToken.user_id == user.id,
            ActionToken.purpose == purpose,
            ActionToken.consumed_at.is_(None),
            ActionToken.revoked_at.is_(None),
        )
        .values(revoked_at=auth.now())
    )
    db.execute(
        update(MailJob)
        .where(
            MailJob.user_id == user.id,
            MailJob.purpose == purpose,
            MailJob.status.in_(["pending", "processing", "retry"]),
        )
        .values(status="cancelled", lease_id=None, lease_until=None)
    )


def queue_action(db: Session, user: User, *, purpose: str = PURPOSE) -> None:
    invalidate_action(db, user, purpose=purpose)
    time = auth.now()
    db.add(
        MailJob(
            user_id=user.id,
            purpose=purpose,
            request_generation=getattr(user, generation_field(purpose)),
            status="pending",
            attempts=0,
            available_at=time,
            created_at=time,
        )
    )
