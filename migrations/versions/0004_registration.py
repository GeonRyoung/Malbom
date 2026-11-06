"""가입 동의, 인증 세대와 토큰, 메일 outbox.

Revision ID: 0004
Revises: 0003
"""

import sqlalchemy as sa
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("verification_generation", sa.Integer(), nullable=False, server_default="0"),
    )
    op.add_column(
        "users", sa.Column("registration_requested_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_table(
        "signup_addresses",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("window_started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reserved_count", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_signup_addresses_updated_at", "signup_addresses", ["updated_at"])
    op.create_table(
        "policy_consents",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("terms_version", sa.String(64), nullable=False),
        sa.Column("privacy_version", sa.String(64), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_policy_consents_user_id", "policy_consents", ["user_id"])
    op.create_table(
        "mail_jobs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("request_generation", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("available_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("lease_id", sa.String(36), nullable=True),
        sa.Column("lease_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending','processing','retry','sent','cancelled','failed')",
            name="ck_mail_status",
        ),
    )
    op.create_index("ix_mail_jobs_user_id", "mail_jobs", ["user_id"])
    op.create_index("ix_mail_due", "mail_jobs", ["status", "available_at"])
    op.create_table(
        "action_tokens",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "job_id",
            sa.String(36),
            sa.ForeignKey("mail_jobs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("request_generation", sa.Integer(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("password_failures", sa.Integer(), nullable=False),
    )
    op.create_index("ix_action_tokens_user_id", "action_tokens", ["user_id"])
    op.create_index("ix_action_tokens_job_id", "action_tokens", ["job_id"])


def downgrade() -> None:
    op.drop_table("action_tokens")
    op.drop_table("mail_jobs")
    op.drop_table("policy_consents")
    op.drop_table("signup_addresses")
    op.drop_column("users", "registration_requested_at")
    op.drop_column("users", "verification_generation")
