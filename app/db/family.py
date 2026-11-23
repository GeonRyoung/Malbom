from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.core.auth import now
from app.db.base import Base
from app.db.institution import identifier


class GiftBudget(Base):
    __tablename__ = "learner_gift_budgets"
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), primary_key=True
    )
    max_amount: Mapped[int]
    default_stickers: Mapped[int]


class GiftOption(Base):
    __tablename__ = "gift_options"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    name: Mapped[str] = mapped_column(String(100))
    category: Mapped[str] = mapped_column(String(40))
    price: Mapped[int]
    institution_id: Mapped[str | None] = mapped_column(ForeignKey("institutions.id"))
    merchant: Mapped[str | None] = mapped_column(String(100))


class GiftRequest(Base):
    __tablename__ = "learner_gift_requests"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), index=True
    )
    gift_id: Mapped[str] = mapped_column(ForeignKey("gift_options.id"))
    status: Mapped[str] = mapped_column(String(20), default="pending")
    target: Mapped[int | None]
    starting_balance: Mapped[int] = mapped_column(default=0)
    child_message: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    purchased_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Notification(Base):
    __tablename__ = "family_notifications"
    __table_args__ = (UniqueConstraint("user_id", "source"),)
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE")
    )
    source: Mapped[str] = mapped_column(String(100))
    kind: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class NotificationPreferences(Base):
    __tablename__ = "notification_preferences"
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    settings: Mapped[dict] = mapped_column(JSON)


class ReportExport(Base):
    __tablename__ = "institution_report_exports"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    institution_id: Mapped[str] = mapped_column(ForeignKey("institutions.id"), index=True)
    requester_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    options: Mapped[dict] = mapped_column(JSON)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Subscription(Base):
    __tablename__ = "institution_subscriptions"
    institution_id: Mapped[str] = mapped_column(ForeignKey("institutions.id"), primary_key=True)
    requested_plan: Mapped[str | None] = mapped_column(String(40))
    revision: Mapped[int] = mapped_column(default=1)
