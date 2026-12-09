"""녹음 시도와 분석 요약 저장.

Revision ID: 0006
Revises: 0005
"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "practice_attempts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "session_id",
            sa.String(36),
            sa.ForeignKey("practice_sessions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("ordinal", sa.Integer(), nullable=False),
        sa.Column("practice_duration_ms", sa.Integer(), nullable=False),
        sa.Column("self_rating", sa.String(10), nullable=True),
        sa.Column("analysis_status", sa.String(10), nullable=False),
        sa.Column("analysis_summary", sa.JSON(none_as_null=True), nullable=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("session_id", "ordinal", name="uq_attempt_session_ordinal"),
        sa.CheckConstraint("ordinal BETWEEN 1 AND 100", name="ck_attempt_ordinal"),
        sa.CheckConstraint(
            "practice_duration_ms BETWEEN 1000 AND 300000", name="ck_attempt_duration"
        ),
        sa.CheckConstraint(
            "self_rating IS NULL OR self_rating IN ('easy','normal','hard')",
            name="ck_attempt_rating",
        ),
        sa.CheckConstraint(
            "analysis_status IN ('succeeded','failed')", name="ck_attempt_analysis_status"
        ),
        sa.CheckConstraint(
            "(analysis_status = 'succeeded' AND analysis_summary IS NOT NULL) OR "
            "(analysis_status = 'failed' AND analysis_summary IS NULL)",
            name="ck_attempt_analysis_summary",
        ),
    )


def downgrade():
    op.drop_table("practice_attempts")
