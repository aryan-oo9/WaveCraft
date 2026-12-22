"""seed 2 youtube-popular adaptive presets for v1.2a

Revision ID: 0007_youtube_presets
Revises: 0006_studio_presets
Create Date: 2026-12-23
"""

from __future__ import annotations

import json
import uuid

import sqlalchemy as sa

from alembic import op

revision = "0007_youtube_presets"
down_revision = "0006_studio_presets"
branch_labels = None
depends_on = None

YOUTUBE_PRESETS = [
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000114")),
        "name": "Phonk / Drift",
        "description": "Dark 0.92x slowdown, heavy sub-bass punch, warm drive, and tight room.",
        "intent": {
            "style": "phonk_drift",
            "intensity": 0.75,
            "vocals": "keep",
            "bass": "more",
            "reverb_feel": "room",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000115")),
        "name": "Club / DJ Edit",
        "description": (
            "1.04x lift with intro/outro DJ filter sweeps and BPM-synced sidechain pump."
        ),
        "intent": {
            "style": "club_dj",
            "intensity": 0.7,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "room",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
]


def upgrade() -> None:
    conn = op.get_bind()
    for p in YOUTUBE_PRESETS:
        conn.execute(
            sa.text(
                """
                INSERT INTO presets (id, name, description, kind, is_system, intent, remix_plan)
                VALUES (
                    CAST(:id AS uuid),
                    :name,
                    :description,
                    'adaptive',
                    true,
                    CAST(:intent AS jsonb),
                    NULL
                )
                ON CONFLICT (name) DO NOTHING
                """
            ),
            {
                "id": p["id"],
                "name": p["name"],
                "description": p["description"],
                "intent": json.dumps(p["intent"]),
            },
        )


def downgrade() -> None:
    conn = op.get_bind()
    names = [p["name"] for p in YOUTUBE_PRESETS]
    conn.execute(
        sa.text("DELETE FROM presets WHERE name = ANY(:names) AND is_system = true"),
        {"names": names},
    )
