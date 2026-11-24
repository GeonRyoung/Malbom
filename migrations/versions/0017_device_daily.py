"""Persist child-device pairings separately from short sessions and label daily activities."""

import sqlalchemy as sa
from alembic import op

revision = "0017"
down_revision = "0016"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("learner_devices", sa.Column("resume_hash", sa.String(64)))
    op.add_column("learner_devices", sa.Column("last_seen_at", sa.DateTime(timezone=True)))
    op.add_column("learner_devices", sa.Column("resume_until", sa.DateTime(timezone=True)))
    op.create_index(
        "ix_learner_devices_resume_hash", "learner_devices", ["resume_hash"], unique=True
    )
    op.add_column("practice_sessions", sa.Column("activity_mode", sa.String(12)))
    op.execute(
        "UPDATE practice_sessions SET activity_mode = 'self' "
        "WHERE status = 'in_progress' "
        "AND user_id IN (SELECT practice_user_id FROM institution_learners) "
        "AND NOT EXISTS (SELECT 1 FROM learning_task_sessions t "
        "WHERE t.session_id = practice_sessions.id)"
    )


def downgrade():
    op.drop_column("practice_sessions", "activity_mode")
    op.drop_index("ix_learner_devices_resume_hash", table_name="learner_devices")
    op.drop_column("learner_devices", "last_seen_at")
    op.drop_column("learner_devices", "resume_until")
    op.drop_column("learner_devices", "resume_hash")
