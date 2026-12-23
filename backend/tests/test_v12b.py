from __future__ import annotations

import hashlib
import math
from pathlib import Path
from unittest.mock import MagicMock
from uuid import uuid4

import numpy as np
import soundfile as sf

from app.ai.graph import parse_prompt_to_intent
from app.audio.cache import compute_render_hash
from app.audio.render import (
    _apply_8d_panning,
    render_audio,
    write_flac_24bit,
    write_wav_float32,
)
from app.core.config import Settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage
from app.db.session import SessionLocal
from app.schemas.remix import (
    FilterSweepPlan,
    RemixPlan,
    SidechainPumpPlan,
    Spatial8DPlan,
    StretchTimePitchPlan,
)


def _write_wav(path: Path, audio: np.ndarray, sr: int = 44100) -> Path:
    sf.write(path, audio.astype(np.float32), sr, subtype="FLOAT")
    return path


def test_8d_preserves_stereo_decorrelation_and_rms_level() -> None:
    sr = 44100
    n = sr * 8
    t = np.linspace(0.0, 8.0, n, endpoint=False, dtype=np.float32)
    left = 0.2 * np.sin(2.0 * np.pi * 220.0 * t) + 0.15 * np.sin(2.0 * np.pi * 660.0 * t)
    right = 0.2 * np.cos(2.0 * np.pi * 330.0 * t) + 0.15 * np.cos(2.0 * np.pi * 880.0 * t)
    stereo = np.stack([left, right], axis=1).astype(np.float32)
    plan = RemixPlan(
        spatial_8d=Spatial8DPlan(enabled=True, mode="8d", bars_per_cycle=4.0, depth=0.8)
    )

    out = _apply_8d_panning(stereo, sr, plan, bpm=120.0, beat_offset_sec=0.0)

    corr = float(np.corrcoef(out[:, 0], out[:, 1])[0, 1])
    assert corr < 0.70, f"Stereo collapsed: L/R corr={corr:.3f}"

    in_rms = float(np.sqrt(np.mean(stereo**2)))
    out_rms = float(np.sqrt(np.mean(out**2)))
    diff_db = abs(20.0 * math.log10(max(out_rms, 1e-12) / max(in_rms, 1e-12)))
    assert diff_db <= 0.6, f"RMS level shifted by {diff_db:.2f} dB"


def test_8d_tempo_ratio_scales_pan_cycle() -> None:
    sr = 44100
    n = sr * 10
    # Identical L/R tone to measure L-R pan oscillation period cleanly
    t = np.linspace(0.0, 10.0, n, endpoint=False, dtype=np.float32)
    mono = 0.3 * np.sin(2.0 * math.pi * 440.0 * t)
    stereo = np.stack([mono, mono], axis=1)

    plan_fast = RemixPlan(
        time_pitch=StretchTimePitchPlan(tempo_ratio=1.0),
        spatial_8d=Spatial8DPlan(enabled=True, mode="8d", bars_per_cycle=2.0, depth=0.8),
    )
    plan_slow = RemixPlan(
        time_pitch=StretchTimePitchPlan(tempo_ratio=0.75),
        spatial_8d=Spatial8DPlan(enabled=True, mode="8d", bars_per_cycle=2.0, depth=0.8),
    )

    out_fast = _apply_8d_panning(stereo, sr, plan_fast, bpm=120.0)
    out_slow = _apply_8d_panning(stereo, sr, plan_slow, bpm=120.0)

    # At 120 BPM, 2 bars = 4.0s at 1.0x vs 5.33s at 0.75x: L/R ratio at t=2.0s must differ
    diff_fast = float(np.mean(np.abs(out_fast[sr : 2 * sr, 0]) - np.abs(out_fast[sr : 2 * sr, 1])))
    diff_slow = float(np.mean(np.abs(out_slow[sr : 2 * sr, 0]) - np.abs(out_slow[sr : 2 * sr, 1])))
    assert abs(diff_fast - diff_slow) > 0.01


