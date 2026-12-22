from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import soundfile as sf
from sqlalchemy import select

from app.ai.repair import validate_and_repair_intent  # noqa: E402
from app.audio.adaptive import bpm_to_delay_ms, resolve_remix_plan  # noqa: E402
from app.audio.cache import compute_render_hash  # noqa: E402
from app.audio.render import ENGINE_VERSION, render_audio  # noqa: E402
from app.db.models import Preset  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.schemas.intent import Intent  # noqa: E402
from app.schemas.remix import (  # noqa: E402
    DelayPlan,
    ModulationPlan,
    RemixPlan,
    ReverbPlan,
    Spatial8DPlan,
    StereoPlan,
    ToneLofiPlan,
)


def _write_stereo_diff_wav(
    path: Path,
    freq_hz: float,
    duration_sec: float = 1.5,
    sr: int = 44100,
) -> Path:
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    left = (0.4 * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)
    right = (0.15 * np.cos(2.0 * math.pi * freq_hz * t)).astype(np.float32)
    with path.open("wb") as f:
        sf.write(f, np.column_stack([left, right]), sr, format="WAV", subtype="FLOAT")
    return path


def test_mid_side_stereo_width_and_mono_sub_bass(tmp_path: Path) -> None:
    src_1k = _write_stereo_diff_wav(tmp_path / "diff_1k.wav", freq_hz=1000.0)
    src_60 = _write_stereo_diff_wav(tmp_path / "diff_60.wav", freq_hz=60.0)

    # 1. width=0.0 collapses to pure mono (L ~= R)
    mono_res = render_audio(src_1k, RemixPlan(stereo=StereoPlan(width=0.0)))
    assert float(np.max(np.abs(mono_res.audio[:, 0] - mono_res.audio[:, 1]))) < 1e-5

    # 2. width=1.4 increases side RMS relative to width=1.0
    base_res = render_audio(src_1k, RemixPlan(stereo=StereoPlan(width=1.0)))
    wide_res = render_audio(src_1k, RemixPlan(stereo=StereoPlan(width=1.4)))
    side_base = float(np.sqrt(np.mean((base_res.audio[:, 0] - base_res.audio[:, 1]) ** 2)))
    side_wide = float(np.sqrt(np.mean((wide_res.audio[:, 0] - wide_res.audio[:, 1]) ** 2)))
    assert side_wide > side_base * 1.15

    # 3. mono_below_hz=120 removes side energy on 60 Hz while preserving side energy on 1000 Hz
    sub_mono = render_audio(src_60, RemixPlan(stereo=StereoPlan(width=1.0, mono_below_hz=120.0)))
    high_mono = render_audio(src_1k, RemixPlan(stereo=StereoPlan(width=1.0, mono_below_hz=120.0)))
    sub_side = float(
        np.sqrt(np.mean((sub_mono.audio[4410:, 0] - sub_mono.audio[4410:, 1]) ** 2))
    )
    high_side = float(
        np.sqrt(np.mean((high_mono.audio[4410:, 0] - high_mono.audio[4410:, 1]) ** 2))
    )
    assert sub_side < 0.03
    assert high_side > sub_side * 5.0


def test_spatial_modes_render_cleanly(tmp_path: Path) -> None:
    src = _write_stereo_diff_wav(tmp_path / "spatial.wav", freq_hz=440.0, duration_sec=2.0)
    for mode in ("stereo_wide", "4d", "8d"):
        plan = RemixPlan(
            spatial_8d=Spatial8DPlan(enabled=(mode != "stereo_wide"), mode=mode, depth=0.75),
            reverb=ReverbPlan(enabled=True, profile="room", wet_level=0.22),
        )
        res = render_audio(src, plan, bpm=120.0)
        assert res.true_peak_dbtp <= -1.5 + 0.01
        assert abs(res.integrated_lufs - (-14.0)) <= 3.0


def test_bpm_synced_filtered_delay_on_impulse(tmp_path: Path) -> None:
    sr = 44100
    audio = np.zeros((int(2.0 * sr), 2), dtype=np.float32)
    t_b = np.linspace(0.0, 0.015, int(0.015 * sr), endpoint=False, dtype=np.float32)
    burst = (0.7 * np.sin(2.0 * math.pi * 800.0 * t_b)).astype(np.float32)
    start = int(0.05 * sr)
    audio[start : start + len(burst), 0] = burst
    audio[start : start + len(burst), 1] = burst
    src = tmp_path / "delay_imp.wav"
    with src.open("wb") as f:
        sf.write(f, audio, sr, format="WAV", subtype="FLOAT")

    delay_ms = bpm_to_delay_ms(120.0, "1/4")
    assert delay_ms == 500.0
    plan = RemixPlan(
        delay=DelayPlan(enabled=True, delay_ms=delay_ms, feedback=0.25, mix=0.35),
    )
    res = render_audio(src, plan)
    assert res.true_peak_dbtp <= -1.5 + 0.01

    # Gap before 500ms echo (0.20s..0.45s) should be quiet; echo at ~0.55s should be clear
    gap = res.audio[int(0.20 * sr) : int(0.45 * sr)]
    echo = res.audio[int(0.54 * sr) : int(0.58 * sr)]
    assert float(np.sqrt(np.mean(echo**2))) > float(np.sqrt(np.mean(gap**2))) * 5.0


