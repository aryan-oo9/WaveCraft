"""seed 6th system adaptive preset: Nightcore

Revision ID: 0004_nightcore_preset
Revises: 0003_renders_remixes_presets
Create Date: 2026-12-22
"""

from __future__ import annotations

import json
import uuid

import sqlalchemy as sa

from alembic import op

revision = "0004_nightcore_preset"
down_revision = "0003_renders_remixes_presets"
branch_labels = None
depends_on = None

NIGHTCORE_ID = str(uuid.UUID("00000000-0000-4000-8000-000000000106"))
NIGHTCORE_INTENT = {
    "style": "nightcore",
    "intensity": 0.6,
    "vocals": "keep",
    "bass": "keep",
    "reverb_feel": "headphone_light",
    "ambience": [],
    "spatial_8d": False,
    "explicit_tempo_ratio": None,
}


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(
        sa.text(
            """
            INSERT INTO presets (id, name, description, kind, is_system, intent, remix_plan)
            VALUES (:id, :name, :description, :kind, :is_system, CAST(:intent AS jsonb), NULL)
            ON CONFLICT (name) DO NOTHING
            """
        ),
        {
            "id": NIGHTCORE_ID,
            "name": "Nightcore",
            "description": (
                "High-energy 1.20-1.28x varispeed lift with bass compensation and tight reverb."
            ),
            "kind": "adaptive",
            "is_system": True,
            "intent": json.dumps(NIGHTCORE_INTENT),
        },
    )


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("DELETE FROM presets WHERE name = 'Nightcore' AND is_system = true"))
