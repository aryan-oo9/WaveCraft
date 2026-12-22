from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf
from pydantic import ValidationError

from app.audio.render import measure_true_peak_dbtp, render_audio  # noqa: E402
from app.cli import main as cli_main  # noqa: E402
from app.schemas.remix import (  # noqa: E402
    AmbienceLayerPlan,
    MasteringPlan,
    RemixPlan,
    ReverbPlan,
    Spatial8DPlan,
    StemGainsPlan,
    StretchTimePitchPlan,
    ToneLofiPlan,
    VarispeedTimePitchPlan,
)


def _write_sine_wav(
    path: Path,
    freq_hz: float = 1000.0,
    duration_sec: float = 2.0,
    amplitude: float = 0.4,
    sr: int = 44100,
) -> Path:
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = (amplitude * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)
    stereo = np.column_stack([wave, wave])
    with path.open("wb") as f:
        sf.write(f, stereo, sr, format="WAV", subtype="FLOAT")
    return path


def test_remix_plan_validation_rules() -> None:
    # Forbids pitch_semitones in varispeed mode
    with pytest.raises(ValidationError):
        RemixPlan.model_validate(
            {"time_pitch": {"mode": "varispeed", "tempo_ratio": 0.88, "pitch_semitones": -2.0}}
        )

    # Accepts pitch_semitones in stretch mode
    stretch_plan = RemixPlan(
        time_pitch=StretchTimePitchPlan(mode="stretch", tempo_ratio=0.9, pitch_semitones=-1.5)
    )
    assert stretch_plan.time_pitch.mode == "stretch"

    # Rejects out-of-range tempo_ratio
    with pytest.raises(ValidationError):
        RemixPlan(time_pitch=VarispeedTimePitchPlan(tempo_ratio=0.50))

    # Rejects out-of-range reverb wet_level
    with pytest.raises(ValidationError):
        RemixPlan(reverb=ReverbPlan(enabled=True, profile="room", wet_level=1.4))

    # Rejects > 2 ambience layers
    with pytest.raises(ValidationError):
        RemixPlan(
            ambience=[
                AmbienceLayerPlan(name="light_rain"),
                AmbienceLayerPlan(name="vinyl_crackle"),
                AmbienceLayerPlan(name="night_crickets"),
            ]
        )

    # Rejects invalid crossover
    with pytest.raises(ValidationError):
        RemixPlan(tone_lofi=ToneLofiPlan(highpass_hz=900.0, lowpass_hz=800.0))


def test_canonical_json_determinism() -> None:
    plan_a = RemixPlan(
        time_pitch=VarispeedTimePitchPlan(tempo_ratio=0.8800001),
        reverb=ReverbPlan(enabled=False, profile="room", wet_level=0.35),
        spatial_8d=Spatial8DPlan(enabled=False, depth=0.9),
        ambience=[
            AmbienceLayerPlan(name="vinyl_crackle", relative_db=-20.0002),
            AmbienceLayerPlan(name="light_rain", relative_db=-18.0004),
        ],
    )
    plan_b = RemixPlan(
        time_pitch=VarispeedTimePitchPlan(tempo_ratio=0.88),
        reverb=ReverbPlan(enabled=False, profile="none"),
        spatial_8d=Spatial8DPlan(enabled=False, depth=0.2),
        ambience=[
            AmbienceLayerPlan(name="light_rain", relative_db=-18.0),
            AmbienceLayerPlan(name="vinyl_crackle", relative_db=-20.0),
        ],
    )
    assert plan_a.canonical_json() == plan_b.canonical_json()
    assert '"reverb"' not in plan_a.canonical_json()
    assert '"spatial_8d"' not in plan_a.canonical_json()


def test_render_duration_and_varispeed_pitch(tmp_path: Path) -> None:
    src = _write_sine_wav(tmp_path / "tone_1k.wav", freq_hz=1000.0, duration_sec=2.0)
    plan = RemixPlan(
        time_pitch=VarispeedTimePitchPlan(tempo_ratio=0.80),
        reverb=ReverbPlan(enabled=False, profile="none"),
    )
    res = render_audio(src, plan)
    assert res.used_stems is False
    assert abs(res.duration_sec - 2.5) <= 0.02
    assert res.pitch_semitones == round(12.0 * math.log2(0.80), 3)

    # Check dominant FFT frequency shifted from 1000 Hz to 800 Hz
    mono = res.audio[:, 0]
    freqs = np.fft.rfftfreq(len(mono), d=1.0 / res.sample_rate)
    mag = np.abs(np.fft.rfft(mono))
    dominant_hz = float(freqs[int(np.argmax(mag))])
    assert abs(dominant_hz - 800.0) <= 2.0


