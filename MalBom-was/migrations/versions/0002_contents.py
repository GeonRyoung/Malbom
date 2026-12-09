"""카테고리와 콘텐츠 테이블

Revision ID: 0002
Revises: 0001
"""

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "content_categories",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("code", sa.String(40), nullable=False, unique=True),
        sa.Column("name", sa.String(40), nullable=False),
        sa.Column("description", sa.String(300), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.CheckConstraint("sort_order BETWEEN 0 AND 100000", name="ck_category_sort"),
    )
    op.create_table(
        "contents",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "category_id",
            sa.String(36),
            sa.ForeignKey("content_categories.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("difficulty", sa.String(16), nullable=False),
        sa.Column("title", sa.String(80), nullable=False),
        sa.Column("practice_text", sa.String(200), nullable=False),
        sa.Column("pronunciation_text", sa.String(200), nullable=True),
        sa.Column("summary", sa.String(300), nullable=False),
        sa.Column("estimated_seconds", sa.Integer(), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
        sa.Column("guide_steps", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('draft', 'published', 'archived')", name="ck_content_status"
        ),
        sa.CheckConstraint("kind IN ('word', 'sentence')", name="ck_content_kind"),
        sa.CheckConstraint(
            "difficulty IN ('beginner', 'intermediate', 'advanced')", name="ck_content_difficulty"
        ),
        sa.CheckConstraint("revision >= 1", name="ck_content_revision"),
        sa.CheckConstraint("sort_order BETWEEN 0 AND 100000", name="ck_content_sort"),
        sa.CheckConstraint("estimated_seconds BETWEEN 5 AND 600", name="ck_content_seconds"),
    )
    op.create_index("ix_contents_public_order", "contents", ["status", "sort_order", "id"])
    op.create_index("ix_contents_category", "contents", ["category_id"])


def downgrade() -> None:
    op.drop_index("ix_contents_category", table_name="contents")
    op.drop_index("ix_contents_public_order", table_name="contents")
    op.drop_table("contents")
    op.drop_table("content_categories")