def test_modulation_drive_and_mid_bump_render_cleanly(tmp_path: Path) -> None:
    src = _write_stereo_diff_wav(tmp_path / "fx.wav", freq_hz=660.0, duration_sec=1.5)
    plan = RemixPlan(
        tone_lofi=ToneLofiPlan(
            highpass_hz=300.0,
            lowpass_hz=3400.0,
            drive_db=6.0,
            mid_bump_db=4.5,
        ),
        modulation=ModulationPlan(enabled=True, rate_hz=0.5, depth=0.3, mix=0.25),
    )
    res = render_audio(src, plan)
    assert res.true_peak_dbtp <= -1.5 + 0.01
    assert np.all(np.isfinite(res.audio))


def test_repair_silently_drops_none_ambience_and_warns_on_real_unknown() -> None:
    clean_intent, clean_warnings = validate_and_repair_intent(
        {
            "style": "slowed_reverb",
            "ambience": [
                {"name": "none", "level": "subtle"},
                {"name": "off", "level": "medium"},
                {"name": "", "level": "present"},
            ],
        },
        available_ambience=["light_rain"],
    )
    assert clean_intent.ambience == []
    assert clean_warnings == []

    warn_intent, warn_list = validate_and_repair_intent(
        {
            "style": "slowed_reverb",
            "ambience": [{"name": "thunder_spaceship", "level": "medium"}],
        },
        available_ambience=["light_rain"],
    )
    assert warn_intent.ambience == []
    assert any("thunder_spaceship" in w for w in warn_list)


def test_chill_modes_and_7_new_studio_styles(tmp_path: Path) -> None:
    assert ENGINE_VERSION == "0.5.0"
    dna = {
        "bpm": 118.0,
        "bass_energy_ratio": 0.62,
        "onset_density": 3.4,
        "spectral_centroid_hz": 2400.0,
        "vocal_ratio": 0.40,
    }

    # Verify chill modes are genuinely distinct
    lofi_plan, _ = resolve_remix_plan(Intent(style="lofi"), dna)
    amb_plan, _ = resolve_remix_plan(Intent(style="ambient_chill"), dna)
    slow_plan, _ = resolve_remix_plan(Intent(style="slowed_reverb"), dna)
    assert lofi_plan.modulation.enabled is True and lofi_plan.tone_lofi.drive_db > 0.0
    assert amb_plan.delay.enabled is True and amb_plan.stereo.width >= 1.25
    assert slow_plan.time_pitch.tempo_ratio < amb_plan.time_pitch.tempo_ratio
    assert (
        len({lofi_plan.canonical_json(), amb_plan.canonical_json(), slow_plan.canonical_json()})
        == 3
    )

    # Verify all 7 new styles resolve + render cleanly
    src = _write_stereo_diff_wav(tmp_path / "studio.wav", freq_hz=440.0, duration_sec=1.5)
    stems_dir = tmp_path / "stems"
    stems_dir.mkdir()
    for s_name in ("vocals", "drums", "bass", "other"):
        _write_stereo_diff_wav(stems_dir / f"{s_name}.wav", freq_hz=440.0, duration_sec=1.5)

    new_styles = (
        "another_room",
        "underwater",
        "old_radio",
        "late_night_drive",
        "sad_heartbreak",
        "gym_bass",
        "vocal_focus",
    )
    hashes: set[str] = set()
    for style in new_styles:
        plan, traces = resolve_remix_plan(
            Intent(style=style), dna, available_ambience=["light_rain"]
        )
        assert len(traces) >= 1
        hashes.add(compute_render_hash("track123", plan))
        res = render_audio(
            src,
            plan,
            stems_dir=stems_dir if not plan.stems.is_unity() else None,
            bpm=dna["bpm"],
        )
        assert res.true_peak_dbtp <= -1.5 + 0.01

    assert len(hashes) == len(new_styles)


def test_0006_studio_presets_seeded_in_db() -> None:
    expected = {
        "In Another Room",
        "Underwater",
        "Old Radio",
        "Late Night Drive",
        "Sad / Heartbreak",
        "Gym / Bass Boost",
        "Vocal Focus",
    }
    with SessionLocal() as db:
        names = set(
            db.scalars(select(Preset.name).where(Preset.is_system.is_(True))).all()
        )
    assert expected.issubset(names)
