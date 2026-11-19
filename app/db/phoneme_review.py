from sqlalchemy import JSON, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class PhonemeReview(Base):
    __tablename__ = "phoneme_reviews"
    attempt_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("practice_attempts.id", ondelete="CASCADE"), primary_key=True
    )
    report: Mapped[dict] = mapped_column(JSON, nullable=False)
