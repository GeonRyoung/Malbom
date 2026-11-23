from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, UniqueConstraint, select
from sqlalchemy.orm import Mapped, mapped_column

from app.core.auth import now
from app.db.base import Base
from app.db.institution import identifier


class LearnerEvent(Base):
    """Append-only plan history and learner-scoped business events."""

    __tablename__ = "learner_events"
    __table_args__ = (UniqueConstraint("learner_id", "kind", "source"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(32), index=True)
    source: Mapped[str] = mapped_column(String(100), default=identifier)
    data: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LearningTask(Base):
    __tablename__ = "learning_tasks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="assigned")
    config: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int] = mapped_column(default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class TaskSession(Base):
    __tablename__ = "learning_task_sessions"
    session_id: Mapped[str] = mapped_column(
        ForeignKey("practice_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    task_id: Mapped[str] = mapped_column(
        ForeignKey("learning_tasks.id", ondelete="CASCADE"), index=True
    )


class LearnerFeedback(Base):
    __tablename__ = "learner_feedback"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    body: Mapped[str]
    attempt_id: Mapped[str | None] = mapped_column(
        ForeignKey("practice_attempts.id", ondelete="SET NULL")
    )
    explanation_id: Mapped[str | None] = mapped_column(String(36))
    revision: Mapped[int] = mapped_column(default=1)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Explanation(Base):
    __tablename__ = "learner_explanations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    attempt_id: Mapped[str] = mapped_column(
        ForeignKey("practice_attempts.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(24))
    data: Mapped[dict] = mapped_column(JSON)
    generation_count: Mapped[int] = mapped_column(default=0)
    revision: Mapped[int] = mapped_column(default=1)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


def assessment_session(db, session_id):
    return (
        db.scalar(
            select(LearningTask.id)
            .join(TaskSession)
            .where(TaskSession.session_id == session_id, LearningTask.kind == "assessment")
        )
        is not None
    )
