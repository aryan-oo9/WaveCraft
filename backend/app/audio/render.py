from __future__ import annotations

import logging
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

logger = logging.getLogger("wavecraft.audio.render")

ENGINE_VERSION = "0.2.1"
DEFAULT_IR_DIR = Path(__file__).resolve().parents[3] / "assets" / "impulse_responses"
DEFAULT_AMBIENCE_DIR = Path(__file__).resolve().parents[3] / "assets" / "ambience"
STEM_NAMES = ("vocals", "drums", "bass", "other")
AMBIENCE_REF_LUFS = -23.0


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


def _has_all_stems(stems_dir: Path | None) -> bool:
    if stems_dir is None or not stems_dir.exists():
        return False
    return all(
        any((stems_dir / f"{name}{ext}").is_file() for ext in (".flac", ".wav"))
        for name in STEM_NAMES
    )


def _load_stem_buses(
    stems_dir: Path,
    plan: RemixPlan,
) -> tuple[np.ndarray, np.ndarray, int]:
    """Load and sum stems into (pan_bus: vocals+other, center_bus: drums+bass)."""
    gains = {
        "vocals": plan.stems.vocals,
        "drums": plan.stems.drums,
        "bass": plan.stems.bass,
        "other": plan.stems.other,
    }
    loaded: dict[str, np.ndarray] = {}
    target_sr: int | None = None
    min_len: int | None = None

    for stem_name in STEM_NAMES:
        stem_path = next(
            (
                stems_dir / f"{stem_name}{ext}"
                for ext in (".flac", ".wav")
                if (stems_dir / f"{stem_name}{ext}").is_file()
            ),
            None,
        )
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
        loaded[stem_name] = scaled
        min_len = len(scaled) if min_len is None else min(min_len, len(scaled))

    assert target_sr is not None and min_len is not None
    pan_bus = np.ascontiguousarray(
        loaded["vocals"][:min_len] + loaded["other"][:min_len], dtype=np.float32
    )
    center_bus = np.ascontiguousarray(
        loaded["drums"][:min_len] + loaded["bass"][:min_len], dtype=np.float32
    )
    return pan_bus, center_bus, target_sr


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


def _find_ambience_file(name: str, ambience_dir: Path) -> Path | None:
    if not ambience_dir.exists():
        return None
    for ext in (".flac", ".wav"):
        candidate = ambience_dir / f"{name}{ext}"
        if candidate.is_file():
            return candidate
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


def _apply_8d_panning(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    bpm: float | None,
) -> np.ndarray:
    """Beat-synced equal-power L/R panning with behind-the-head darkening and dip."""
    n_samples = len(audio)
    if n_samples == 0:
        return audio

    effective_bpm = float(bpm) if bpm and bpm > 0 else 100.0
    freq_hz = effective_bpm / (240.0 * plan.spatial_8d.bars_per_cycle)
    depth = plan.spatial_8d.depth

    t = np.arange(n_samples, dtype=np.float64) / float(sr)
    theta = 2.0 * math.pi * freq_hz * t

    # Equal-power pan in [0, 1] -> L=cos(angle), R=sin(angle)
    pan_pos = 0.5 + 0.5 * depth * np.sin(theta)
    angle = pan_pos * (math.pi / 2.0)
    gain_l = np.cos(angle)
    gain_r = np.sin(angle)

    # Behind-the-head darkening + subtle level dip when cos(theta) < 0
    back_amount = np.clip(-np.cos(theta), 0.0, 1.0)
    level_dip = 1.0 - (0.18 * depth * back_amount)

    dark_board = Pedalboard([LowpassFilter(cutoff_frequency_hz=3200.0)])
    dark_audio = dark_board(audio.T, sr).T
    dark_mix = (0.55 * depth * back_amount)[:, None]
    shaped = audio * (1.0 - dark_mix) + dark_audio * dark_mix

    # Collapse to centered mono-equivalent before spatial placement so L/R sweep is clean
    mono_ref = 0.5 * (shaped[:, 0] + shaped[:, 1])
    out = np.empty_like(audio, dtype=np.float32)
    out[:, 0] = (mono_ref * gain_l * level_dip).astype(np.float32)
    out[:, 1] = (mono_ref * gain_r * level_dip).astype(np.float32)
    return out


