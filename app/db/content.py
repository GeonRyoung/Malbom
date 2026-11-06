from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import JSON, CheckConstraint, DateTime, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Category(Base):
    __tablename__ = "content_categories"
    __table_args__ = (CheckConstraint("sort_order BETWEEN 0 AND 100000", name="ck_category_sort"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(String(300))
    sort_order: Mapped[int] = mapped_column(default=0)


class Content(Base):
    __tablename__ = "contents"
    __table_args__ = (
        CheckConstraint("status IN ('draft', 'published', 'archived')", name="ck_content_status"),
        CheckConstraint("kind IN ('word', 'sentence')", name="ck_content_kind"),
        CheckConstraint(
            "difficulty IN ('beginner', 'intermediate', 'advanced')", name="ck_content_difficulty"
        ),
        CheckConstraint("revision >= 1", name="ck_content_revision"),
        CheckConstraint("sort_order BETWEEN 0 AND 100000", name="ck_content_sort"),
        CheckConstraint("estimated_seconds BETWEEN 5 AND 600", name="ck_content_seconds"),
        Index("ix_contents_public_order", "status", "sort_order", "id"),
        Index("ix_contents_category", "category_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    category_id: Mapped[str] = mapped_column(
        ForeignKey("content_categories.id", ondelete="RESTRICT")
    )
    revision: Mapped[int] = mapped_column(default=1)
    status: Mapped[str] = mapped_column(String(16), default="draft")
    kind: Mapped[str] = mapped_column(String(16))
    difficulty: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(80))
    practice_text: Mapped[str] = mapped_column(String(200))
    pronunciation_text: Mapped[str | None] = mapped_column(String(200), nullable=True)
    summary: Mapped[str] = mapped_column(String(300))
    estimated_seconds: Mapped[int]
    sort_order: Mapped[int] = mapped_column(default=0)
    # 가이드는 콘텐츠 revision 단위로 교체하며 세션 snapshot에도 그대로 복사한다.
    guide_steps: Mapped[list[dict]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
