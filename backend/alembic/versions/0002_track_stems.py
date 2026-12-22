"""create track_stems table

Revision ID: 0002_track_stems
Revises: 0001_tracks_and_jobs
Create Date: 2026-12-22
"""

from __future__ import annotations

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0002_track_stems"
down_revision = "0001_tracks_and_jobs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "track_stems",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "track_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tracks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("model_name", sa.String(length=64), nullable=False),
        sa.Column("stem_name", sa.String(length=32), nullable=False),
        sa.Column("file_key", sa.Text(), nullable=False),
        sa.Column("rms_db", sa.Float(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.UniqueConstraint(
            "track_id",
            "model_name",
            "stem_name",
            name="uq_track_stems_track_model_stem",
        ),
    )


def downgrade() -> None:
    op.drop_table("track_stems")