def _build_seamless_loop(
    loop_audio: np.ndarray,
    sr: int,
    target_len: int,
    seed: int,
) -> np.ndarray:
    """Create a seamless equal-power crossfaded loop of exact length target_len."""
    n = len(loop_audio)
    if n == 0:
        return np.zeros((target_len, 2), dtype=np.float32)

    fade_samples = min(int(round(3.0 * sr)), max(1, n // 4))
    if n > 2 * fade_samples:
        fade_out = np.sqrt(np.linspace(1.0, 0.0, fade_samples, dtype=np.float32))[:, None]
        fade_in = np.sqrt(np.linspace(0.0, 1.0, fade_samples, dtype=np.float32))[:, None]
        body = loop_audio[fade_samples : n - fade_samples]
        seam = loop_audio[n - fade_samples :] * fade_out + loop_audio[:fade_samples] * fade_in
        seamless_unit = np.vstack([seam, body])
    else:
        seamless_unit = loop_audio

    unit_len = len(seamless_unit)
    rng = np.random.default_rng(seed)
    offset = int(rng.integers(0, unit_len))
    rotated = np.roll(seamless_unit, -offset, axis=0)

    repeats = (target_len // unit_len) + 1
    tiled = np.tile(rotated, (repeats, 1))[:target_len]
    return np.ascontiguousarray(tiled, dtype=np.float32)


def _apply_ambience(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    ambience_dir: Path,
) -> np.ndarray:
    if not plan.ambience:
        return audio

    meter = pyln.Meter(sr)
    song_lufs = float(meter.integrated_loudness(audio))
    if not math.isfinite(song_lufs):
        song_lufs = plan.mastering.target_lufs

    mixed = audio.astype(np.float32, copy=True)
    target_len = len(mixed)

    for idx, layer in enumerate(plan.ambience):
        amb_path = _find_ambience_file(layer.name, ambience_dir)
        if amb_path is None:
            logger.warning("Ambience loop %r not found in %s; skipping", layer.name, ambience_dir)
            continue

        loop_audio, loop_sr = load_audio_stereo_float32(amb_path)
        if loop_sr != sr:
            loop_audio = soxr.resample(loop_audio, loop_sr, sr, quality="VHQ")

        loop_meter = pyln.Meter(sr)
        loop_lufs = float(loop_meter.integrated_loudness(loop_audio))
        if math.isfinite(loop_lufs):
            loop_audio = pyln.normalize.loudness(loop_audio, loop_lufs, AMBIENCE_REF_LUFS)

        loop_slice = _build_seamless_loop(
            loop_audio, sr, target_len=target_len, seed=plan.ambience_seed + idx
        )
        desired_lufs = song_lufs + layer.relative_db
        gain_db = desired_lufs - AMBIENCE_REF_LUFS
        scale = float(10.0 ** (gain_db / 20.0))
        mixed = mixed + (loop_slice * scale)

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


def _process_bus_through_fx(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    ir_dir: Path,
) -> tuple[np.ndarray, float, float, float]:
    t0 = time.perf_counter()
    tempo_ratio = plan.time_pitch.tempo_ratio
    if not math.isclose(tempo_ratio, 1.0, abs_tol=1e-6):
        audio = soxr.resample(audio, sr, sr / tempo_ratio, quality="VHQ")
        audio = np.ascontiguousarray(audio, dtype=np.float32)
    tp_sec = time.perf_counter() - t0

    t0 = time.perf_counter()
    audio = _apply_tone_lofi(audio, sr, plan)
    tone_sec = time.perf_counter() - t0

    t0 = time.perf_counter()
    audio = _apply_reverb(audio, sr, plan, ir_dir)
    rev_sec = time.perf_counter() - t0
    return audio, tp_sec, tone_sec, rev_sec


def render_audio(
    source_path: Path,
    plan: RemixPlan,
    stems_dir: Path | None = None,
    window: tuple[float, float] | None = None,
    output_path: Path | None = None,
    impulse_responses_dir: Path | None = None,
    ambience_dir: Path | None = None,
    bpm: float | None = None,
) -> RenderResult:
    """Pure DSP render core (zero FastAPI/DB dependencies)."""
    if plan.time_pitch.mode == "stretch":
        raise NotImplementedError(
            "time_pitch.mode='stretch' is scheduled for v0.3; use 'varispeed' in v0.2d."
        )

    timings: dict[str, float] = {}
    ir_dir = impulse_responses_dir or DEFAULT_IR_DIR
    amb_dir = ambience_dir or DEFAULT_AMBIENCE_DIR
    pitch_semitones = round(plan.time_pitch.derived_pitch_semitones, 3)

    # 1. Source Selection / Stem Bypass (load separated buses when needed or for 8D)
    t0 = time.perf_counter()
    needs_stem_gains = not plan.stems.is_unity()
    split_for_8d = plan.spatial_8d.enabled and _has_all_stems(stems_dir)

    if needs_stem_gains or split_for_8d:
        if stems_dir is None:
            raise ValueError("stems_dir is required when any stem gain != 1.0")
        pan_bus, center_bus, sr = _load_stem_buses(stems_dir, plan)
        pan_bus = _slice_window(pan_bus, sr, window)
        center_bus = _slice_window(center_bus, sr, window)
        used_stems = True
        timings["load_mix"] = round(time.perf_counter() - t0, 4)

        if split_for_8d:
            pan_bus, tp1, tone1, rev1 = _process_bus_through_fx(pan_bus, sr, plan, ir_dir)
            center_bus, tp2, tone2, rev2 = _process_bus_through_fx(center_bus, sr, plan, ir_dir)
            timings["time_pitch"] = round(tp1 + tp2, 4)
            timings["tone_lofi"] = round(tone1 + tone2, 4)
            timings["reverb"] = round(rev1 + rev2, 4)

            t8d = time.perf_counter()
            panned = _apply_8d_panning(pan_bus, sr, plan, bpm=bpm)
            min_len = min(len(panned), len(center_bus))
            audio = np.ascontiguousarray(
                panned[:min_len] + center_bus[:min_len], dtype=np.float32
            )
            timings["spatial_8d"] = round(time.perf_counter() - t8d, 4)
        else:
            audio = np.ascontiguousarray(pan_bus + center_bus, dtype=np.float32)
            audio, tp_sec, tone_sec, rev_sec = _process_bus_through_fx(audio, sr, plan, ir_dir)
            timings["time_pitch"] = round(tp_sec, 4)
            timings["tone_lofi"] = round(tone_sec, 4)
            timings["reverb"] = round(rev_sec, 4)
    else:
        audio, sr = load_audio_stereo_float32(source_path)
        audio = _slice_window(audio, sr, window)
        used_stems = False
        timings["load_mix"] = round(time.perf_counter() - t0, 4)

        audio, tp_sec, tone_sec, rev_sec = _process_bus_through_fx(audio, sr, plan, ir_dir)
        timings["time_pitch"] = round(tp_sec, 4)
        timings["tone_lofi"] = round(tone_sec, 4)
        timings["reverb"] = round(rev_sec, 4)

        if plan.spatial_8d.enabled:
            t8d = time.perf_counter()
            audio = _apply_8d_panning(audio, sr, plan, bpm=bpm)
            timings["spatial_8d"] = round(time.perf_counter() - t8d, 4)

    # 5. Ambience Layering (after tempo, reverb, and 8D)
    if plan.ambience:
        tamb = time.perf_counter()
        audio = _apply_ambience(audio, sr, plan, amb_dir)
        timings["ambience"] = round(time.perf_counter() - tamb, 4)

    # 6. Loudness Normalization + 4x True-Peak Ceiling (no Limiter)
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
