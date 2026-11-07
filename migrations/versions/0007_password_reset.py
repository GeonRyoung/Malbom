"""Password reset request generation.

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "users", sa.Column("reset_generation", sa.Integer(), nullable=False, server_default="0")
    )


def downgrade():
    op.drop_column("users", "reset_generation")
