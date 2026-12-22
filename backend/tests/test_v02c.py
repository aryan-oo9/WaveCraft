from __future__ import annotations

import hashlib
import json
import sys
import uuid
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

import app.main  # noqa: E402
from app.audio.adaptive import resolve_remix_plan  # noqa: E402
from app.audio.cache import compute_render_hash  # noqa: E402
from app.cli import main as cli_main  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.db.models import Job, Render, Track  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.schemas.intent import Intent  # noqa: E402
from app.workers.tasks import render_remix_job  # noqa: E402


def _make_wav_file(path: Path, duration_sec: float = 1.5, sr: int = 44100) -> Path:
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = (0.35 * np.sin(2.0 * np.pi * 330.0 * t)).astype(np.float32)
    with path.open("wb") as f:
        sf.write(f, np.column_stack([wave, wave]), sr, format="WAV", subtype="PCM_16")
    return path


def test_adaptive_engine_produces_dna_driven_differences() -> None:
    intent = Intent(style="slowed_reverb", intensity=0.8, reverb_feel="headphone_light")

    # 1. Heavy-bass Punjabi track with busy drums
    punjabi_dna = {
        "bpm": 102.0,
        "bass_energy_ratio": 0.68,
        "onset_density": 4.8,
        "spectral_centroid_hz": 1900.0,
        "vocal_ratio": 0.36,
    }
    # 2. Slow acoustic Hindi ballad
    ballad_dna = {
        "bpm": 70.0,
        "bass_energy_ratio": 0.22,
        "onset_density": 1.6,
        "spectral_centroid_hz": 1700.0,
        "vocal_ratio": 0.52,
    }
    # 3. Bright synth-heavy English pop
    synth_dna = {
        "bpm": 124.0,
        "bass_energy_ratio": 0.30,
        "onset_density": 2.4,
        "spectral_centroid_hz": 3600.0,
        "vocal_ratio": None,
    }

    p_plan, p_traces = resolve_remix_plan(intent, punjabi_dna)
    b_plan, b_traces = resolve_remix_plan(intent, ballad_dna)
    s_plan, s_traces = resolve_remix_plan(intent, synth_dna)

    # Heavy bass gets higher reverb highpass cutoff & suppressed bass boost
    assert p_plan.reverb.highpass_hz is not None and b_plan.reverb.highpass_hz is not None
    assert p_plan.reverb.highpass_hz > b_plan.reverb.highpass_hz
    assert p_plan.tone_lofi.bass_boost_db < b_plan.tone_lofi.bass_boost_db

    # Busy drums reduce reverb wet level
    assert p_plan.reverb.wet_level is not None and b_plan.reverb.wet_level is not None
    assert p_plan.reverb.wet_level < b_plan.reverb.wet_level

    # 70 BPM ballad hits the 65 BPM floor (~0.9286) while 124 BPM pop slows deeper (~0.824)
    assert b_plan.time_pitch.tempo_ratio > s_plan.time_pitch.tempo_ratio
    assert any("65 BPM" in chip for chip in b_traces)

    # Bright synth pop gets warmer (lower) lowpass cutoff than ballad
    assert s_plan.tone_lofi.lowpass_hz is not None and b_plan.tone_lofi.lowpass_hz is not None
    assert s_plan.tone_lofi.lowpass_hz < b_plan.tone_lofi.lowpass_hz
    assert any("heavy bass" in chip for chip in p_traces)
    assert any("busy drums" in chip for chip in p_traces)
    assert any("bright mix" in chip for chip in s_traces)


def test_render_hash_determinism_and_sensitivity() -> None:
    plan_a, _ = resolve_remix_plan(Intent(style="slowed_reverb", intensity=0.6), {"bpm": 120.0})
    plan_b, _ = resolve_remix_plan(Intent(style="slowed_reverb", intensity=0.6), {"bpm": 120.0})
    plan_c, _ = resolve_remix_plan(Intent(style="slowed_reverb", intensity=0.8), {"bpm": 120.0})

    h1 = compute_render_hash("trackhash1", plan_a, engine_version="0.2.0")
    h2 = compute_render_hash("trackhash1", plan_b, engine_version="0.2.0")
    h3 = compute_render_hash("trackhash1", plan_c, engine_version="0.2.0")
    h4 = compute_render_hash("trackhash2", plan_a, engine_version="0.2.0")
    h5 = compute_render_hash("trackhash1", plan_a, engine_version="0.2.1")

    assert h1 == h2
    assert len({h1, h3, h4, h5}) == 4


