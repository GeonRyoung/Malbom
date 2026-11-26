"""Store opted-in audio separately from reports and retrieval data."""

import sqlalchemy as sa
from alembic import op

revision = "0018"
down_revision = "0017"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "practice_review_audio",
        sa.Column(
            "attempt_id",
            sa.String(36),
            sa.ForeignKey("practice_attempts.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "learner_id",
            sa.String(36),
            sa.ForeignKey("institution_learners.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("pcm", sa.LargeBinary(), nullable=False),
    )
    op.create_index("ix_practice_review_audio_learner_id", "practice_review_audio", ["learner_id"])


def downgrade():
    op.drop_table("practice_review_audio")
