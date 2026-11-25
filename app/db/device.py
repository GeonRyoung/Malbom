from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.institution import identifier


class DevicePairing(Base):
    __tablename__ = "device_pairings"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=identifier)
    issuer: Mapped[str] = mapped_column(String(64), unique=True)
    code_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    learner_id: Mapped[str | None] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE")
    )
    label: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(12))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class DeviceBinding(Base):
    __tablename__ = "learner_devices"
    learner_id: Mapped[str] = mapped_column(
        ForeignKey("institution_learners.id", ondelete="CASCADE"), primary_key=True
    )
    session_hash: Mapped[str] = mapped_column(String(64), unique=True)
    name: Mapped[str] = mapped_column(String(80))
    linked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    resume_hash: Mapped[str | None] = mapped_column(String(64), unique=True, index=True)
    resume_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