def test_presets_plans_remixes_cache_and_retry_flow(tmp_path: Path, monkeypatch) -> None:
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True)
    track_id = uuid.uuid4()
    file_key = f"tracks/{track_id}/original.wav"
    wav_path = storage_dir / file_key
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    _make_wav_file(wav_path, duration_sec=1.5)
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
                title="नाद Test Track",
                artist="Tester",
                source_type="upload",
                status="ready",
                file_key=file_key,
                file_size_bytes=wav_path.stat().st_size,
                content_hash=content_hash,
                analysis_version="1.0",
                song_dna={
                    "bpm": 118.0,
                    "bass_energy_ratio": 0.42,
                    "onset_density": 3.5,
                    "spectral_centroid_hz": 2500.0,
                    "vocal_ratio": None,
                },
                stems_cached=False,
            )
        )
        db.commit()

    try:
        with TestClient(app.main.app) as client:
            # 1. Seeded adaptive presets
            presets_resp = client.get("/api/presets")
            assert presets_resp.status_code == 200
            presets = presets_resp.json()
            assert len(presets) >= 5
            slowed_preset = next(p for p in presets if p["name"] == "Slowed + Reverb")
            assert slowed_preset["kind"] == "adaptive"
            assert slowed_preset["is_system"] is True
            assert slowed_preset["remix_plan"] is None

            # 2. Decoupled POST /plans (from preset_id)
            plan_resp = client.post(
                f"/api/tracks/{track_id}/plans",
                json={"preset_id": slowed_preset["id"]},
            )
            assert plan_resp.status_code == 200
            plan_body = plan_resp.json()
            assert "remix_plan" in plan_body
            assert len(plan_body["rule_traces"]) >= 1

            # 3. POST /remixes -> 202 Accepted
            r1 = client.post(
                f"/api/tracks/{track_id}/remixes",
                json={
                    "remix_plan": plan_body["remix_plan"],
                    "mode": "preset",
                    "intent": plan_body["intent"],
                    "rule_traces": plan_body["rule_traces"],
                },
            )
            assert r1.status_code == 202
            body1 = r1.json()
            assert body1["cache_hit"] is False
            remix_id = body1["remix_id"]
            render_id = body1["render_id"]
            job_id = body1["job_id"]
            assert enqueued == [job_id]

            # 4. Run render worker task synchronously
            render_remix_job(job_id)

            # 5. Verify GET /remixes/{id}, /tracks/{id}/remixes, and 206 Range FLAC stream
            detail = client.get(f"/api/remixes/{remix_id}")
            assert detail.status_code == 200
            assert detail.json()["render"]["status"] == "completed"

            track_remixes = client.get(f"/api/tracks/{track_id}/remixes")
            assert track_remixes.status_code == 200
            assert len(track_remixes.json()) == 1

            audio_resp = client.get(
                f"/api/remixes/{remix_id}/audio",
                headers={"Range": "bytes=0-255"},
            )
            assert audio_resp.status_code == 206
            assert audio_resp.headers["accept-ranges"] == "bytes"
            assert audio_resp.headers["content-length"] == "256"
            assert audio_resp.content[:4] == b"fLaC"

            # 6. Cache hit on identical remix plan -> 200 OK
            r2 = client.post(
                f"/api/tracks/{track_id}/remixes",
                json={
                    "remix_plan": plan_body["remix_plan"],
                    "mode": "preset",
                    "intent": plan_body["intent"],
                    "rule_traces": plan_body["rule_traces"],
                },
            )
            assert r2.status_code == 200
            body2 = r2.json()
            assert body2["cache_hit"] is True
            assert body2["render_id"] == render_id

            # 7. Simulate failed render and verify retry resets existing Render row cleanly
            with SessionLocal() as db:
                row = db.get(Render, uuid.UUID(render_id))
                assert row is not None
                row.status = "failed"
                row.error_message = "Simulated error"
                db.commit()

            r3 = client.post(
                f"/api/tracks/{track_id}/remixes",
                json={
                    "remix_plan": plan_body["remix_plan"],
                    "mode": "preset",
                    "intent": plan_body["intent"],
                    "rule_traces": plan_body["rule_traces"],
                },
            )
            assert r3.status_code == 202
            assert r3.json()["render_id"] == render_id
            assert r3.json()["status"] == "queued"

            # Mark retried job completed so cleanup/delete succeeds
            with SessionLocal() as db:
                job_row = db.get(Job, uuid.UUID(r3.json()["job_id"]))
                assert job_row is not None
                job_row.status = "completed"
                db.commit()
    finally:
        with SessionLocal() as db:
            track_row = db.get(Track, track_id)
            if track_row is not None:
                db.delete(track_row)
                db.commit()
        app.main.app.dependency_overrides.clear()

    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules


def test_cli_compare_static_blind_pair(tmp_path: Path) -> None:
    src = _make_wav_file(tmp_path / "song.wav", duration_sec=2.0)
    out_dir = tmp_path / "blind_out"
    rc = cli_main(["render", str(src), "--compare-static", "--output", str(out_dir)])
    assert rc == 0
    assert (out_dir / "A.flac").is_file()
    assert (out_dir / "B.flac").is_file()
    key_file = out_dir / "answer_key.json"
    assert key_file.is_file()
    key_data = json.loads(key_file.read_text(encoding="utf-8"))
    assert {key_data["A"]["variant"], key_data["B"]["variant"]} == {"static", "adaptive"}
