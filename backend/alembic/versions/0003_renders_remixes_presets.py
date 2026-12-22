"""create renders, remixes, and presets tables with seeded adaptive presets

Revision ID: 0003_renders_remixes_presets
Revises: 0002_track_stems
Create Date: 2026-12-22
"""

from __future__ import annotations

import uuid

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "0003_renders_remixes_presets"
down_revision = "0002_track_stems"
branch_labels = None
depends_on = None

SYSTEM_ADAPTIVE_PRESETS = [
    {
        "id": uuid.UUID("00000000-0000-4000-8000-000000000101"),
        "name": "Slowed + Reverb",
        "description": "Song-adaptive varispeed slowdown with bass-protected headphone reverb.",
        "kind": "adaptive",
        "is_system": True,
        "intent": {
            "style": "slowed_reverb",
            "intensity": 0.6,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "headphone_light",
            "ambience": [],
            "spatial_8d": False,
            "explicit_tempo_ratio": None,
        },
        "remix_plan": None,
    },
    {
        "id": uuid.UUID("00000000-0000-4000-8000-000000000102"),
        "name": "Lo-Fi Chill",
        "description": "Warm low-pass tone, gentle slowdown, subtle grit, and room space.",
        "kind": "adaptive",
        "is_system": True,
        "intent": {
            "style": "lofi",
            "intensity": 0.65,
            "vocals": "softer",
            "bass": "keep",
            "reverb_feel": "room",
            "ambience": [],
            "spatial_8d": False,
            "explicit_tempo_ratio": None,
        },
        "remix_plan": None,
    },
    {
        "id": uuid.UUID("00000000-0000-4000-8000-000000000103"),
        "name": "Instrumental Only",
        "description": "Removes vocal stem cleanly while preserving groove and gentle space.",
        "kind": "adaptive",
        "is_system": True,
        "intent": {
            "style": "instrumental",
            "intensity": 0.5,
            "vocals": "remove",
            "bass": "keep",
            "reverb_feel": "headphone_light",
            "ambience": [],
            "spatial_8d": False,
            "explicit_tempo_ratio": None,
        },
        "remix_plan": None,
    },
    {
        "id": uuid.UUID("00000000-0000-4000-8000-000000000104"),
        "name": "Speed Up",
        "description": "Upbeat varispeed lift capped safely for already-fast tracks.",
        "kind": "adaptive",
        "is_system": True,
        "intent": {
            "style": "speed_up",
            "intensity": 0.6,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "none",
            "ambience": [],
            "spatial_8d": False,
            "explicit_tempo_ratio": None,
        },
        "remix_plan": None,
    },
    {
        "id": uuid.UUID("00000000-0000-4000-8000-000000000105"),
        "name": "Gentle Headphone Reverb",
        "description": "Original tempo with clean, DNA-scaled headphone space.",
        "kind": "adaptive",
        "is_system": True,
        "intent": {
            "style": "custom",
            "intensity": 0.4,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "headphone_light",
            "ambience": [],
            "spatial_8d": False,
            "explicit_tempo_ratio": 1.0,
        },
        "remix_plan": None,
    },
]


def upgrade() -> None:
    op.create_table(
        "renders",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "track_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tracks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("render_hash", sa.String(length=64), nullable=False, unique=True),
        sa.Column("remix_plan", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("engine_version", sa.String(length=32), nullable=False),
        sa.Column("status", sa.String(length=32), nullable=False),
        sa.Column("output_file_key", sa.Text(), nullable=True),
        sa.Column("error_message", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )

    op.create_table(
        "remixes",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "track_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("tracks.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "render_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("renders.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("mode", sa.String(length=32), nullable=False),
        sa.Column("prompt_text", sa.Text(), nullable=True),
        sa.Column("intent", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "rule_traces",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )

    presets_table = op.create_table(
        "presets",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False, unique=True),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column(
            "is_system", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
        sa.Column("intent", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("remix_plan", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )

    op.bulk_insert(presets_table, SYSTEM_ADAPTIVE_PRESETS)


def downgrade() -> None:
    op.drop_table("presets")
    op.drop_table("remixes")
    op.drop_table("renders")
