from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf
from sqlalchemy import select

from app.audio.adaptive import resolve_remix_plan
from app.audio.render import render_audio
from app.db.models import Preset
from app.db.session import SessionLocal
from app.schemas.intent import Intent
from app.schemas.remix import FilterSweepPlan, RemixPlan, SidechainPumpPlan


def _write_test_wav(path: Path, duration_sec: float = 10.0) -> Path:
    sr = 44100
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    sig = 0.25 * np.sin(2.0 * np.pi * 220.0 * t) + 0.25 * np.sin(2.0 * np.pi * 3500.0 * t)
    stereo = np.stack([sig, sig], axis=1).astype(np.float32)
    sf.write(path, stereo, sr, subtype="FLOAT")
    return path


def test_filter_sweep_reduces_early_highs_and_clamps_short_clips(tmp_path: Path) -> None:
    src = _write_test_wav(tmp_path / "sweep.wav", duration_sec=10.0)
    plan = RemixPlan(
        filter_sweep=FilterSweepPlan(enabled=True, intro_sec=6.0, outro_sec=0.0, start_hz=420.0)
    )
    res = render_audio(src, plan)
    sr = res.sample_rate
    early = res.audio[int(0.1 * sr) : int(0.4 * sr)]
    mid = res.audio[int(7.5 * sr) : int(8.0 * sr)]

    early_rms = float(np.sqrt(np.mean(early**2)))
    mid_rms = float(np.sqrt(np.mean(mid**2)))
    assert early_rms < mid_rms * 0.80
    assert res.true_peak_dbtp <= -1.49

    # Short clip (2s < intro 6s + outro 5s) must clamp cleanly without error
    short_src = _write_test_wav(tmp_path / "short.wav", duration_sec=2.0)
    short_plan = RemixPlan(
        filter_sweep=FilterSweepPlan(enabled=True, intro_sec=6.0, outro_sec=5.0, start_hz=420.0)
    )
    short_res = render_audio(short_src, short_plan)
    assert short_res.true_peak_dbtp <= -1.49


def test_sidechain_pump_creates_periodic_beat_dips(tmp_path: Path) -> None:
    src = _write_test_wav(tmp_path / "pump.wav", duration_sec=4.0)
    plan = RemixPlan(sidechain_pump=SidechainPumpPlan(enabled=True, depth=0.45, attack_ms=25.0))
    res = render_audio(src, plan, bpm=120.0)
    sr = res.sample_rate
    # At 120 BPM, beat period is 0.5s: beat dip around 0.525s vs recovered peak around 0.90s
    dip_slice = res.audio[int(0.515 * sr) : int(0.545 * sr)]
    peak_slice = res.audio[int(0.88 * sr) : int(0.95 * sr)]
    dip_rms = float(np.sqrt(np.mean(dip_slice**2)))
    peak_rms = float(np.sqrt(np.mean(peak_slice**2)))
    assert dip_rms < peak_rms * 0.78
    assert res.true_peak_dbtp <= -1.49


def test_v12a_styles_and_sharpened_presets_resolve_and_render(tmp_path: Path) -> None:
    src = _write_test_wav(tmp_path / "styles.wav", duration_sec=3.0)
    dna = {
        "bpm": 124.0,
        "bass_energy_ratio": 0.62,
        "onset_density": 3.1,
        "spectral_centroid_hz": 2200.0,
        "vocal_ratio": 0.45,
    }

    plan_lnd, _ = resolve_remix_plan(Intent(style="late_night_drive"), dna)
    assert plan_lnd.filter_sweep.enabled is True
    assert plan_lnd.filter_sweep.intro_sec == 6.0

    plan_sad, traces_sad = resolve_remix_plan(Intent(style="sad_heartbreak"), dna)
    assert plan_sad.time_pitch.tempo_ratio <= 0.82
    assert any("ultra slowed" in t for t in traces_sad)

    plan_phonk, _ = resolve_remix_plan(Intent(style="phonk_drift"), dna)
    assert plan_phonk.tone_lofi.bass_boost_db >= 7.0
    assert plan_phonk.tone_lofi.drive_db == 9.0
    assert render_audio(src, plan_phonk, bpm=124.0).true_peak_dbtp <= -1.49

    plan_club, _ = resolve_remix_plan(Intent(style="club_dj"), dna)
    assert plan_club.filter_sweep.enabled is True
    assert plan_club.sidechain_pump.enabled is True
    assert render_audio(src, plan_club, bpm=124.0).true_peak_dbtp <= -1.49


def test_0007_youtube_presets_seeded_in_db() -> None:
    with SessionLocal() as db:
        names = set(db.scalars(select(Preset.name).where(Preset.is_system.is_(True))).all())
    assert "Phonk / Drift" in names
    assert "Club / DJ Edit" in names
    assert len(names) >= 15