def test_beat_aligned_pump_and_preview_skips_filter_sweep(tmp_path: Path) -> None:
    sr = 44100
    t = np.linspace(0.0, 6.0, sr * 6, endpoint=False, dtype=np.float32)
    sig = 0.25 * np.sin(2.0 * np.pi * 220.0 * t) + 0.25 * np.sin(2.0 * np.pi * 3500.0 * t)
    src = _write_wav(tmp_path / "beat_sweep.wav", np.stack([sig, sig], axis=1), sr)

    # Beat offset at 0.25s -> pump dip occurs at 0.26s, not 0.01s
    pump_plan = RemixPlan(sidechain_pump=SidechainPumpPlan(enabled=True, depth=0.5, attack_ms=25.0))
    res_pump = render_audio(src, pump_plan, bpm=120.0, beat_offset_sec=0.25)
    rms_at_0 = float(np.sqrt(np.mean(res_pump.audio[int(0.01 * sr) : int(0.03 * sr)] ** 2)))
    rms_at_beat = float(np.sqrt(np.mean(res_pump.audio[int(0.26 * sr) : int(0.28 * sr)] ** 2)))
    assert rms_at_beat < rms_at_0 * 0.78

    # Preview window skips intro filter_sweep so early highs are NOT muffled
    sweep_plan = RemixPlan(
        filter_sweep=FilterSweepPlan(enabled=True, intro_sec=6.0, outro_sec=0.0, start_hz=420.0)
    )
    res_preview = render_audio(src, sweep_plan, window=(1.0, 3.0))
    assert "filter_sweep" not in res_preview.stage_timings


def test_render_hash_sensitivity_and_float_stretch_cache(tmp_path: Path) -> None:
    plan = RemixPlan(time_pitch=StretchTimePitchPlan(tempo_ratio=0.9))
    h1 = compute_render_hash("abc", plan, bpm=120.0, beat_offset_sec=0.0, stems_used=False)
    h2 = compute_render_hash("abc", plan, bpm=128.0, beat_offset_sec=0.0, stems_used=False)
    h3 = compute_render_hash("abc", plan, bpm=120.0, beat_offset_sec=0.2, stems_used=False)
    h4 = compute_render_hash("abc", plan, bpm=120.0, beat_offset_sec=0.0, stems_used=True)
    assert len({h1, h2, h3, h4}) == 4

    # Hot signal with peak > 1.2 must NOT clip to 1.0 in stretch layer cache
    sr = 44100
    t = np.linspace(0.0, 1.5, int(sr * 1.5), endpoint=False, dtype=np.float32)
    hot = 1.35 * np.sin(2.0 * np.pi * 440.0 * t)
    src = _write_wav(tmp_path / "hot.wav", np.stack([hot, hot], axis=1), sr)
    cache_dir = tmp_path / "layers"

    r1 = render_audio(src, plan, stretch_cache_dir=cache_dir)
    assert r1.stretch_cache_hit is False
    wav_files = list(cache_dir.glob("*.wav"))
    assert len(wav_files) == 1
    cached_data, _ = sf.read(wav_files[0], dtype="float32")
    assert float(np.max(np.abs(cached_data))) > 1.15

    r2 = render_audio(src, plan, stretch_cache_dir=cache_dir)
    assert r2.stretch_cache_hit is True


def test_atomic_writes_leave_no_tmp_files(tmp_path: Path) -> None:
    sr = 44100
    audio = np.zeros((1024, 2), dtype=np.float32)
    flac_path = tmp_path / "out.flac"
    wav_path = tmp_path / "layer.wav"
    write_flac_24bit(flac_path, audio, sr)
    write_wav_float32(wav_path, audio, sr)

    storage = LocalDiskStorage(tmp_path / "store")
    storage.save_bytes("tracks/test/a.bin", b"hello")

    assert flac_path.is_file()
    assert wav_path.is_file()
    assert list(tmp_path.rglob(".tmp_*")) == []


def test_publish_job_event_handles_redis_failure_safely() -> None:
    from app.workers.tasks import publish_job_event

    bad_redis = MagicMock()
    bad_redis.publish.side_effect = RuntimeError("redis down")
    job = Job(
        id=uuid4(),
        job_type="render",
        track_id=uuid4(),
        status="completed",
        stage=JobStage.COMPLETED,
        progress_pct=100,
    )
    # Must not raise even when Redis publish fails
    publish_job_event(bad_redis, job)


def test_offline_rag_short_circuit_and_gpu_worker_imports() -> None:
    spy_embedder = MagicMock()
    with SessionLocal() as db:
        res = parse_prompt_to_intent(
            "slowed and reverb late night",
            db=db,
            available_ambience=["light_rain"],
            embedder=spy_embedder,
            settings=Settings(groq_api_key=""),
        )
    assert res.provider == "offline_fallback"
    spy_embedder.embed_query.assert_not_called()

    gpu_worker_src = (
        Path(__file__).resolve().parents[1] / "app" / "workers" / "gpu_worker.py"
    ).read_text(encoding="utf-8")
    assert "app.api.routes" not in gpu_worker_src
    _ = hashlib.sha256(b"ok").hexdigest()
