"""Allow content and session results in the same per-user idempotency namespace."""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("idempotency_results") as batch:
        batch.alter_column("resource_id", existing_type=sa.String(36), nullable=True)
        batch.add_column(sa.Column("content_id", sa.String(36), nullable=True))
        batch.create_foreign_key(
            "fk_idempotency_content", "contents", ["content_id"], ["id"], ondelete="CASCADE"
        )
        batch.create_check_constraint(
            "ck_idempotency_resource",
            "(resource_id IS NOT NULL AND content_id IS NULL) OR "
            "(resource_id IS NULL AND content_id IS NOT NULL)",
        )


def downgrade():
    # Previous code cannot replay content creations; retain all session results.
    op.execute(sa.text("DELETE FROM idempotency_results WHERE content_id IS NOT NULL"))
    with op.batch_alter_table("idempotency_results") as batch:
        batch.drop_constraint("ck_idempotency_resource", type_="check")
        batch.drop_constraint("fk_idempotency_content", type_="foreignkey")
        batch.drop_column("content_id")
        batch.alter_column("resource_id", existing_type=sa.String(36), nullable=False)
