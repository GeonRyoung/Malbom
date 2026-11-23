"""Institution membership, family links and child-specific consent."""

from datetime import datetime
from uuid import uuid4

from sqlalchemy import JSON, DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


def identifier():
    return str(uuid4())


class Institution(Base):
    __tablename__ = "institutions"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    name: Mapped[str] = mapped_column(String(100))
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)


class TherapistGrant(Base):
    __tablename__ = "therapist_grants"
    institution_id: Mapped[str] = mapped_column(ForeignKey("institutions.id"), primary_key=True)
    email: Mapped[str] = mapped_column(String(254), primary_key=True)
    manager: Mapped[bool] = mapped_column(default=False)


class Membership(Base):
    __tablename__ = "institution_memberships"
    institution_id: Mapped[str] = mapped_column(ForeignKey("institutions.id"), primary_key=True)
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    manager: Mapped[bool] = mapped_column(default=False)


class Learner(Base):
    __tablename__ = "institution_learners"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    institution_id: Mapped[str] = mapped_column(ForeignKey("institutions.id"), index=True)
    therapist_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    guardian_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), unique=True
    )
    practice_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), unique=True
    )
    alias: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(12))
    status: Mapped[str] = mapped_column(String(24), default="active")
    share_results: Mapped[bool]
    plan: Mapped[dict] = mapped_column(JSON, default=dict)
    revision: Mapped[int] = mapped_column(default=1)


class Invitation(Base):
    __tablename__ = "family_invitations"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), unique=True
    )
    email: Mapped[str] = mapped_column(String(254))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    generation: Mapped[int] = mapped_column(default=1)
    status: Mapped[str] = mapped_column(String(12), default="pending")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    mail_state: Mapped[str] = mapped_column(String(12), default="pending")
    next_delivery: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    deliveries: Mapped[int] = mapped_column(default=0)


class ConsentRecord(Base):
    __tablename__ = "learner_consents"
    __table_args__ = (UniqueConstraint("learner_id", "revision"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    guardian_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    version: Mapped[str] = mapped_column(String(40))
    choices: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
