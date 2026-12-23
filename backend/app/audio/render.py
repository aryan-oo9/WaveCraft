from __future__ import annotations

import hashlib
import logging
import math
import os
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import pedalboard as pb
import pyloudnorm as pyln
import soundfile as sf
import soxr
from pedalboard import (
    Bitcrush,
    Chorus,
    Convolution,
    Delay,
    Distortion,
    HighpassFilter,
    LowpassFilter,
    LowShelfFilter,
    PeakFilter,
    Pedalboard,
    Reverb,
)
from scipy import signal

from app.audio.analysis import load_audio_stereo_float32
from app.schemas.remix import RemixPlan, StretchTimePitchPlan

logger = logging.getLogger("wavecraft.audio.render")

ENGINE_VERSION = "0.6.0"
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
    stretch_cache_hit: bool = False


def measure_true_peak_dbtp(audio: np.ndarray, sr: int) -> float:
    """Measure 4x oversampled true peak in dBTP."""
    if audio.size == 0:
        return -120.0
    oversampled = soxr.resample(audio, sr, sr * 4, quality="VHQ")
    peak_linear = float(np.max(np.abs(oversampled)))
    return 20.0 * math.log10(max(peak_linear, 1e-12))


def write_flac_24bit(path: Path, audio: np.ndarray, sr: int) -> None:
    """Atomically write stereo float32 audio as 24-bit FLAC using UTF-8 safe binary stream."""
    path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(audio, -1.0, 1.0)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".flac", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            sf.write(f, clipped, sr, format="FLAC", subtype="PCM_24")
            f.flush()
        os.replace(tmp_path, path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def write_wav_float32(path: Path, audio: np.ndarray, sr: int) -> None:
    """Atomically write stereo float32 audio as 32-bit float WAV (preserves peaks > 1.0)."""
    path.parent.mkdir(parents=True, exist_ok=True)
    data = np.ascontiguousarray(audio, dtype=np.float32)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", suffix=".wav", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            sf.write(f, data, sr, format="WAV", subtype="FLOAT")
            f.flush()
        os.replace(tmp_path, path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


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
    if plan.tone_lofi.mid_bump_db > 1e-6:
        plugins.append(
            PeakFilter(
                cutoff_frequency_hz=1500.0,
                gain_db=plan.tone_lofi.mid_bump_db,
                q=1.5,
            )
        )
    if plan.tone_lofi.bitcrush_bits is not None:
        plugins.append(Bitcrush(bit_depth=plan.tone_lofi.bitcrush_bits))

    processed = Pedalboard(plugins)(audio.T, sr).T if plugins else audio
    if plan.tone_lofi.drive_db > 1e-6:
        distorted = Pedalboard([Distortion(drive_db=plan.tone_lofi.drive_db)])(
            processed.T, sr
        ).T
        processed = (0.70 * processed) + (0.30 * distorted)

    return np.ascontiguousarray(processed, dtype=np.float32)


def _apply_delay(audio: np.ndarray, sr: int, plan: RemixPlan) -> np.ndarray:
    if not plan.delay.enabled or plan.delay.mix <= 1e-6:
        return audio
    delay_sec = plan.delay.delay_ms / 1000.0
    tail_sec = min(4.0, delay_sec * (1.0 + 3.0 * plan.delay.feedback) + 0.5)
    tail_samples = int(round(tail_sec * sr))
    dry_padded = np.pad(audio, ((0, tail_samples), (0, 0)), mode="constant")

    wet_board = Pedalboard(
        [
            HighpassFilter(cutoff_frequency_hz=plan.delay.highpass_hz),
            LowpassFilter(cutoff_frequency_hz=plan.delay.lowpass_hz),
            Delay(
                delay_seconds=delay_sec,
                feedback=plan.delay.feedback,
                mix=1.0,
            ),
        ]
    )
    wet_padded = wet_board(dry_padded.T, sr).T
    mixed = dry_padded + (plan.delay.mix * wet_padded)
    return np.ascontiguousarray(mixed, dtype=np.float32)


def _apply_modulation(audio: np.ndarray, sr: int, plan: RemixPlan) -> np.ndarray:
    if not plan.modulation.enabled or plan.modulation.mix <= 1e-6:
        return audio
    wet_board = Pedalboard(
        [
            HighpassFilter(cutoff_frequency_hz=150.0),
            Chorus(
                rate_hz=plan.modulation.rate_hz,
                depth=plan.modulation.depth,
                centre_delay_ms=7.0,
                feedback=0.0,
                mix=1.0,
            ),
        ]
    )
    wet = wet_board(audio.T, sr).T
    mix = plan.modulation.mix
    blended = audio * (1.0 - 0.30 * mix) + (mix * wet)
    return np.ascontiguousarray(blended, dtype=np.float32)


def _apply_stereo_width(audio: np.ndarray, sr: int, plan: RemixPlan) -> np.ndarray:
    width = plan.stereo.width
    mono_below_hz = plan.stereo.mono_below_hz
    if plan.spatial_8d.effective_mode == "stereo_wide":
        width = max(width, 1.25)
        mono_below_hz = max(mono_below_hz, 120.0)

    if math.isclose(width, 1.0, abs_tol=1e-6) and mono_below_hz <= 0.0:
        return audio

    mid = 0.5 * (audio[:, 0] + audio[:, 1])
    side = 0.5 * (audio[:, 0] - audio[:, 1])

    if mono_below_hz > 0.0:
        nyquist = sr * 0.5
        if mono_below_hz < nyquist:
            sos = signal.butter(4, mono_below_hz / nyquist, btype="highpass", output="sos")
            side = signal.sosfilt(sos, side).astype(np.float32)

    side = side * width
    out = np.empty_like(audio, dtype=np.float32)
    out[:, 0] = (mid + side).astype(np.float32)
    out[:, 1] = (mid - side).astype(np.float32)
    return out


def _apply_reverb(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    ir_dir: Path,
) -> np.ndarray:
    if not plan.reverb.enabled or plan.reverb.profile == "none":
        return audio

    room_size, damping, wet_level, highpass_hz, lowpass_hz, pre_delay_ms = (
        plan.reverb.resolve_params()
    )
    if wet_level <= 1e-6:
        return audio

    dry_level = max(0.5, 1.0 - 0.6 * wet_level)
    tail_sec = 2.0 + 2.5 * room_size + (pre_delay_ms / 1000.0)
    tail_samples = int(round(tail_sec * sr))
    dry_padded = np.pad(audio, ((0, tail_samples), (0, 0)), mode="constant")

    delay_samples = int(round((pre_delay_ms / 1000.0) * sr))
    if delay_samples > 0:
        wet_input = np.vstack(
            [np.zeros((delay_samples, 2), dtype=np.float32), dry_padded]
        )[: len(dry_padded)]
    else:
        wet_input = dry_padded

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

    # Abbey Road reverb send: pre-delay -> highpass -> lowpass -> reverb
    wet_board = Pedalboard(
        [
            HighpassFilter(cutoff_frequency_hz=highpass_hz),
            LowpassFilter(cutoff_frequency_hz=lowpass_hz),
            reverb_plugin,
        ]
    )
    wet_padded = wet_board(wet_input.T, sr).T
    mixed = (dry_level * dry_padded) + (wet_level * wet_padded)
    return np.ascontiguousarray(mixed, dtype=np.float32)


def _apply_8d_panning(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    bpm: float | None,
    beat_offset_sec: float = 0.0,
) -> np.ndarray:
    """Beat-synced equal-power L/R panning preserving stereo width and RMS level."""
    n_samples = len(audio)
    mode = plan.spatial_8d.effective_mode
    if n_samples == 0 or mode in {"off", "stereo_wide"}:
        return audio

    effective_bpm = float(bpm) if bpm and bpm > 0 else 100.0
    if mode == "4d":
        depth = min(plan.spatial_8d.depth, 0.38)
        bars_per_cycle = max(plan.spatial_8d.bars_per_cycle, 6.0)
    else:
        depth = plan.spatial_8d.depth
        bars_per_cycle = plan.spatial_8d.bars_per_cycle

    freq_hz = (effective_bpm * plan.time_pitch.tempo_ratio) / (240.0 * bars_per_cycle)

    t = (np.arange(n_samples, dtype=np.float64) / float(sr)) - beat_offset_sec
    theta = 2.0 * math.pi * freq_hz * t

    # Equal-power pan in [0, 1] -> L=cos(angle), R=sin(angle)
    pan_pos = 0.5 + 0.5 * depth * np.sin(theta)
    angle = pan_pos * (math.pi / 2.0)
    gain_l = np.cos(angle) * math.sqrt(2.0)
    gain_r = np.sin(angle) * math.sqrt(2.0)

    # Behind-the-head darkening + subtle level dip when cos(theta) < 0
    back_amount = np.clip(-np.cos(theta), 0.0, 1.0)
    level_dip = 1.0 - (0.18 * depth * back_amount)

    dark_board = Pedalboard([LowpassFilter(cutoff_frequency_hz=3200.0)])
    dark_audio = dark_board(audio.T, sr).T
    dark_mix = (0.55 * depth * back_amount)[:, None]
    shaped = audio * (1.0 - dark_mix) + dark_audio * dark_mix

    out = np.empty_like(audio, dtype=np.float32)
    out[:, 0] = (shaped[:, 0] * gain_l * level_dip).astype(np.float32)
    out[:, 1] = (shaped[:, 1] * gain_r * level_dip).astype(np.float32)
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


def _apply_time_pitch(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    stretch_cache_dir: Path | None,
    cache_identity: str,
) -> tuple[np.ndarray, int, float, bool]:
    tp = plan.time_pitch
    if isinstance(tp, StretchTimePitchPlan):
        tempo_ratio = tp.tempo_ratio
        pitch_st = float(tp.pitch_semitones or 0.0)
        if math.isclose(tempo_ratio, 1.0, abs_tol=1e-6) and math.isclose(
            pitch_st, 0.0, abs_tol=1e-6
        ):
            return audio, sr, 0.0, False

        cache_path: Path | None = None
        if stretch_cache_dir is not None:
            stretch_hash = hashlib.sha256(
                f"{cache_identity}|{tempo_ratio:.4f}|{pitch_st:.3f}|{ENGINE_VERSION}".encode()
            ).hexdigest()[:24]
            cache_path = stretch_cache_dir / f"{stretch_hash}.wav"
            if cache_path.is_file():
                cached_audio, cached_sr = load_audio_stereo_float32(cache_path)
                return cached_audio, cached_sr, 0.0, True

        stretched = pb.time_stretch(
            audio.T,
            float(sr),
            stretch_factor=tempo_ratio,
            pitch_shift_in_semitones=pitch_st,
            high_quality=True,
        ).T
        stretched = np.ascontiguousarray(stretched, dtype=np.float32)
        if cache_path is not None:
            write_wav_float32(cache_path, stretched, sr)
        return stretched, sr, 0.0, False

    tempo_ratio = tp.tempo_ratio
    if not math.isclose(tempo_ratio, 1.0, abs_tol=1e-6):
        audio = soxr.resample(audio, sr, sr / tempo_ratio, quality="VHQ")
        audio = np.ascontiguousarray(audio, dtype=np.float32)
    return audio, sr, 0.0, False


def _apply_filter_sweep(audio: np.ndarray, sr: int, plan: RemixPlan) -> np.ndarray:
    fs = plan.filter_sweep
    if not fs.enabled or audio.size == 0:
        return audio
    n = len(audio)
    intro_n = min(int(round(fs.intro_sec * sr)), n)
    outro_n = min(int(round(fs.outro_sec * sr)), n)
    if intro_n + outro_n > n and (intro_n + outro_n) > 0:
        scale = n / float(intro_n + outro_n)
        intro_n = int(intro_n * scale)
        outro_n = n - intro_n
    if intro_n <= 0 and outro_n <= 0:
        return audio

    cutoff = min(max(fs.start_hz, 80.0), (sr * 0.45))
    sos = signal.butter(4, cutoff / (sr / 2.0), btype="lowpass", output="sos")
    muffled = signal.sosfilt(sos, audio, axis=0).astype(np.float32)

    dry_mix = np.ones(n, dtype=np.float32)
    if intro_n > 0:
        t_in = np.linspace(0.0, 1.0, intro_n, dtype=np.float32)
        # Smoothstep + slight exponential curve for DJ clarity sweep
        dry_mix[:intro_n] = (t_in * t_in * (3.0 - 2.0 * t_in)) ** 1.25
    if outro_n > 0:
        t_out = np.linspace(1.0, 0.0, outro_n, dtype=np.float32)
        dry_mix[n - outro_n :] = (t_out * t_out * (3.0 - 2.0 * t_out)) ** 1.25

    env = dry_mix[:, None]
    out = env * audio + (1.0 - env) * muffled
    return np.ascontiguousarray(out, dtype=np.float32)


def _apply_sidechain_pump(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    bpm: float | None = None,
    beat_offset_sec: float = 0.0,
) -> np.ndarray:
    sc = plan.sidechain_pump
    if not sc.enabled or sc.depth <= 0.0 or audio.size == 0:
        return audio

    eff_bpm = (bpm if bpm and bpm > 0 else 120.0) * plan.time_pitch.tempo_ratio
    period_sec = 60.0 / max(eff_bpm, 30.0)
    period_n = max(16, int(round(period_sec * sr)))
    attack_n = max(1, min(period_n // 4, int(round((sc.attack_ms / 1000.0) * sr))))
    release_n = max(1, period_n - attack_n)

    beat_env = np.ones(period_n, dtype=np.float32)
    t_att = np.linspace(0.0, 1.0, attack_n, dtype=np.float32)
    beat_env[:attack_n] = 1.0 - sc.depth * (0.5 * (1.0 - np.cos(np.pi * t_att)))

    t_rel = np.linspace(0.0, 1.0, release_n, dtype=np.float32)
    # Smooth exponential recovery back toward 1.0 before the next beat
    beat_env[attack_n:] = 1.0 - sc.depth * np.exp(-4.2 * t_rel) * (1.0 - t_rel)

    reps = (len(audio) // period_n) + 1
    offset_n = int(round((beat_offset_sec % period_sec) * sr)) if beat_offset_sec > 0.0 else 0
    full_env = np.roll(np.tile(beat_env, reps + 1), offset_n)[: len(audio)]
    return np.ascontiguousarray(audio * full_env[:, None], dtype=np.float32)


def _apply_section_aware(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    segments: list[dict[str, Any]] | None,
    window: tuple[float, float] | None = None,
) -> np.ndarray:
    sa = plan.section_aware
    if not sa.enabled or not segments or audio.size == 0:
        return audio

    n = len(audio)
    tempo_ratio = plan.time_pitch.tempo_ratio
    win_offset = float(window[0]) if window is not None else 0.0

    width_target = np.zeros(n, dtype=np.float32)
    gain_db_target = np.zeros(n, dtype=np.float32)
    reverb_target = np.zeros(n, dtype=np.float32)

    for seg in segments:
        label = str(seg.get("label", "")).lower()
        s_out = (float(seg.get("start", 0.0)) - win_offset) / tempo_ratio
        e_out = (float(seg.get("end", 0.0)) - win_offset) / tempo_ratio
        i0 = max(0, int(round(s_out * sr)))
        i1 = min(n, int(round(e_out * sr)))
        if i1 <= i0:
            continue
        if label in {"chorus", "solo"}:
            width_target[i0:i1] = sa.chorus_width_boost
            reverb_target[i0:i1] = sa.chorus_reverb_boost
        elif label in {"verse", "bridge"}:
            gain_db_target[i0:i1] = sa.verse_trim_db

    # Smooth 1.5s cosine/Hann ramp across segment boundaries
    ramp_n = min(n, max(3, int(round(1.5 * sr))))
    if ramp_n % 2 == 0:
        ramp_n = max(3, ramp_n - 1)
    kernel = np.hanning(ramp_n).astype(np.float64)
    k_sum = float(np.sum(kernel))
    if k_sum > 0:
        kernel /= k_sum
        pad = ramp_n // 2
        width_env = signal.fftconvolve(
            np.pad(width_target, pad, mode="edge"), kernel, mode="valid"
        )[:n].astype(np.float32)
        gain_db_env = signal.fftconvolve(
            np.pad(gain_db_target, pad, mode="edge"), kernel, mode="valid"
        )[:n].astype(np.float32)
        reverb_env = signal.fftconvolve(
            np.pad(reverb_target, pad, mode="edge"), kernel, mode="valid"
        )[:n].astype(np.float32)
    else:
        width_env = width_target
        gain_db_env = gain_db_target
        reverb_env = reverb_target

    mid = 0.5 * (audio[:, 0] + audio[:, 1])
    side = 0.5 * (audio[:, 0] - audio[:, 1]) * (1.0 + width_env)
    gain_lin = (10.0 ** (gain_db_env / 20.0))[:, None]
    shaped = np.stack([mid + side, mid - side], axis=1) * gain_lin

    if sa.chorus_reverb_boost > 0.0 and float(np.max(reverb_env)) > 1e-4:
        chorus_board = Pedalboard(
            [
                HighpassFilter(cutoff_frequency_hz=280.0),
                Reverb(room_size=0.55, damping=0.45, wet_level=1.0, dry_level=0.0),
            ]
        )
        wet = chorus_board(shaped.T, sr).T
        shaped = shaped + (reverb_env[:, None] * wet)

    return np.ascontiguousarray(shaped, dtype=np.float32)


def _emit(on_progress: Callable[[str, int], None] | None, stage: str, pct: int) -> None:
    if on_progress is not None:
        on_progress(stage, pct)


def _process_bus_through_fx(
    audio: np.ndarray,
    sr: int,
    plan: RemixPlan,
    ir_dir: Path,
    stretch_cache_dir: Path | None,
    cache_identity: str,
    on_progress: Callable[[str, int], None] | None = None,
) -> tuple[np.ndarray, int, float, float, float, bool]:
    _emit(on_progress, "tempo_pitch", 25)
    t0 = time.perf_counter()
    audio, sr, _, cache_hit = _apply_time_pitch(
        audio, sr, plan, stretch_cache_dir=stretch_cache_dir, cache_identity=cache_identity
    )
    tp_sec = time.perf_counter() - t0

    _emit(on_progress, "tone_stereo", 45)
    t0 = time.perf_counter()
    audio = _apply_tone_lofi(audio, sr, plan)
    tone_sec = time.perf_counter() - t0

    _emit(on_progress, "modulation_delay", 60)
    t0 = time.perf_counter()
    audio = _apply_modulation(audio, sr, plan)
    audio = _apply_delay(audio, sr, plan)
    _emit(on_progress, "reverb_spatial", 72)
    audio = _apply_reverb(audio, sr, plan, ir_dir)
    rev_sec = time.perf_counter() - t0
    return audio, sr, tp_sec, tone_sec, rev_sec, cache_hit


def render_audio(
    source_path: Path,
    plan: RemixPlan,
    stems_dir: Path | None = None,
    window: tuple[float, float] | None = None,
    output_path: Path | None = None,
    impulse_responses_dir: Path | None = None,
    ambience_dir: Path | None = None,
    bpm: float | None = None,
    stretch_cache_dir: Path | None = None,
    on_progress: Callable[[str, int], None] | None = None,
    beat_offset_sec: float = 0.0,
    segments: list[dict[str, Any]] | None = None,
) -> RenderResult:
    """Pure DSP render core (zero FastAPI/DB dependencies)."""
    timings: dict[str, float] = {}
    ir_dir = impulse_responses_dir or DEFAULT_IR_DIR
    amb_dir = ambience_dir or DEFAULT_AMBIENCE_DIR

    if isinstance(plan.time_pitch, StretchTimePitchPlan):
        pitch_semitones = round(float(plan.time_pitch.pitch_semitones or 0.0), 3)
    else:
        pitch_semitones = round(plan.time_pitch.derived_pitch_semitones, 3)

    win_tag = f"{window[0]:.2f}:{window[1]:.2f}" if window is not None else "full"
    stems_tag = (
        f"{plan.stems.vocals:.3f},{plan.stems.drums:.3f},"
        f"{plan.stems.bass:.3f},{plan.stems.other:.3f}"
    )

    # 1. Source Selection / Stem Bypass (load separated buses when needed or for 4D/8D)
    _emit(on_progress, "loading", 10)
    t0 = time.perf_counter()
    spatial_mode = plan.spatial_8d.effective_mode
    needs_stem_gains = not plan.stems.is_unity()
    split_for_spatial = spatial_mode in {"4d", "8d"} and _has_all_stems(stems_dir)
    stretch_cache_hit = False

    if needs_stem_gains or split_for_spatial:
        if stems_dir is None:
            raise ValueError("stems_dir is required when any stem gain != 1.0")
        pan_bus, center_bus, sr = _load_stem_buses(stems_dir, plan)
        pan_bus = _slice_window(pan_bus, sr, window)
        center_bus = _slice_window(center_bus, sr, window)
        used_stems = True
        timings["load_mix"] = round(time.perf_counter() - t0, 4)

        if split_for_spatial:
            pan_bus, sr, tp1, tone1, rev1, hit1 = _process_bus_through_fx(
                pan_bus,
                sr,
                plan,
                ir_dir,
                stretch_cache_dir,
                f"{source_path.name}|pan|{stems_tag}|{win_tag}",
                on_progress=on_progress,
            )
            center_bus, sr, tp2, tone2, rev2, hit2 = _process_bus_through_fx(
                center_bus,
                sr,
                plan,
                ir_dir,
                stretch_cache_dir,
                f"{source_path.name}|center|{stems_tag}|{win_tag}",
            )
            stretch_cache_hit = hit1 and hit2
            timings["time_pitch"] = round(tp1 + tp2, 4)
            timings["tone_lofi"] = round(tone1 + tone2, 4)
            timings["reverb"] = round(rev1 + rev2, 4)

            t8d = time.perf_counter()
            panned = _apply_8d_panning(
                pan_bus, sr, plan, bpm=bpm, beat_offset_sec=beat_offset_sec
            )
            min_len = min(len(panned), len(center_bus))
            audio = np.ascontiguousarray(
                panned[:min_len] + center_bus[:min_len], dtype=np.float32
            )
            timings["spatial_8d"] = round(time.perf_counter() - t8d, 4)
        else:
            audio = np.ascontiguousarray(pan_bus + center_bus, dtype=np.float32)
            audio, sr, tp_sec, tone_sec, rev_sec, stretch_cache_hit = _process_bus_through_fx(
                audio,
                sr,
                plan,
                ir_dir,
                stretch_cache_dir,
                f"{source_path.name}|mix|{stems_tag}|{win_tag}",
                on_progress=on_progress,
            )
            timings["time_pitch"] = round(tp_sec, 4)
            timings["tone_lofi"] = round(tone_sec, 4)
            timings["reverb"] = round(rev_sec, 4)
    else:
        audio, sr = load_audio_stereo_float32(source_path)
        audio = _slice_window(audio, sr, window)
        used_stems = False
        timings["load_mix"] = round(time.perf_counter() - t0, 4)

        audio, sr, tp_sec, tone_sec, rev_sec, stretch_cache_hit = _process_bus_through_fx(
            audio,
            sr,
            plan,
            ir_dir,
            stretch_cache_dir,
            f"{source_path.name}|full|{stems_tag}|{win_tag}",
            on_progress=on_progress,
        )
        timings["time_pitch"] = round(tp_sec, 4)
        timings["tone_lofi"] = round(tone_sec, 4)
        timings["reverb"] = round(rev_sec, 4)

        if spatial_mode in {"4d", "8d"}:
            t8d = time.perf_counter()
            audio = _apply_8d_panning(
                audio, sr, plan, bpm=bpm, beat_offset_sec=beat_offset_sec
            )
            timings["spatial_8d"] = round(time.perf_counter() - t8d, 4)

    # Mid/Side Stereo Width + Mono Sub-Bass
    tst = time.perf_counter()
    audio = _apply_stereo_width(audio, sr, plan)
    if not plan.stereo.is_noop() or spatial_mode == "stereo_wide":
        timings["stereo"] = round(time.perf_counter() - tst, 4)

    # DJ Filter Sweep (skip on 30s preview slices) + Sidechain Pump
    if plan.filter_sweep.enabled and window is None:
        tfs = time.perf_counter()
        audio = _apply_filter_sweep(audio, sr, plan)
        timings["filter_sweep"] = round(time.perf_counter() - tfs, 4)
    if plan.sidechain_pump.enabled:
        tsc = time.perf_counter()
        audio = _apply_sidechain_pump(
            audio, sr, plan, bpm=bpm, beat_offset_sec=beat_offset_sec
        )
        timings["sidechain_pump"] = round(time.perf_counter() - tsc, 4)

    if plan.section_aware.enabled and segments:
        tsa = time.perf_counter()
        audio = _apply_section_aware(audio, sr, plan, segments, window=window)
        timings["section_aware"] = round(time.perf_counter() - tsa, 4)

    # 5. Ambience Layering (after tempo, reverb, and 8D)
    if plan.ambience:
        _emit(on_progress, "ambience", 82)
        tamb = time.perf_counter()
        audio = _apply_ambience(audio, sr, plan, amb_dir)
        timings["ambience"] = round(time.perf_counter() - tamb, 4)

    # 6. Loudness Normalization + 4x True-Peak Ceiling (no Limiter)
    _emit(on_progress, "mastering", 90)
    t0 = time.perf_counter()
    audio, final_lufs, final_true_peak = _master_audio(audio, sr, plan)
    timings["mastering"] = round(time.perf_counter() - t0, 4)

    if output_path is not None:
        _emit(on_progress, "saving", 96)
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
        stretch_cache_hit=stretch_cache_hit,
    )
