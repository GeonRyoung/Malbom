from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint("role IN ('member', 'content_admin')", name="ck_user_role"),
        CheckConstraint("revision >= 1", name="ck_user_revision"),
        CheckConstraint("email = lower(email)", name="ck_user_email_lower"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    email: Mapped[str] = mapped_column(String(254), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str] = mapped_column(String(30))
    role: Mapped[str] = mapped_column(String(20), default="member")
    email_verified: Mapped[bool] = mapped_column(default=False)
    preferences: Mapped[dict] = mapped_column(
        JSON, default=lambda: dict(largeText=False, highContrast=False, reducedMotion=False)
    )
    terms_version: Mapped[str | None] = mapped_column(String(64))
    privacy_version: Mapped[str | None] = mapped_column(String(64))
    verification_generation: Mapped[int] = mapped_column(default=0, server_default="0")
    reset_generation: Mapped[int] = mapped_column(default=0, server_default="0")
    registration_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revision: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )


class AuthSession(Base):
    __tablename__ = "auth_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    absolute_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class RateBucket(Base):
    __tablename__ = "rate_buckets"
    __table_args__ = (CheckConstraint("count >= 1", name="ck_rate_count"),)

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    window: Mapped[int] = mapped_column(index=True)
    count: Mapped[int]


class PasswordFailure(Base):
    __tablename__ = "password_failures"
    __table_args__ = (
        CheckConstraint("failures BETWEEN 0 AND 5", name="ck_password_failures_count"),
    )
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    failures: Mapped[int]
    window_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
