from __future__ import annotations

import hashlib
from pathlib import Path
from uuid import uuid4

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.ai.repair import validate_and_repair_intent
from app.audio.adaptive import resolve_remix_plan
from app.audio.render import render_audio
from app.db.models import Preset, Track
from app.db.session import SessionLocal
from app.main import app
from app.schemas.intent import Intent

client = TestClient(app)


def test_composable_custom_intent_resolves_and_renders(tmp_path: Path) -> None:
    intent = Intent(
        style="custom",
        intensity=0.7,
        vocals="keep",
        bass="keep",
        reverb_feel="room",
        spatial_8d=False,
        spatial_mode="stereo_wide",
        explicit_tempo_ratio=0.90,
        muffle="radio",
        delay_feel="eighth",
        wobble="dreamy",
        warmth_drive="warm",
        stereo_feel="wide",
    )
    song_dna = {
        "bpm": 120.0,
        "bass_energy_ratio": 0.60,
        "onset_density": 3.0,
        "spectral_centroid_hz": 2200.0,
        "vocal_ratio": 0.45,
    }
    plan, traces = resolve_remix_plan(intent, song_dna)
    assert plan.tone_lofi.highpass_hz == 300.0
    assert plan.tone_lofi.lowpass_hz == 3400.0
    assert plan.tone_lofi.mid_bump_db == 4.5
    assert plan.tone_lofi.drive_db == 3.5
    assert plan.delay.enabled is True
    assert abs(plan.delay.delay_ms - 250.0) < 1.0
    assert plan.modulation.enabled is True
    assert plan.modulation.mix == 0.28
    assert plan.stereo.width == 1.30
    assert any("muffle: radio" in t for t in traces)
    assert any("delay: 1/8" in t for t in traces)
    assert any("wobble: dreamy" in t for t in traces)
    assert any("warmth: warm" in t for t in traces)
    assert any("stereo feel: wide" in t for t in traces)

    # Render synthetic 2s stereo signal to verify no clipping and valid FLAC output
    sr = 44100
    t = np.linspace(0, 2.0, sr * 2, endpoint=False, dtype=np.float32)
    stereo = np.stack(
        [0.4 * np.sin(2 * np.pi * 440 * t), 0.4 * np.sin(2 * np.pi * 442 * t)],
        axis=1,
    )
    src = tmp_path / "src.wav"
    out = tmp_path / "out.flac"
    sf.write(src, stereo, sr, subtype="FLOAT")

    result = render_audio(src, plan, output_path=out, bpm=120.0)
    assert out.exists()
    assert result.true_peak_dbtp <= -1.49


def test_repair_validates_and_repairs_composable_dials() -> None:
    repaired, warnings = validate_and_repair_intent(
        {
            "style": "custom",
            "muffle": "off",
            "delay_feel": "dotted_eighth",
            "wobble": "bogus_wobble",
            "warmth_drive": "warm",
            "stereo_feel": "",
        }
    )
    assert repaired.muffle is None
    assert repaired.delay_feel == "dotted_eighth"
    assert repaired.wobble is None
    assert repaired.warmth_drive == "warm"
    assert repaired.stereo_feel is None
    assert len(warnings) == 1
    assert "wobble" in warnings[0]


def test_save_and_plan_adaptive_custom_preset() -> None:
    preset_name = f"AI Hybrid Test {uuid4().hex[:8]}"
    track_id = uuid4()
    preset_id: str | None = None

    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Adaptive Preset Test Track",
            artist="Tester",
            file_key=f"tracks/{track_id}.wav",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"v11d-{track_id}".encode()).hexdigest(),
            status="ready",
            song_dna={
                "bpm": 100.0,
                "bass_energy_ratio": 0.55,
                "onset_density": 2.4,
                "spectral_centroid_hz": 2000.0,
                "vocal_ratio": 0.45,
            },
        )
        db.add(track)
        db.commit()

    try:
        create_res = client.post(
            "/api/presets",
            json={
                "name": preset_name,
                "description": "slowed underwater with 8D",
                "kind": "adaptive",
                "intent": {
                    "style": "custom",
                    "intensity": 0.7,
                    "vocals": "keep",
                    "bass": "more",
                    "reverb_feel": "hall",
                    "ambience": [],
                    "spatial_8d": True,
                    "spatial_mode": "8d",
                    "explicit_tempo_ratio": 0.86,
                    "muffle": "deep",
                    "wobble": "dreamy",
                },
            },
        )
        assert create_res.status_code == 201, create_res.text
        created = create_res.json()
        preset_id = created["id"]
        assert created["kind"] == "adaptive"
        assert created["is_system"] is False
        assert created["intent"]["muffle"] == "deep"

        list_res = client.get("/api/presets")
        assert list_res.status_code == 200
        assert any(p["id"] == preset_id for p in list_res.json())

        plan_res = client.post(
            f"/api/tracks/{track_id}/plans",
            json={"preset_id": preset_id},
        )
        assert plan_res.status_code == 200, plan_res.text
        plan_data = plan_res.json()
        assert plan_data["remix_plan"]["tone_lofi"]["lowpass_hz"] == 520.0
        assert plan_data["remix_plan"]["modulation"]["enabled"] is True

        del_res = client.delete(f"/api/presets/{preset_id}")
        assert del_res.status_code == 200
        preset_id = None
    finally:
        with SessionLocal() as db:
            if preset_id is not None:
                p = db.scalar(select(Preset).where(Preset.id == preset_id))
                if p is not None:
                    db.delete(p)
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
            db.commit()
