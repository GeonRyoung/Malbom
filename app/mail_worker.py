"""메일 워커: python -m app.mail_worker [--once] [--cleanup]."""

import argparse
import secrets
import smtplib
import ssl
import time
from dataclasses import dataclass
from datetime import timedelta
from email.message import EmailMessage
from uuid import uuid4

from sqlalchemy import and_, delete, or_, select, update

from app.core import auth, signup
from app.core.errors import ProblemError
from app.core.institution import invitation_token
from app.db.auth import AuthSession, User
from app.db.institution import Invitation
from app.db.registration import ActionToken, MailJob, PolicyConsent, SignupAddress

MAX_ATTEMPTS = 5
LEASE_SECONDS = 120
CLEANUP_SCAN_BATCH = 100


@dataclass(repr=False)
class Delivery:
    job_id: str
    lease_id: str
    recipient: str
    token: str
    purpose: str = signup.PURPOSE


def claim_job() -> tuple[str, str, str] | None:
    now = auth.now()
    with auth.transaction() as db:
        job = db.scalar(
            select(MailJob)
            .where(
                MailJob.purpose.in_([signup.PURPOSE, signup.RESET_PURPOSE]),
                or_(
                    and_(MailJob.status.in_(["pending", "retry"]), MailJob.available_at <= now),
                    and_(MailJob.status == "processing", MailJob.lease_until <= now),
                ),
            )
            .order_by(MailJob.available_at, MailJob.id)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if job is None:
            return None
        job.status = "processing"
        job.lease_id = str(uuid4())
        job.lease_until = now + timedelta(seconds=LEASE_SECONDS)
        return job.id, job.user_id, job.lease_id


def prepare_delivery(claim: tuple[str, str, str]) -> Delivery | None:
    job_id, user_id, lease = claim
    with auth.transaction() as db:
        email = db.scalar(select(User.email).where(User.id == user_id))
        if email is None:
            return None
        # 재시도도 주소별 발송 제한을 소비한다. 모든 경로의 잠금 순서를 통일한다.
        address = signup.lock_address(db, email)
        user = db.scalar(select(User).where(User.id == user_id).with_for_update())
        job = db.scalar(select(MailJob).where(MailJob.id == job_id).with_for_update())
        if (
            job is None
            or job.status != "processing"
            or job.lease_id != lease
            or auth.utc(job.lease_until) <= auth.now()
        ):
            return None
        if (
            user is None
            or job.purpose not in (signup.PURPOSE, signup.RESET_PURPOSE)
            or user.email_verified != (job.purpose == signup.RESET_PURPOSE)
            or job.request_generation != getattr(user, signup.generation_field(job.purpose))
        ):
            job.status = "cancelled"
            job.lease_id = None
            job.lease_until = None
            return None
        if job.attempts >= MAX_ATTEMPTS:
            job.status = "failed"
            return None
        needs_reservation = (
            job.attempts > 0
            or auth.utc(job.created_at) < auth.utc(address.window_started_at)
            or auth.utc(address.window_started_at) + timedelta(minutes=15) <= auth.now()
        )
        if needs_reservation and not signup.reserve_mail(address):
            job.status = "retry"
            job.available_at = auth.utc(address.window_started_at) + timedelta(minutes=15)
            job.lease_id = None
            job.lease_until = None
            return None
        # 같은 작업의 이전 토큰만 폐기한다. 세대는 재시도에서 증가시키지 않는다.
        db.execute(
            update(ActionToken)
            .where(
                ActionToken.job_id == job.id,
                ActionToken.consumed_at.is_(None),
                ActionToken.revoked_at.is_(None),
            )
            .values(revoked_at=auth.now())
        )
        raw = secrets.token_urlsafe(32)
        db.add(
            ActionToken(
                token_hash=auth.token_hash(raw),
                user_id=user.id,
                job_id=job.id,
                purpose=job.purpose,
                request_generation=job.request_generation,
                expires_at=auth.now()
                + (
                    timedelta(minutes=15)
                    if job.purpose == signup.RESET_PURPOSE
                    else timedelta(hours=24)
                ),
                password_failures=0,
            )
        )
        job.attempts += 1
        delivery = Delivery(job.id, lease, user.email, raw, job.purpose)
    return delivery


def send_verification(recipient: str, token: str) -> None:
    send_action(recipient, token, signup.PURPOSE)


def send_reset(recipient: str, token: str) -> None:
    send_action(recipient, token, signup.RESET_PURPOSE)


def send_action(recipient: str, token: str, purpose: str) -> None:
    settings = signup.mail_settings()
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = recipient
    message["Subject"] = "MalBom 이메일 인증"
    link = f"{settings.mail_web_origin}/verify-email#token={token}"
    message.set_content(
        "아래 링크에서 가입할 때 설정한 비밀번호로 이메일을 인증해 주세요.\n\n"
        f"{link}\n\n링크는 24시간 동안 유효합니다. 요청하지 않았다면 무시해 주세요."
    )
    if purpose == signup.RESET_PURPOSE:
        message.replace_header("Subject", "MalBom 비밀번호 재설정")
        link = f"{settings.mail_web_origin}/reset-password#token={token}"
        message.set_content(
            "아래 링크에서 비밀번호를 재설정해 주세요. 링크는 15분 동안 유효합니다.\n\n"
            f"{link}\n\n요청하지 않았다면 무시해 주세요."
        )
    deliver_message(message, settings)


def deliver_message(message, settings):
    context = ssl.create_default_context()
    smtp_class = smtplib.SMTP_SSL if settings.smtp_security == "tls" else smtplib.SMTP
    options = {"context": context} if settings.smtp_security == "tls" else {}
    with smtp_class(settings.smtp_host, settings.smtp_port, timeout=10, **options) as client:
        if settings.smtp_security == "starttls":
            client.starttls(context=context)
        if settings.smtp_username:
            client.login(settings.smtp_username, settings.smtp_password.get_secret_value())
        client.send_message(message)


def finish_delivery(delivery: Delivery, succeeded: bool) -> None:
    with auth.transaction() as db:
        job = db.scalar(select(MailJob).where(MailJob.id == delivery.job_id).with_for_update())
        if job is None or job.status != "processing" or job.lease_id != delivery.lease_id:
            return
        job.status = (
            "sent" if succeeded else ("failed" if job.attempts >= MAX_ATTEMPTS else "retry")
        )
        job.available_at = auth.now() + timedelta(seconds=min(3600, 30 * 2**job.attempts))
        job.lease_id = None
        job.lease_until = None


def deliver_family_invitation():
    # Lock while sending (SMTP timeout 10s). A retry after a worker crash sends the
    # same single-use token. A concurrent resend/cancel cannot reactivate it.
    with auth.transaction() as db:
        row = db.scalar(
            select(Invitation)
            .where(
                Invitation.status == "pending",
                Invitation.mail_state.in_(("pending", "retry")),
                Invitation.next_delivery <= auth.now(),
                Invitation.expires_at > auth.now(),
            )
            .order_by(Invitation.next_delivery)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if row is None:
            return False
        settings = signup.mail_settings()
        message = EmailMessage()
        message["From"] = settings.smtp_from
        message["To"] = row.email
        message["Subject"] = "말봄 가족 계정 연결 초대"
        # 웹의 가족 초대 화면(MalBom-web PATHS.familyJoin)이 #token=을 읽습니다.
        link = f"{settings.mail_web_origin}/family/join#token={invitation_token(row)}"
        message.set_content(f"보호자 계정에 로그인한 뒤 초대를 수락해 주세요.\n{link}")
        row.deliveries += 1
        try:
            deliver_message(message, settings)
        except (OSError, smtplib.SMTPException):
            row.mail_state = "failed" if row.deliveries >= MAX_ATTEMPTS else "retry"
            row.next_delivery = auth.now() + timedelta(seconds=30 * 2**row.deliveries)
        else:
            row.mail_state = "sent"
        return True


def run_once(sender=None) -> bool:
    signup.mail_settings()
    claim = claim_job()
    if claim is None:
        return deliver_family_invitation()
    delivery = prepare_delivery(claim)
    if delivery is None:
        return True
    try:
        send = sender or (
            send_reset if delivery.purpose == signup.RESET_PURPOSE else send_verification
        )
        send(delivery.recipient, delivery.token)
    except (OSError, smtplib.SMTPException, ProblemError):
        # SMTP 예외 메시지에는 수신자/메일 내용이 섞일 수 있어 기록하지 않는다.
        finish_delivery(delivery, False)
    else:
        finish_delivery(delivery, True)
    return True


def unverified_candidates(cutoff):
    cursor = None
    while True:
        statement = (
            select(User.id, User.email)
            .where(User.email_verified.is_(False), User.registration_requested_at <= cutoff)
            .order_by(User.id)
            .limit(CLEANUP_SCAN_BATCH)
        )
        if cursor is not None:
            statement = statement.where(User.id > cursor)
        with auth.transaction() as db:
            batch = list(db.execute(statement))
        if not batch:
            return
        # Keyset pagination remains stable while earlier candidates are deleted.
        # Release the scan connection before taking per-account locks.
        cursor = batch[-1].id
        yield from batch


def cleanup_unverified() -> int:
    cutoff = auth.now() - timedelta(days=7)
    deleted = 0
    for user_id, email in unverified_candidates(cutoff):
        with auth.transaction() as db:
            signup.lock_address(db, email)
            user = db.scalar(select(User).where(User.id == user_id).with_for_update())
            if (
                user is None
                or user.email_verified
                or user.registration_requested_at is None
                or auth.utc(user.registration_requested_at) > cutoff
            ):
                continue
            for model in (ActionToken, MailJob, PolicyConsent, AuthSession):
                db.execute(delete(model).where(model.user_id == user.id))
            db.delete(user)
            db.execute(delete(SignupAddress).where(SignupAddress.key == signup.address_key(email)))
            deleted += 1
    with auth.transaction() as db:
        db.execute(delete(SignupAddress).where(SignupAddress.updated_at < cutoff))
    return deleted


def main() -> None:
    parser = argparse.ArgumentParser(description="메일 outbox 처리 및 미인증 계정 정리")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--cleanup", action="store_true")
    args = parser.parse_args()
    if args.cleanup:
        print(f"deleted_accounts={cleanup_unverified()}")
        return
    signup.mail_settings()
    last_cleanup = 0.0
    while True:
        try:
            if time.monotonic() - last_cleanup >= 3600:
                cleanup_unverified()
                last_cleanup = time.monotonic()
            worked = run_once()
        except ProblemError:
            worked = False
            print("mail_worker_unavailable", flush=True)
        if args.once:
            return
        time.sleep(1 if worked else 5)


if __name__ == "__main__":
    main()
