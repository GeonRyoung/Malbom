from datetime import datetime
from uuid import uuid4

from sqlalchemy import (
    JSON,
    CheckConstraint,
    DateTime,
    ForeignKey,
    LargeBinary,
    String,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class PracticeAttempt(Base):
    __tablename__ = "practice_attempts"
    __table_args__ = (
        UniqueConstraint("session_id", "ordinal", name="uq_attempt_session_ordinal"),
        CheckConstraint("ordinal BETWEEN 1 AND 100", name="ck_attempt_ordinal"),
        CheckConstraint("practice_duration_ms BETWEEN 1000 AND 300000", name="ck_attempt_duration"),
        CheckConstraint(
            "self_rating IS NULL OR self_rating IN ('easy','normal','hard')",
            name="ck_attempt_rating",
        ),
        CheckConstraint(
            "analysis_status IN ('succeeded','failed')", name="ck_attempt_analysis_status"
        ),
        CheckConstraint(
            "(analysis_status = 'succeeded' AND analysis_summary IS NOT NULL) OR "
            "(analysis_status = 'failed' AND analysis_summary IS NULL)",
            name="ck_attempt_analysis_summary",
        ),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    session_id: Mapped[str] = mapped_column(ForeignKey("practice_sessions.id", ondelete="CASCADE"))
    ordinal: Mapped[int]
    practice_duration_ms: Mapped[int]
    self_rating: Mapped[str | None] = mapped_column(String(10))
    analysis_status: Mapped[str] = mapped_column(String(10))
    analysis_summary: Mapped[dict | None] = mapped_column(JSON(none_as_null=True))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ReviewAudio(Base):
    __tablename__ = "practice_review_audio"

    attempt_id: Mapped[str] = mapped_column(
        ForeignKey("practice_attempts.id", ondelete="CASCADE"), primary_key=True
    )
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    pcm: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)