def test_render_true_peak_ceiling_and_flac_output(tmp_path: Path) -> None:
    # Hot loud square-like composite signal that would overshoot -1.5 dBTP when boosted
    sr = 44100
    t = np.linspace(0.0, 2.0, sr * 2, endpoint=False, dtype=np.float32)
    sig = (0.95 * np.sin(2.0 * math.pi * 440.0 * t) + 0.25 * np.sin(2.0 * math.pi * 1320.0 * t))
    sig = np.clip(sig, -0.99, 0.99).astype(np.float32)
    src = tmp_path / "hot_नाद.wav"
    with src.open("wb") as f:
        sf.write(f, np.column_stack([sig, sig]), sr, format="WAV", subtype="FLOAT")

    out_flac = tmp_path / "hot_rendered_ਟੈਸਟ.flac"
    plan = RemixPlan(
        mastering=MasteringPlan(target_lufs=-6.0, true_peak_limit_db=-1.5),
    )
    res = render_audio(src, plan, output_path=out_flac)
    assert res.true_peak_dbtp <= -1.5 + 0.01
    assert out_flac.is_file()

    with out_flac.open("rb") as f:
        disk_audio, disk_sr = sf.read(f, dtype="float32")
    assert measure_true_peak_dbtp(disk_audio, disk_sr) <= -1.5 + 0.05


def test_render_reverb_tail_and_window_and_stem_bypass(tmp_path: Path) -> None:
    src = _write_sine_wav(tmp_path / "burst.wav", freq_hz=500.0, duration_sec=3.0)

    # 1. Reverb tail extends beyond dry signal end
    reverb_plan = RemixPlan(
        reverb=ReverbPlan(
            enabled=True,
            profile="headphone_light",
            wet_level=0.30,
            highpass_hz=200.0,
        ),
    )
    reverb_res = render_audio(src, reverb_plan)
    assert reverb_res.duration_sec > 4.5
    tail_start = int(3.2 * reverb_res.sample_rate)
    tail_end = int(3.8 * reverb_res.sample_rate)
    tail_slice = reverb_res.audio[tail_start:tail_end]
    assert float(np.sqrt(np.mean(tail_slice**2))) > 1e-4

    # 2. Window slice renders only the requested slice
    window_plan = RemixPlan(reverb=ReverbPlan(enabled=False))
    win_res = render_audio(src, window_plan, window=(1.0, 1.25))
    assert abs(win_res.duration_sec - 1.25) <= 0.02

    # 3. Stem bypass vs explicit stems_dir requirement
    bypass_res = render_audio(src, RemixPlan(), stems_dir=None)
    assert bypass_res.used_stems is False

    non_unity = RemixPlan(stems=StemGainsPlan(vocals=0.0, drums=1.0, bass=1.0, other=1.0))
    with pytest.raises(ValueError):
        render_audio(src, non_unity, stems_dir=None)

    stems_dir = tmp_path / "stems"
    stems_dir.mkdir()
    for name, amp in (("vocals", 0.5), ("drums", 0.2), ("bass", 0.2), ("other", 0.1)):
        _write_sine_wav(stems_dir / f"{name}.wav", freq_hz=440.0, duration_sec=1.5, amplitude=amp)
    stem_res = render_audio(src, non_unity, stems_dir=stems_dir)
    assert stem_res.used_stems is True

    # 4. Stretch mode renders cleanly in v0.3+
    stretch_res = render_audio(src, RemixPlan(time_pitch=StretchTimePitchPlan(tempo_ratio=0.9)))
    assert abs(stretch_res.duration_sec - (3.0 / 0.9)) <= 0.15


def test_cli_render_and_no_torch(tmp_path: Path) -> None:
    src = _write_sine_wav(tmp_path / "cli_input.wav", freq_hz=440.0, duration_sec=1.5)
    out = tmp_path / "cli_out.flac"
    rc = cli_main(["render", str(src), "--output", str(out), "--style", "slowed"])
    assert rc == 0
    assert out.is_file()
    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules


def test_render_emits_monotonic_progress_callbacks(tmp_path: Path) -> None:
    src = _write_sine_wav(tmp_path / "prog.wav", freq_hz=440.0, duration_sec=1.0)
    out = tmp_path / "prog.flac"
    events: list[tuple[str, int]] = []
    render_audio(
        src,
        RemixPlan(),
        output_path=out,
        on_progress=lambda stage, pct: events.append((stage, pct)),
    )
    pcts = [pct for _, pct in events]
    assert pcts[0] == 10
    assert pcts[-1] == 96
    assert pcts == sorted(pcts)
    assert len(set(pcts)) == len(pcts)
    assert all(10 <= p <= 96 for p in pcts)
