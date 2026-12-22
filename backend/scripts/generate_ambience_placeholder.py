"""Generate seamless CC0-equivalent procedural ambience loops normalized to -23 LUFS.

Usage:
    python backend/scripts/generate_ambience_placeholder.py --out-dir assets/ambience
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import pyloudnorm as pyln
import soundfile as sf
from scipy import signal


def _pink_noise(rng: np.random.Generator, n: int, sr: int) -> np.ndarray:
    """Generate stereo pink-ish noise via cascaded 1/f shelving filter."""
    white = rng.standard_normal((n, 2), dtype=np.float64)
    # 3-pole approximation of -3 dB/octave pink spectrum
    b = np.array([0.049922035, -0.095993537, 0.050612699, -0.004408786])
    a = np.array([1.0, -2.494956002, 2.017265875, -0.522189400])
    pink = signal.lfilter(b, a, white, axis=0)
    # Gentle sub-rumble cleanup below 45 Hz
    hp_b, hp_a = signal.butter(2, 45.0 / (sr / 2.0), btype="highpass")
    return signal.lfilter(hp_b, hp_a, pink, axis=0)


def _equal_power_loop(audio: np.ndarray, sr: int, xfade_sec: float = 2.0) -> np.ndarray:
    """Fold tail into head with equal-power crossfade so the loop wraps seamlessly."""
    xfade = min(int(round(xfade_sec * sr)), len(audio) // 4)
    if xfade <= 0:
        return audio
    body = audio[:-xfade].copy()
    tail = audio[-xfade:]
    t = np.linspace(0.0, np.pi / 2.0, xfade, dtype=np.float64)[:, None]
    fade_in = np.sin(t)
    fade_out = np.cos(t)
    body[:xfade] = body[:xfade] * fade_in + tail * fade_out
    return body


def _normalize_lufs(audio: np.ndarray, sr: int, target_lufs: float = -23.0) -> np.ndarray:
    meter = pyln.Meter(sr)
    lufs = float(meter.integrated_loudness(audio))
    normed = pyln.normalize.loudness(audio, lufs, target_lufs)
    return np.clip(normed, -0.95, 0.95).astype(np.float32)


def generate_light_rain(duration_sec: float = 16.0, sr: int = 44100, seed: int = 42) -> np.ndarray:
    rng = np.random.default_rng(seed)
    total_sec = duration_sec + 2.0
    n = int(round(total_sec * sr))
    # Warm rain bed
    pink = _pink_noise(rng, n, sr)
    lp_b, lp_a = signal.butter(2, [180.0 / (sr / 2.0), 4600.0 / (sr / 2.0)], btype="bandpass")
    bed = signal.lfilter(lp_b, lp_a, pink, axis=0)

    # Soft raindrop patter micro-bursts
    drops = np.zeros((n, 2), dtype=np.float64)
    num_drops = int(total_sec * 45)
    indices = rng.integers(0, n - 400, size=num_drops)
    env = np.exp(-np.linspace(0.0, 6.0, 260))
    for idx in indices:
        ch = int(rng.integers(0, 2))
        amp = float(rng.uniform(0.04, 0.16))
        drops[idx : idx + 260, ch] += amp * env * rng.standard_normal(260)
    db, da = signal.butter(2, [1100.0 / (sr / 2.0), 3800.0 / (sr / 2.0)], btype="bandpass")
    drops_f = signal.lfilter(db, da, drops, axis=0)

    mixed = _equal_power_loop(bed + 0.55 * drops_f, sr)
    return _normalize_lufs(mixed, sr)


def generate_vinyl_crackle(
    duration_sec: float = 16.0, sr: int = 44100, seed: int = 99
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    total_sec = duration_sec + 2.0
    n = int(round(total_sec * sr))

    # Warm turntable motor / surface bed
    pink = _pink_noise(rng, n, sr)
    bp_b, bp_a = signal.butter(2, [90.0 / (sr / 2.0), 2200.0 / (sr / 2.0)], btype="bandpass")
    bed = 0.35 * signal.lfilter(bp_b, bp_a, pink, axis=0)

    # Soft analog dust ticks & gentle pops
    crackle = np.zeros((n, 2), dtype=np.float64)
    num_ticks = int(total_sec * 16)
    indices = rng.integers(0, n - 120, size=num_ticks)
    tick_env = np.exp(-np.linspace(0.0, 7.0, 90))
    for idx in indices:
        ch = int(rng.integers(0, 2))
        amp = float(rng.uniform(0.08, 0.32))
        crackle[idx : idx + 90, ch] += amp * tick_env * rng.choice([-1.0, 1.0])
    cb, ca = signal.butter(2, [700.0 / (sr / 2.0), 3600.0 / (sr / 2.0)], btype="bandpass")
    crackle_f = signal.lfilter(cb, ca, crackle, axis=0)

    mixed = _equal_power_loop(bed + crackle_f, sr)
    return _normalize_lufs(mixed, sr)


def generate_night_ambience(
    duration_sec: float = 16.0, sr: int = 44100, seed: int = 123
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    total_sec = duration_sec + 2.0
    n = int(round(total_sec * sr))
    t = np.linspace(0.0, total_sec, n, endpoint=False, dtype=np.float64)

    # Gentle night breeze
    pink = _pink_noise(rng, n, sr)
    lp_b, lp_a = signal.butter(2, 580.0 / (sr / 2.0), btype="lowpass")
    breeze_lfo = 0.65 + 0.35 * np.sin(2.0 * np.pi * 0.14 * t)[:, None]
    breeze = signal.lfilter(lp_b, lp_a, pink, axis=0) * breeze_lfo

    # Distant soft stereo crickets
    crickets = np.zeros((n, 2), dtype=np.float64)
    chirp_starts = np.arange(0.6, total_sec - 0.8, 1.75)
    for start in chirp_starts:
        for pulse in range(3):
            p_start = int((start + pulse * 0.065) * sr)
            p_len = int(0.038 * sr)
            if p_start + p_len >= n:
                continue
            pt = np.linspace(0.0, 0.038, p_len, endpoint=False)
            win = np.hanning(p_len)
            tone = 0.028 * win * np.sin(2.0 * np.pi * 4180.0 * pt)
            crickets[p_start : p_start + p_len, 0] += tone * 0.75
            crickets[p_start : p_start + p_len, 1] += tone * 0.45

    mixed = _equal_power_loop(breeze + crickets, sr)
    return _normalize_lufs(mixed, sr)


def generate_cafe_hum(duration_sec: float = 16.0, sr: int = 44100, seed: int = 77) -> np.ndarray:
    rng = np.random.default_rng(seed)
    total_sec = duration_sec + 2.0
    n = int(round(total_sec * sr))
    t = np.linspace(0.0, total_sec, n, endpoint=False, dtype=np.float64)

    # Warm distant room murmur
    pink = _pink_noise(rng, n, sr)
    bp_b, bp_a = signal.butter(2, [160.0 / (sr / 2.0), 1150.0 / (sr / 2.0)], btype="bandpass")
    murmur_lfo = (
        0.75
        + 0.15 * np.sin(2.0 * np.pi * 0.31 * t)
        + 0.10 * np.sin(2.0 * np.pi * 0.53 * t + 1.1)
    )[:, None]
    murmur = signal.lfilter(bp_b, bp_a, pink, axis=0) * murmur_lfo

    # Occasional distant soft cup clink
    clinks = np.zeros((n, 2), dtype=np.float64)
    for clink_t in (2.4, 7.1, 12.3):
        idx = int(clink_t * sr)
        clen = int(0.18 * sr)
        if idx + clen < n:
            ct = np.linspace(0.0, 0.18, clen, endpoint=False)
            env = np.exp(-ct * 24.0) * (1.0 - np.exp(-ct * 400.0))
            sig = (
                0.018
                * env
                * (
                    np.sin(2.0 * np.pi * 2450.0 * ct)
                    + 0.5 * np.sin(2.0 * np.pi * 3920.0 * ct)
                )
            )
            clinks[idx : idx + clen, 0] += sig * 0.5
            clinks[idx : idx + clen, 1] += sig * 0.8

    mixed = _equal_power_loop(murmur + clinks, sr)
    return _normalize_lufs(mixed, sr)


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate seamless -23 LUFS ambience loops")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("assets/ambience"),
        help="Destination folder for seamless FLAC loops",
    )
    parser.add_argument("--duration", type=float, default=16.0, help="Loop duration in seconds")
    args = parser.parse_args()

    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    sr = 44100

    loops = {
        "light_rain.flac": generate_light_rain(args.duration, sr=sr),
        "vinyl_crackle.flac": generate_vinyl_crackle(args.duration, sr=sr),
        "night_ambience.flac": generate_night_ambience(args.duration, sr=sr),
        "cafe_hum.flac": generate_cafe_hum(args.duration, sr=sr),
    }
    for filename, audio in loops.items():
        path = out_dir / filename
        with path.open("wb") as f:
            sf.write(f, audio, sr, format="FLAC", subtype="PCM_24")
        print(f"Wrote {path} ({args.duration:.1f}s @ -23 LUFS)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
