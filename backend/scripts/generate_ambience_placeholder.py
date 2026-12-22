"""Generate synthetic CC0-safe ambience test loops normalized to -23 LUFS.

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


def generate_pink_rain(duration_sec: float = 12.0, sr: int = 44100, seed: int = 42) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(round(duration_sec * sr))
    white = rng.standard_normal((n, 2), dtype=np.float64)
    b, a = signal.butter(2, [350.0 / (sr / 2.0), 4200.0 / (sr / 2.0)], btype="bandpass")
    filtered = signal.lfilter(b, a, white, axis=0)
    meter = pyln.Meter(sr)
    lufs = float(meter.integrated_loudness(filtered))
    normed = pyln.normalize.loudness(filtered, lufs, -23.0)
    return np.clip(normed, -0.95, 0.95).astype(np.float32)


def generate_vinyl_crackle(
    duration_sec: float = 12.0, sr: int = 44100, seed: int = 99
) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(round(duration_sec * sr))
    hiss = 0.02 * rng.standard_normal((n, 2), dtype=np.float64)
    pops = np.zeros((n, 2), dtype=np.float64)
    pop_indices = rng.choice(n, size=max(10, int(duration_sec * 8)), replace=False)
    pops[pop_indices, 0] = rng.uniform(0.15, 0.45, size=len(pop_indices))
    pops[pop_indices, 1] = rng.uniform(0.15, 0.45, size=len(pop_indices))
    raw = hiss + pops
    meter = pyln.Meter(sr)
    lufs = float(meter.integrated_loudness(raw))
    normed = pyln.normalize.loudness(raw, lufs, -23.0)
    return np.clip(normed, -0.95, 0.95).astype(np.float32)


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate synthetic -23 LUFS ambience loops")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("spike/output/ambience_test"),
        help="Destination folder for synthetic FLAC loops",
    )
    parser.add_argument("--duration", type=float, default=12.0, help="Loop duration in seconds")
    args = parser.parse_args()

    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    sr = 44100

    loops = {
        "light_rain.flac": generate_pink_rain(args.duration, sr=sr),
        "vinyl_crackle.flac": generate_vinyl_crackle(args.duration, sr=sr),
    }
    for filename, audio in loops.items():
        path = out_dir / filename
        with path.open("wb") as f:
            sf.write(f, audio, sr, format="FLAC", subtype="PCM_24")
        print(f"Wrote {path} ({args.duration:.1f}s @ -23 LUFS)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
