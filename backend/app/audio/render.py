from __future__ import annotations

import math
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pyloudnorm as pyln
import soundfile as sf
import soxr
from pedalboard import (
    Bitcrush,
    Convolution,
    HighpassFilter,
    LowpassFilter,
    LowShelfFilter,
    Pedalboard,
    Reverb,
)

from app.audio.analysis import load_audio_stereo_float32
from app.schemas.remix import RemixPlan

ENGINE_VERSION = "0.2.0"
DEFAULT_IR_DIR = Path(__file__).resolve().parents[3] / "assets" / "impulse_responses"
STEM_NAMES = ("vocals", "drums", "bass", "other")


@dataclass
class RenderResult:
    audio: np.ndarray
    sample_rate: int
    duration_sec: float
    integrated_lufs: float
    true_peak_dbtp: float
    pitch_semitones: float
    used_stems: bool
    stage_timings: dict[str, float]
    output_path: Path | None = None


def measure_true_peak_dbtp(audio: np.ndarray, sr: int) -> float:
    """Measure 4x oversampled true peak in dBTP."""
    if audio.size == 0:
        return -120.0
    oversampled = soxr.resample(audio, sr, sr * 4, quality="VHQ")
    peak_linear = float(np.max(np.abs(oversampled)))
    return 20.0 * math.log10(max(peak_linear, 1e-12))


def write_flac_24bit(path: Path, audio: np.ndarray, sr: int) -> None:
    """Write stereo float32 audio as 24-bit FLAC using UTF-8 safe binary stream."""
    path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(audio, -1.0, 1.0)
    with path.open("wb") as f:
        sf.write(f, clipped, sr, format="FLAC", subtype="PCM_24")


def _load_and_mix_stems(stems_dir: Path, plan: RemixPlan) -> tuple[np.ndarray, int]:
    gains = {
        "vocals": plan.stems.vocals,
        "drums": plan.stems.drums,
        "bass": plan.stems.bass,
        "other": plan.stems.other,
    }
    mixed: np.ndarray | None = None
    target_sr: int | None = None

    for stem_name in STEM_NAMES:
        stem_path = None
        for ext in (".flac", ".wav"):
            candidate = stems_dir / f"{stem_name}{ext}"
            if candidate.is_file():
                stem_path = candidate
                break
        if stem_path is None:
            raise FileNotFoundError(
                f"Missing stem {stem_name!r} (.flac/.wav) in stems_dir={stems_dir}"
            )

        stem_audio, sr = load_audio_stereo_float32(stem_path)
        if target_sr is None:
            target_sr = sr
        elif sr != target_sr:
            stem_audio = soxr.resample(stem_audio, sr, target_sr, quality="VHQ")

        scaled = stem_audio * gains[stem_name]
        if mixed is None:
            mixed = scaled
        else:
            min_len = min(len(mixed), len(scaled))
            mixed = mixed[:min_len] + scaled[:min_len]

    assert mixed is not None and target_sr is not None
    return np.ascontiguousarray(mixed, dtype=np.float32), target_sr


def _slice_window(
    audio: np.ndarray,
    sr: int,
    window: tuple[float, float] | None,
) -> np.ndarray:
    if window is None:
        return audio
    start_sec, duration_sec = window
    if start_sec < 0 or duration_sec <= 0:
        raise ValueError(f"Invalid render window {window!r}: start >= 0 and duration > 0 required")
    start_idx = int(round(start_sec * sr))
    end_idx = int(round((start_sec + duration_sec) * sr))
    if start_idx >= len(audio):
        raise ValueError(
            f"Render window start {start_sec}s exceeds audio length {len(audio) / sr:.2f}s"
        )
    sliced = audio[start_idx : min(end_idx, len(audio))]
    if len(sliced) == 0:
        raise ValueError("Render window produced empty audio slice")
    return np.ascontiguousarray(sliced, dtype=np.float32)


def _find_impulse_response(profile: str, ir_dir: Path) -> Path | None:
    if not ir_dir.exists():
        return None
    for ext in (".flac", ".wav"):
        exact = ir_dir / f"{profile}{ext}"
        if exact.is_file():
            return exact
    for path in sorted(ir_dir.iterdir(), key=lambda p: p.name.lower()):
        if (
            path.is_file()
            and path.suffix.lower() in {".flac", ".wav"}
            and profile in path.stem.lower()
        ):
            return path
    return None


def _apply_tone_lofi(audio: np.ndarray, sr: int, plan: RemixPlan) -> np.ndarray:
    if plan.tone_lofi.is_noop():
        return audio
    plugins = []
    if plan.tone_lofi.highpass_hz is not None:
        plugins.append(HighpassFilter(cutoff_frequency_hz=plan.tone_lofi.highpass_hz))
    if plan.tone_lofi.lowpass_hz is not None:
        plugins.append(LowpassFilter(cutoff_frequency_hz=plan.tone_lofi.lowpass_hz))
    if not math.isclose(plan.tone_lofi.bass_boost_db, 0.0, abs_tol=1e-6):
        plugins.append(
            LowShelfFilter(cutoff_frequency_hz=120.0, gain_db=plan.tone_lofi.bass_boost_db)
        )
    if plan.tone_lofi.bitcrush_bits is not None:
        plugins.append(Bitcrush(bit_depth=plan.tone_lofi.bitcrush_bits))

    board = Pedalboard(plugins)
    processed = board(audio.T, sr).T
    return np.ascontiguousarray(processed, dtype=np.float32)


