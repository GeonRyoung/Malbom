"""Index expired rate bucket lookup without changing counters or policy."""

from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index("ix_rate_buckets_window", "rate_buckets", ["window"])


def downgrade() -> None:
    op.drop_index("ix_rate_buckets_window", table_name="rate_buckets")
