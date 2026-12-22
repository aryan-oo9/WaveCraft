from __future__ import annotations

import hashlib
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.ai.eval_prompts import EVAL_PROMPTS_50, run_eval_suite
from app.ai.examples_data import SEED_PROMPT_EXAMPLES
from app.db.models import Preset, Track
from app.db.session import SessionLocal
from app.main import app
from app.schemas.intent import Intent

client = TestClient(app)


def test_80_seed_examples_validate_and_balanced() -> None:
    assert len(SEED_PROMPT_EXAMPLES) >= 80
    en_count = sum(1 for ex in SEED_PROMPT_EXAMPLES if ex["language"] == "en")
    hi_count = sum(1 for ex in SEED_PROMPT_EXAMPLES if ex["language"] == "hinglish")
    assert en_count >= 40
    assert en_count == hi_count
    styles_seen = set()
    for ex in SEED_PROMPT_EXAMPLES:
        validated = Intent.model_validate(ex["intent"])
        styles_seen.add(validated.style)
    for new_style in (
        "another_room",
        "underwater",
        "old_radio",
        "late_night_drive",
        "sad_heartbreak",
        "gym_bass",
        "vocal_focus",
    ):
        assert new_style in styles_seen


def test_50_prompt_offline_eval_passes_92_pct() -> None:
    assert len(EVAL_PROMPTS_50) == 50
    report = run_eval_suite(force_offline=True, use_db_rag=False)
    assert report["schema_valid"] == 50
    failures = [r for r in report["details"] if not r["ok"]]
    assert report["pass_rate"] >= 0.92, f"Eval failures: {failures}"


def test_spatial_mode_preset_override() -> None:
    track_id = uuid4()
    with SessionLocal() as db:
        preset = db.scalar(select(Preset).where(Preset.name == "Slowed + Reverb"))
        assert preset is not None
        preset_id = str(preset.id)
        track = Track(
            id=track_id,
            title="Test Spatial Override",
            artist="Tester",
            file_key=f"tracks/{track_id}.wav",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"v11c-{track_id}".encode()).hexdigest(),
            status="ready",
            song_dna={
                "bpm": 120.0,
                "bass_energy_ratio": 0.65,
                "onset_density": 3.0,
                "spectral_centroid_hz": 2100.0,
                "vocal_ratio": 0.45,
            },
        )
        db.add(track)
        db.commit()

    try:
        r_wide = client.post(
            f"/api/tracks/{track_id}/plans",
            json={"preset_id": preset_id, "spatial_mode": "stereo_wide"},
        )
        assert r_wide.status_code == 200, r_wide.text
        d_wide = r_wide.json()
        assert d_wide["remix_plan"]["spatial_8d"]["mode"] == "stereo_wide"
        assert d_wide["remix_plan"]["stereo"]["width"] >= 1.25

        r_4d = client.post(
            f"/api/tracks/{track_id}/plans",
            json={"preset_id": preset_id, "spatial_mode": "4d"},
        )
        assert r_4d.status_code == 200, r_4d.text
        d_4d = r_4d.json()
        assert d_4d["remix_plan"]["spatial_8d"]["mode"] == "4d"
        assert d_4d["remix_plan"]["spatial_8d"]["enabled"] is True

        r_8d = client.post(
            f"/api/tracks/{track_id}/plans",
            json={"preset_id": preset_id, "spatial_mode": "8d"},
        )
        assert r_8d.status_code == 200, r_8d.text
        d_8d = r_8d.json()
        assert d_8d["remix_plan"]["spatial_8d"]["mode"] == "8d"
        assert d_8d["remix_plan"]["spatial_8d"]["enabled"] is True
    finally:
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
                db.commit()