def _apply_reverb(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    ir_dir: Path,
) -> np.ndarray:
    if not plan.reverb.enabled or plan.reverb.profile == "none":
        return audio

    room_size, damping, wet_level, highpass_hz = plan.reverb.resolve_params()
    if wet_level <= 1e-6:
        return audio

    dry_level = max(0.5, 1.0 - 0.6 * wet_level)
    tail_sec = 2.0 + 2.5 * room_size
    tail_samples = int(round(tail_sec * sr))
    dry_padded = np.pad(audio, ((0, tail_samples), (0, 0)), mode="constant")

    reverb_plugin: Reverb | Convolution
    if plan.reverb.profile in {"hall", "cathedral"}:
        ir_path = _find_impulse_response(plan.reverb.profile, ir_dir)
        if ir_path is not None:
            ir_audio, ir_sr = load_audio_stereo_float32(ir_path)
            reverb_plugin = Convolution(ir_audio.T, mix=1.0, sample_rate=float(ir_sr))
        else:
            reverb_plugin = Reverb(
                room_size=room_size,
                damping=damping,
                wet_level=1.0,
                dry_level=0.0,
                width=1.0,
            )
    else:
        reverb_plugin = Reverb(
            room_size=room_size,
            damping=damping,
            wet_level=1.0,
            dry_level=0.0,
            width=1.0,
        )

    wet_board = Pedalboard(
        [
            HighpassFilter(cutoff_frequency_hz=highpass_hz),
            reverb_plugin,
        ]
    )
    wet_padded = wet_board(dry_padded.T, sr).T
    mixed = (dry_level * dry_padded) + (wet_level * wet_padded)
    return np.ascontiguousarray(mixed, dtype=np.float32)


def _master_audio(audio: np.ndarray, sr: int, plan: RemixPlan) -> tuple[np.ndarray, float, float]:
    meter = pyln.Meter(sr)
    measured_lufs = float(meter.integrated_loudness(audio))
    if math.isfinite(measured_lufs):
        mastered = pyln.normalize.loudness(audio, measured_lufs, plan.mastering.target_lufs)
    else:
        mastered = audio.copy()

    peak_dbtp = measure_true_peak_dbtp(mastered, sr)
    limit_dbtp = plan.mastering.true_peak_limit_db
    if peak_dbtp > limit_dbtp:
        attenuation_db = limit_dbtp - peak_dbtp
        mastered = mastered * (10.0 ** (attenuation_db / 20.0))

    final_lufs = float(meter.integrated_loudness(mastered))
    if not math.isfinite(final_lufs):
        final_lufs = -70.0
    final_true_peak = measure_true_peak_dbtp(mastered, sr)
    return (
        np.ascontiguousarray(mastered, dtype=np.float32),
        round(final_lufs, 2),
        round(final_true_peak, 2),
    )


def render_audio(
    source_path: Path,
    plan: RemixPlan,
    stems_dir: Path | None = None,
    window: tuple[float, float] | None = None,
    output_path: Path | None = None,
    impulse_responses_dir: Path | None = None,
) -> RenderResult:
    """Pure DSP render core (zero FastAPI/DB dependencies)."""
    if plan.time_pitch.mode == "stretch":
        raise NotImplementedError(
            "time_pitch.mode='stretch' is scheduled for v0.3; use 'varispeed' in v0.2b."
        )

    timings: dict[str, float] = {}

    # 1. Source Selection / Stem Bypass
    t0 = time.perf_counter()
    used_stems = not plan.stems.is_unity()
    if not used_stems:
        audio, sr = load_audio_stereo_float32(source_path)
    else:
        if stems_dir is None:
            raise ValueError("stems_dir is required when any stem gain != 1.0")
        audio, sr = _load_and_mix_stems(stems_dir, plan)

    audio = _slice_window(audio, sr, window)
    timings["load_mix"] = round(time.perf_counter() - t0, 4)

    # 2. Tempo / Pitch (soxr VHQ varispeed)
    t0 = time.perf_counter()
    tempo_ratio = plan.time_pitch.tempo_ratio
    pitch_semitones = round(plan.time_pitch.derived_pitch_semitones, 3)
    if not math.isclose(tempo_ratio, 1.0, abs_tol=1e-6):
        audio = soxr.resample(audio, sr, sr / tempo_ratio, quality="VHQ")
        audio = np.ascontiguousarray(audio, dtype=np.float32)
    timings["time_pitch"] = round(time.perf_counter() - t0, 4)

    # 3. EQ & Tone
    t0 = time.perf_counter()
    audio = _apply_tone_lofi(audio, sr, plan)
    timings["tone_lofi"] = round(time.perf_counter() - t0, 4)

    # 4. Reverb (with high-passed send & padded tail)
    t0 = time.perf_counter()
    ir_dir = impulse_responses_dir or DEFAULT_IR_DIR
    audio = _apply_reverb(audio, sr, plan, ir_dir)
    timings["reverb"] = round(time.perf_counter() - t0, 4)

    # 5. Loudness Normalization + 4x True-Peak Ceiling (no Limiter)
    t0 = time.perf_counter()
    audio, final_lufs, final_true_peak = _master_audio(audio, sr, plan)
    timings["mastering"] = round(time.perf_counter() - t0, 4)

    if output_path is not None:
        t0 = time.perf_counter()
        write_flac_24bit(output_path, audio, sr)
        timings["encode"] = round(time.perf_counter() - t0, 4)

    duration_sec = round(float(len(audio) / sr), 3)
    return RenderResult(
        audio=audio,
        sample_rate=sr,
        duration_sec=duration_sec,
        integrated_lufs=final_lufs,
        true_peak_dbtp=final_true_peak,
        pitch_semitones=pitch_semitones,
        used_stems=used_stems,
        stage_timings=timings,
        output_path=output_path,
    )
