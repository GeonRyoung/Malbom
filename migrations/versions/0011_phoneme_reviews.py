"""Persist contextual pair evidence beside practice attempts."""

import sqlalchemy as sa
from alembic import op

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "phoneme_reviews",
        sa.Column(
            "attempt_id",
            sa.String(36),
            sa.ForeignKey("practice_attempts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("report", sa.JSON(), nullable=False),
    )


def downgrade():
    op.drop_table("phoneme_reviews")
