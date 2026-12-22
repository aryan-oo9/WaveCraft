from __future__ import annotations

import hashlib
import math
import sys
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

import app.main  # noqa: E402
from app.audio.adaptive import resolve_remix_plan  # noqa: E402
from app.audio.cache import compute_render_hash  # noqa: E402
from app.audio.render import ENGINE_VERSION, render_audio  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.db.models import Track  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.schemas.intent import Intent  # noqa: E402
from app.schemas.remix import (  # noqa: E402
    RemixPlan,
    ReverbPlan,
    StretchTimePitchPlan,
    ToneLofiPlan,
)
from app.workers.tasks import render_remix_job  # noqa: E402


def _write_wav(path: Path, freq_hz: float = 440.0, duration_sec: float = 2.0) -> Path:
    sr = 44100
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = (0.35 * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)
    with path.open("wb") as f:
        sf.write(f, np.column_stack([wave, wave]), sr, format="WAV", subtype="PCM_16")
    return path


def test_abbey_road_wet_send_predelay_and_eq(tmp_path: Path) -> None:
    # Short impulse at t=0.05s followed by silence; verify dry impulse stays at 0.05s
    # while wet tail starts only after pre_delay_ms (50ms -> 0.10s) and is band-limited
    sr = 44100
    audio = np.zeros((int(2.0 * sr), 2), dtype=np.float32)
    t_burst = np.linspace(0.0, 0.01, int(0.01 * sr), endpoint=False, dtype=np.float32)
    burst = (0.6 * np.sin(2.0 * math.pi * 1000.0 * t_burst)).astype(np.float32)
    start = int(0.05 * sr)
    audio[start : start + len(burst), 0] = burst
    audio[start : start + len(burst), 1] = burst
    src = tmp_path / "impulse.wav"
    with src.open("wb") as f:
        sf.write(f, audio, sr, format="WAV", subtype="FLOAT")

    plan = RemixPlan(
        reverb=ReverbPlan(
            enabled=True,
            profile="room",
            wet_level=0.40,
            highpass_hz=400.0,
            lowpass_hz=8500.0,
            pre_delay_ms=50.0,
        )
    )
    res = render_audio(src, plan)
    # Dry impulse must still be present right at t=0.05s
    dry_window = res.audio[start : start + len(burst)]
    assert float(np.max(np.abs(dry_window))) > 0.1

    # Gap between impulse end (0.06s) and pre-delay end (0.10s) should stay near silent
    gap_window = res.audio[int(0.065 * sr) : int(0.095 * sr)]
    gap_rms = float(np.sqrt(np.mean(gap_window**2)))
    # Reverb tail after pre-delay (0.12s..0.35s) has clear wet energy
    wet_window = res.audio[int(0.12 * sr) : int(0.35 * sr)]
    wet_rms = float(np.sqrt(np.mean(wet_window**2)))
    assert wet_rms > gap_rms * 5.0


def test_recalibrated_bass_curve_separates_real_tracks() -> None:
    intent = Intent(style="slowed_reverb", intensity=0.6, reverb_feel="headphone_light")
    p_063, _ = resolve_remix_plan(intent, {"bpm": 120.0, "bass_energy_ratio": 0.63})
    p_065, _ = resolve_remix_plan(intent, {"bpm": 120.0, "bass_energy_ratio": 0.65})
    p_082, _ = resolve_remix_plan(intent, {"bpm": 120.0, "bass_energy_ratio": 0.82})

    assert p_063.reverb.highpass_hz is not None
    assert p_065.reverb.highpass_hz is not None
    assert p_082.reverb.highpass_hz is not None
    assert 370.0 <= p_063.reverb.highpass_hz < p_065.reverb.highpass_hz < p_082.reverb.highpass_hz
    assert p_082.reverb.highpass_hz >= 520.0
    assert p_082.reverb.lowpass_hz is not None and 8000.0 <= p_082.reverb.lowpass_hz <= 10000.0
    assert p_082.reverb.pre_delay_ms == 20.0


def test_speed_up_and_nightcore_bass_compensation_and_reverb() -> None:
    dna = {"bpm": 110.0, "bass_energy_ratio": 0.55, "onset_density": 3.0}
    su_plan, su_traces = resolve_remix_plan(
        Intent(style="speed_up", intensity=0.6, reverb_feel="none"), dna
    )
    nc_plan, nc_traces = resolve_remix_plan(
        Intent(style="nightcore", intensity=0.6, reverb_feel="headphone_light"), dna
    )

    assert 1.10 <= su_plan.time_pitch.tempo_ratio <= 1.18
    assert su_plan.reverb.enabled is False
    assert 1.5 <= su_plan.tone_lofi.bass_boost_db <= 2.5
    assert any("bass compensation" in t for t in su_traces)

    assert 1.20 <= nc_plan.time_pitch.tempo_ratio <= 1.28
    assert nc_plan.reverb.enabled is True
    assert nc_plan.reverb.wet_level is not None and 0.04 <= nc_plan.reverb.wet_level <= 0.08
    assert 1.0 <= nc_plan.tone_lofi.bass_boost_db <= 2.0
    assert any("nightcore" in t for t in nc_traces)


