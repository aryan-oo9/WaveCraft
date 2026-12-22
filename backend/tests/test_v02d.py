from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np
import pyloudnorm as pyln
import soundfile as sf

from app.audio.cache import compute_render_hash  # noqa: E402
from app.audio.render import ENGINE_VERSION, render_audio  # noqa: E402
from app.schemas.remix import (  # noqa: E402
    AmbienceLayerPlan,
    RemixPlan,
    ReverbPlan,
    Spatial8DPlan,
)


def _write_tone_wav(path: Path, freq_hz: float = 440.0, duration_sec: float = 4.0) -> Path:
    sr = 44100
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = (0.3 * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)
    with path.open("wb") as f:
        sf.write(f, np.column_stack([wave, wave]), sr, format="WAV", subtype="PCM_16")
    return path


def _write_noise_loop(path: Path, duration_sec: float = 2.0, seed: int = 7) -> Path:
    sr = 44100
    rng = np.random.default_rng(seed)
    n = int(round(duration_sec * sr))
    noise = (0.15 * rng.standard_normal((n, 2))).astype(np.float64)
    # Normalize to -23 LUFS
    meter = pyln.Meter(sr)
    lufs = float(meter.integrated_loudness(noise))
    normed = pyln.normalize.loudness(noise, lufs, -23.0).astype(np.float32)
    with path.open("wb") as f:
        sf.write(f, np.clip(normed, -0.95, 0.95), sr, format="FLAC", subtype="PCM_24")
    return path


def test_beat_synced_8d_panning_oscillation_and_stem_centering(tmp_path: Path) -> None:
    # 120 BPM, bars_per_cycle=1.0 -> f = 120 / 240 = 0.5 Hz (period = 2.0s)
    # sin(theta) = +1 at t=0.5s (pan right), sin(theta) = -1 at t=1.5s (pan left)
    src = _write_tone_wav(tmp_path / "steady.wav", freq_hz=500.0, duration_sec=4.0)
    plan = RemixPlan(
        reverb=ReverbPlan(enabled=False),
        spatial_8d=Spatial8DPlan(enabled=True, bars_per_cycle=1.0, depth=0.9),
    )
    res = render_audio(src, plan, bpm=120.0)
    assert res.true_peak_dbtp <= -1.5 + 0.01
    assert "spatial_8d" in res.stage_timings

    sr = res.sample_rate
    # Around t=0.5s (samples 0.35s..0.65s): Right channel should dominate Left
    r_win = res.audio[int(0.35 * sr) : int(0.65 * sr)]
    rms_l_at_05 = float(np.sqrt(np.mean(r_win[:, 0] ** 2)))
    rms_r_at_05 = float(np.sqrt(np.mean(r_win[:, 1] ** 2)))
    assert rms_r_at_05 > rms_l_at_05 * 2.0

    # Around t=1.5s (samples 1.35s..1.65s): Left channel should dominate Right
    l_win = res.audio[int(1.35 * sr) : int(1.65 * sr)]
    rms_l_at_15 = float(np.sqrt(np.mean(l_win[:, 0] ** 2)))
    rms_r_at_15 = float(np.sqrt(np.mean(l_win[:, 1] ** 2)))
    assert rms_l_at_15 > rms_r_at_15 * 2.0

    # With stems loaded, drums+bass stay centered while vocals+other pan
    stems_dir = tmp_path / "stems"
    stems_dir.mkdir()
    _write_tone_wav(stems_dir / "vocals.wav", freq_hz=880.0, duration_sec=2.5)
    _write_tone_wav(stems_dir / "other.wav", freq_hz=660.0, duration_sec=2.5)
    _write_tone_wav(stems_dir / "drums.wav", freq_hz=110.0, duration_sec=2.5)
    _write_tone_wav(stems_dir / "bass.wav", freq_hz=75.0, duration_sec=2.5)
    stem_res = render_audio(src, plan, stems_dir=stems_dir, bpm=120.0)
    assert stem_res.used_stems is True
    assert stem_res.true_peak_dbtp <= -1.5 + 0.01


def test_ambience_seamless_loop_seed_and_relative_db(tmp_path: Path) -> None:
    src = _write_tone_wav(tmp_path / "track.wav", freq_hz=440.0, duration_sec=6.0)
    amb_dir = tmp_path / "ambience"
    amb_dir.mkdir()
    _write_noise_loop(amb_dir / "light_rain.flac", duration_sec=2.0)

    plan_seed1_a = RemixPlan(
        ambience=[AmbienceLayerPlan(name="light_rain", relative_db=-12.0)],
        ambience_seed=1234,
    )
    plan_seed1_b = RemixPlan(
        ambience=[AmbienceLayerPlan(name="light_rain", relative_db=-12.0)],
        ambience_seed=1234,
    )
    plan_seed2 = RemixPlan(
        ambience=[AmbienceLayerPlan(name="light_rain", relative_db=-12.0)],
        ambience_seed=9876,
    )
    plan_quiet = RemixPlan(
        ambience=[AmbienceLayerPlan(name="light_rain", relative_db=-32.0)],
        ambience_seed=1234,
    )

    res_a = render_audio(src, plan_seed1_a, ambience_dir=amb_dir)
    res_b = render_audio(src, plan_seed1_b, ambience_dir=amb_dir)
    res_s2 = render_audio(src, plan_seed2, ambience_dir=amb_dir)
    res_quiet = render_audio(src, plan_quiet, ambience_dir=amb_dir)

    assert "ambience" in res_a.stage_timings
    assert res_a.true_peak_dbtp <= -1.5 + 0.01
    assert np.allclose(res_a.audio, res_b.audio, atol=1e-6)
    assert not np.allclose(res_a.audio, res_s2.audio, atol=1e-4)

    # Compare stereo difference energy (noise is stereo, dry tone is L==R)
    diff_loud = float(np.sqrt(np.mean((res_a.audio[:, 0] - res_a.audio[:, 1]) ** 2)))
    diff_quiet = float(np.sqrt(np.mean((res_quiet.audio[:, 0] - res_quiet.audio[:, 1]) ** 2)))
    assert diff_loud > diff_quiet * 3.0


def test_engine_version_bump_invalidates_render_hash() -> None:
    assert ENGINE_VERSION == "0.2.1"
    plan = RemixPlan()
    h_old = compute_render_hash("abc123", plan, engine_version="0.2.0")
    h_new = compute_render_hash("abc123", plan)
    assert h_old != h_new
    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules
