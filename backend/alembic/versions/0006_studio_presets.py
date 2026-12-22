"""seed 7 studio adaptive presets for v1.1b

Revision ID: 0006_studio_presets
Revises: 0005_prompt_examples
Create Date: 2026-12-22
"""

from __future__ import annotations

import json
import uuid

import sqlalchemy as sa

from alembic import op

revision = "0006_studio_presets"
down_revision = "0005_prompt_examples"
branch_labels = None
depends_on = None

STUDIO_PRESETS = [
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000107")),
        "name": "In Another Room",
        "description": "Muffled through-the-wall low-pass, warm bass, and narrow room space.",
        "intent": {
            "style": "another_room",
            "intensity": 0.65,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "room",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000108")),
        "name": "Underwater",
        "description": "Deep submerged low-pass, gentle 0.95x drift, dark hall reverb, and swirl.",
        "intent": {
            "style": "underwater",
            "intensity": 0.7,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "hall",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000109")),
        "name": "Old Radio",
        "description": "Vintage 300-3400 Hz mono bandpass with 1.5 kHz presence bump and grit.",
        "intent": {
            "style": "old_radio",
            "intensity": 0.6,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "none",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000110")),
        "name": "Late Night Drive",
        "description": "Slowed wide-stereo cruise with hall reverb, 1/4 delay, and light rain.",
        "intent": {
            "style": "late_night_drive",
            "intensity": 0.6,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "hall",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": "stereo_wide",
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000111")),
        "name": "Sad / Heartbreak",
        "description": "Deeper emotional slowdown with lush cathedral tail and dotted 1/8 delay.",
        "intent": {
            "style": "sad_heartbreak",
            "intensity": 0.7,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "cathedral",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000112")),
        "name": "Gym / Bass Boost",
        "description": "Upbeat tempo lift with adaptive sub-bass punch, warm drive, and mono sub.",
        "intent": {
            "style": "gym_bass",
            "intensity": 0.65,
            "vocals": "keep",
            "bass": "keep",
            "reverb_feel": "none",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
    {
        "id": str(uuid.UUID("00000000-0000-4000-8000-000000000113")),
        "name": "Vocal Focus",
        "description": "Upfront vocals (+18%), tucked drums/bass, headphone space, and slapback.",
        "intent": {
            "style": "vocal_focus",
            "intensity": 0.55,
            "vocals": "clearer",
            "bass": "keep",
            "reverb_feel": "headphone_light",
            "ambience": [],
            "spatial_8d": False,
            "spatial_mode": None,
            "explicit_tempo_ratio": None,
        },
    },
]


def upgrade() -> None:
    conn = op.get_bind()
    for preset in STUDIO_PRESETS:
        conn.execute(
            sa.text(
                """
                INSERT INTO presets (id, name, description, kind, is_system, intent, remix_plan)
                VALUES (:id, :name, :description, 'adaptive', true, CAST(:intent AS jsonb), NULL)
                ON CONFLICT (name) DO NOTHING
                """
            ),
            {
                "id": preset["id"],
                "name": preset["name"],
                "description": preset["description"],
                "intent": json.dumps(preset["intent"]),
            },
        )


def downgrade() -> None:
    conn = op.get_bind()
    names = [p["name"] for p in STUDIO_PRESETS]
    conn.execute(
        sa.text("DELETE FROM presets WHERE is_system = true AND name = ANY(:names)"),
        {"names": names},
    )
