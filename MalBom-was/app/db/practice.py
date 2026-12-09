from datetime import datetime
from uuid import uuid4

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, Index, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class PracticeSession(Base):
    __tablename__ = "practice_sessions"
    __table_args__ = (
        CheckConstraint(
            "status IN ('in_progress','completed','abandoned','expired')", name="ck_practice_status"
        ),
        CheckConstraint("revision >= 1", name="ck_practice_revision"),
        CheckConstraint("attempt_count BETWEEN 0 AND 100", name="ck_practice_attempt_count"),
        CheckConstraint(
            "total_practice_duration_ms BETWEEN 0 AND 30000000", name="ck_practice_duration"
        ),
        Index("ix_practice_history", "user_id", "created_at", "id"),
        Index(
            "uq_practice_active_user",
            "user_id",
            unique=True,
            postgresql_where=text("status = 'in_progress'"),
            sqlite_where=text("status = 'in_progress'"),
        ),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    content_id: Mapped[str] = mapped_column(String(36))
    activity_mode: Mapped[str | None] = mapped_column(String(12))
    content: Mapped[dict] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(16), default="in_progress")
    attempt_count: Mapped[int] = mapped_column(default=0)
    total_practice_duration_ms: Mapped[int] = mapped_column(default=0)
    revision: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class IdempotencyResult(Base):
    __tablename__ = "idempotency_results"
    __table_args__ = (
        CheckConstraint(
            "(resource_id IS NOT NULL AND content_id IS NULL) OR "
            "(resource_id IS NULL AND content_id IS NOT NULL)",
            name="ck_idempotency_resource",
        ),
    )
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    key: Mapped[str] = mapped_column(String(36), primary_key=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
    resource_id: Mapped[str | None] = mapped_column(
        ForeignKey("practice_sessions.id", ondelete="CASCADE")
    )
    content_id: Mapped[str | None] = mapped_column(
        ForeignKey("contents.id", ondelete="CASCADE", name="fk_idempotency_content")
    )
    status_code: Mapped[int]
    body: Mapped[dict] = mapped_column(JSON)
    headers: Mapped[dict] = mapped_column(JSON)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