def test_stretch_mode_and_layer_cache_reuse(tmp_path: Path) -> None:
    src = _write_wav(tmp_path / "stretch_src.wav", freq_hz=440.0, duration_sec=2.0)
    layer_dir = tmp_path / "layers"
    layer_dir.mkdir()

    plan_1 = RemixPlan(
        time_pitch=StretchTimePitchPlan(mode="stretch", tempo_ratio=0.80, pitch_semitones=1.0),
        reverb=ReverbPlan(enabled=False),
    )
    res_1 = render_audio(src, plan_1, stretch_cache_dir=layer_dir)
    assert res_1.stretch_cache_hit is False
    assert abs(res_1.duration_sec - 2.5) <= 0.15
    assert len(list(layer_dir.glob("*.flac"))) == 1

    # Second render with tweaked EQ/reverb reuses stretched layer cache!
    plan_2 = RemixPlan(
        time_pitch=StretchTimePitchPlan(mode="stretch", tempo_ratio=0.80, pitch_semitones=1.0),
        reverb=ReverbPlan(enabled=True, profile="headphone_light", wet_level=0.25),
        tone_lofi=ToneLofiPlan(lowpass_hz=9000.0),
    )
    res_2 = render_audio(src, plan_2, stretch_cache_dir=layer_dir)
    assert res_2.stretch_cache_hit is True


def test_preview_render_hash_and_api_endpoints(tmp_path: Path, monkeypatch) -> None:
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True)
    track_id = uuid.uuid4()
    file_key = f"tracks/{track_id}/original.wav"
    wav_path = storage_dir / file_key
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    _write_wav(wav_path, freq_hz=330.0, duration_sec=35.0)
    content_hash = hashlib.sha256(wav_path.read_bytes()).hexdigest()

    test_settings = Settings(storage_root=str(storage_dir))
    monkeypatch.setattr("app.workers.tasks.get_settings", lambda: test_settings)
    app.main.app.dependency_overrides[get_settings] = lambda: test_settings

    enqueued: list[str] = []
    monkeypatch.setattr(
        "app.api.routes.remixes._enqueue_render_job",
        lambda settings, job_id: enqueued.append(str(job_id)),
    )

    with SessionLocal() as db:
        db.add(
            Track(
                id=track_id,
                title="Preview Track",
                artist="Tester",
                source_type="upload",
                status="ready",
                file_key=file_key,
                file_size_bytes=wav_path.stat().st_size,
                content_hash=content_hash,
                analysis_version="1.0",
                song_dna={
                    "bpm": 120.0,
                    "tempo_candidates": [60.0, 120.0],
                    "bass_energy_ratio": 0.63,
                    "onset_density": 3.0,
                    "spectral_centroid_hz": 2200.0,
                    "preview_start_sec": 2.0,
                    "vocal_ratio": None,
                },
                stems_cached=False,
            )
        )
        db.commit()

    custom_preset_id: str | None = None
    try:
        with TestClient(app.main.app) as client:
            # 1. Nightcore system preset seeded & cannot be deleted (403)
            presets = client.get("/api/presets").json()
            nightcore = next(p for p in presets if p["name"] == "Nightcore")
            assert nightcore["is_system"] is True
            del_sys = client.delete(f"/api/presets/{nightcore['id']}")
            assert del_sys.status_code == 403

            # 2. Create and delete custom preset
            custom_plan = RemixPlan(reverb=ReverbPlan(enabled=False))
            p_create = client.post(
                "/api/presets",
                json={
                    "name": f"My Custom {track_id.hex[:6]}",
                    "description": "Test fixed preset",
                    "kind": "fixed",
                    "remix_plan": custom_plan.model_dump(mode="json"),
                },
            )
            assert p_create.status_code == 201
            custom_preset_id = p_create.json()["id"]
            assert p_create.json()["is_system"] is False

            # 3. PATCH /api/tracks/{id}/bpm override
            bpm_resp = client.patch(f"/api/tracks/{track_id}/bpm", json={"bpm": 82.72})
            assert bpm_resp.status_code == 200
            assert bpm_resp.json()["song_dna"]["bpm"] == 82.72

            # 4. Preview render_hash differs from full render_hash
            h_full = compute_render_hash(content_hash, custom_plan, ENGINE_VERSION, preview=False)
            h_prev = compute_render_hash(content_hash, custom_plan, ENGINE_VERSION, preview=True)
            assert h_full != h_prev

            # 5. POST /remixes with preview=True renders ~30s window
            r_prev = client.post(
                f"/api/tracks/{track_id}/remixes",
                json={
                    "remix_plan": custom_plan.model_dump(mode="json"),
                    "mode": "knobs",
                    "preview": True,
                },
            )
            assert r_prev.status_code == 202
            assert r_prev.json()["preview"] is True
            job_id = r_prev.json()["job_id"]
            assert enqueued == [job_id]

            render_remix_job(job_id)
            detail = client.get(f"/api/remixes/{r_prev.json()['remix_id']}").json()
            assert detail["render"]["status"] == "completed"
            out_path = storage_dir / detail["render"]["output_file_key"]
            info = sf.info(str(out_path))
            assert 29.5 <= info.duration <= 30.5

            # Delete custom preset succeeds
            del_custom = client.delete(f"/api/presets/{custom_preset_id}")
            assert del_custom.status_code == 200
            custom_preset_id = None
    finally:
        with SessionLocal() as db:
            if custom_preset_id is not None:
                from app.db.models import Preset

                p_row = db.get(Preset, uuid.UUID(custom_preset_id))
                if p_row is not None:
                    db.delete(p_row)
            t_row = db.get(Track, track_id)
            if t_row is not None:
                db.delete(t_row)
            db.commit()
        app.main.app.dependency_overrides.clear()

    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules
