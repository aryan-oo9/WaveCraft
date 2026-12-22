"""WaveCraft v0.0 — Hardware & Audio Stack Verification Spike.

Verifies:
1. UTF-8 filename handling on Windows (including Devanagari / Gurmukhi).
2. CUDA PyTorch + Demucs `htdemucs` (--segment 7) stem separation to FLAC,
   with OOM retry (smaller segment) and clean CPU fallback.
3. DSP pass:
   - `soxr` VHQ varispeed at tempo_ratio=0.88 (derived pitch shift logged)
   - `pedalboard.Reverb` with explicit dry_level, 215 Hz high-passed send,
     and padded reverb tail
   - `pyloudnorm` loudness normalization toward -14.0 LUFS
   - 4x oversampled true-peak ceiling at -1.5 dBTP (no Limiter)
   - FLAC output + summary table + `docs/benchmarks.md` update.
"""

from __future__ import annotations

import argparse
import math
import os
import subprocess
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path

os.environ.setdefault("PYTHONUTF8", "1")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import numpy as np
import pyloudnorm as pyln
import soundfile as sf
import soxr
import torch
from pedalboard import HighpassFilter, Pedalboard, Reverb

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT_DIR = REPO_ROOT / "spike" / "input"
DEFAULT_OUTPUT_DIR = REPO_ROOT / "spike" / "output"
BENCHMARKS_PATH = REPO_ROOT / "docs" / "benchmarks.md"

AUDIO_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".ogg", ".aac", ".opus"}
TEMPO_RATIO = 0.88
TARGET_LUFS = -14.0
TRUE_PEAK_LIMIT_DBTP = -1.5
REVERB_HIGHPASS_HZ = 215.0
REVERB_DRY_LEVEL = 0.85
REVERB_WET_LEVEL = 0.22
REVERB_TAIL_SEC = 2.5


@dataclass
class TrackResult:
    track_name: str
    duration_sec: float
    demucs_time_sec: float | None
    peak_vram_gb: float | None
    demucs_device: str
    varispeed_time_sec: float
    reverb_time_sec: float
    master_time_sec: float
    dsp_total_time_sec: float
    final_lufs: float
    final_true_peak_dbtp: float
    output_path: Path


def load_audio_stereo_float32(path: Path) -> tuple[np.ndarray, int]:
    """Load audio into shape (samples, 2) float32; fall back to ffmpeg 44.1 kHz stereo WAV."""
    try:
        with path.open("rb") as f:
            data, sr = sf.read(f, dtype="float32", always_2d=True)
        if data.size == 0:
            raise ValueError("Empty audio buffer from soundfile")
    except Exception:
        print(f"  [load] soundfile could not read {path.suffix or 'file'} natively; decoding with ffmpeg (44.1 kHz stereo WAV)...")
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_wav = Path(tmp.name)
        try:
            cmd = [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-i",
                str(path),
                "-vn",
                "-acodec",
                "pcm_f32le",
                "-ar",
                "44100",
                "-ac",
                "2",
                str(tmp_wav),
            ]
            subprocess.run(cmd, check=True, encoding="utf-8", errors="replace")
            with tmp_wav.open("rb") as f:
                data, sr = sf.read(f, dtype="float32", always_2d=True)
        finally:
            tmp_wav.unlink(missing_ok=True)

    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]

    return np.ascontiguousarray(data, dtype=np.float32), int(sr)


def write_flac(path: Path, audio: np.ndarray, sr: int) -> None:
    """Write float32 stereo audio to 24-bit FLAC using binary file handle for UTF-8 safety."""
    path.parent.mkdir(parents=True, exist_ok=True)
    clipped = np.clip(audio, -1.0, 1.0)
    with path.open("wb") as f:
        sf.write(f, clipped, sr, format="FLAC", subtype="PCM_24")


def measure_true_peak_dbtp(audio: np.ndarray, sr: int) -> float:
    """Measure 4x oversampled true peak in dBTP."""
    oversampled = soxr.resample(audio, sr, sr * 4, quality="VHQ")
    peak_linear = float(np.max(np.abs(oversampled)))
    return 20.0 * math.log10(max(peak_linear, 1e-12))


def run_demucs_separation(
    audio: np.ndarray,
    sr: int,
    stem_dir: Path,
    initial_segment: int = 7,
) -> tuple[float, float, str]:
    """Run Demucs htdemucs on CUDA with OOM retry and CPU fallback, saving 4 FLAC stems."""
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    model = get_model("htdemucs")
    model.eval()

    model_sr = model.samplerate
    if sr != model_sr:
        mix = soxr.resample(audio, sr, model_sr, quality="VHQ")
    else:
        mix = audio

    # Demucs expects (batch, channels, samples)
    wav_tensor = torch.from_numpy(mix.T).unsqueeze(0).to(torch.float32)

    attempts: list[tuple[str, int | None]] = []
    if torch.cuda.is_available():
        for seg in sorted({initial_segment, 5, 3}, reverse=True):
            if seg <= initial_segment:
                attempts.append(("cuda", seg))
    attempts.append(("cpu", None))

    sources = None
    used_device = "cpu"
    peak_vram_gb = 0.0
    t_start = time.perf_counter()

    for device, seg in attempts:
        try:
            if device == "cuda":
                torch.cuda.empty_cache()
                torch.cuda.reset_peak_memory_stats()

            model.to(device)
            inp = wav_tensor.to(device)
            kwargs: dict = {"device": device, "split": True, "overlap": 0.25, "progress": False}
            if seg is not None:
                kwargs["segment"] = seg

            with torch.no_grad():
                out = apply_model(model, inp, **kwargs)

            sources = out.squeeze(0).cpu().numpy()
            used_device = f"{device}(seg={seg})" if seg is not None else device
            if device == "cuda":
                peak_vram_gb = torch.cuda.max_memory_allocated() / (1024**3)
            break
        except RuntimeError as exc:
            msg = str(exc).lower()
            if device == "cuda" and ("out of memory" in msg or "cuda" in msg):
                print(
                    f"[warn] CUDA OOM at segment={seg}; retrying...",
                    file=sys.stderr,
                )
                torch.cuda.empty_cache()
                continue
            raise

    elapsed = time.perf_counter() - t_start
    if sources is None:
        raise RuntimeError("Demucs failed on all device attempts.")

    stem_dir.mkdir(parents=True, exist_ok=True)
    for idx, stem_name in enumerate(model.sources):
        stem_audio = np.ascontiguousarray(sources[idx].T, dtype=np.float32)
        write_flac(stem_dir / f"{stem_name}.flac", stem_audio, model_sr)

    return elapsed, peak_vram_gb, used_device


def run_dsp_pipeline(audio: np.ndarray, sr: int) -> tuple[np.ndarray, dict[str, float]]:
    """Run varispeed, high-passed reverb with tail padding, LUFS norm, and 4x true-peak ceiling."""
    timings: dict[str, float] = {}

    # 1. soxr VHQ varispeed
    t0 = time.perf_counter()
    pitch_semitones = 12.0 * math.log2(TEMPO_RATIO)
    print(
        f"  [dsp] soxr VHQ varispeed: tempo_ratio={TEMPO_RATIO:.2f}, "
        f"derived pitch_shift={pitch_semitones:+.3f} semitones"
    )
    stretched = soxr.resample(audio, sr, sr / TEMPO_RATIO, quality="VHQ")
    stretched = np.ascontiguousarray(stretched, dtype=np.float32)
    timings["varispeed"] = time.perf_counter() - t0

    # 2. pedalboard.Reverb with explicit dry_level, 215 Hz highpass send, and padded tail
    t0 = time.perf_counter()
    tail_samples = int(round(REVERB_TAIL_SEC * sr))
    dry_padded = np.pad(stretched, ((0, tail_samples), (0, 0)), mode="constant")

    wet_board = Pedalboard(
        [
            HighpassFilter(cutoff_frequency_hz=REVERB_HIGHPASS_HZ),
            Reverb(
                room_size=0.35,
                damping=0.55,
                wet_level=1.0,
                dry_level=0.0,
                width=1.0,
            ),
        ]
    )
    # pedalboard expects (channels, samples)
    wet_padded = wet_board(dry_padded.T, sr).T
    reverbed = (REVERB_DRY_LEVEL * dry_padded) + (REVERB_WET_LEVEL * wet_padded)
    reverbed = np.ascontiguousarray(reverbed, dtype=np.float32)
    timings["reverb"] = time.perf_counter() - t0

    # 3. Loudness normalization (-14.0 LUFS) + 4x oversampled true-peak ceiling (-1.5 dBTP)
    t0 = time.perf_counter()
    meter = pyln.Meter(sr)
    measured_lufs = meter.integrated_loudness(reverbed)
    if np.isfinite(measured_lufs):
        normalized = pyln.normalize.loudness(reverbed, measured_lufs, TARGET_LUFS)
    else:
        normalized = reverbed

    peak_dbtp = measure_true_peak_dbtp(normalized, sr)
    if peak_dbtp > TRUE_PEAK_LIMIT_DBTP:
        attenuation_db = TRUE_PEAK_LIMIT_DBTP - peak_dbtp
        normalized = normalized * (10.0 ** (attenuation_db / 20.0))

    final_lufs = float(meter.integrated_loudness(normalized))
    final_true_peak = measure_true_peak_dbtp(normalized, sr)
    timings["master"] = time.perf_counter() - t0
    timings["final_lufs"] = final_lufs
    timings["final_true_peak_dbtp"] = final_true_peak

    return np.ascontiguousarray(normalized, dtype=np.float32), timings


def update_benchmarks_md(results: list[TrackResult]) -> None:
    """Append or update measured rows in docs/benchmarks.md."""
    if not BENCHMARKS_PATH.exists():
        return

    lines = BENCHMARKS_PATH.read_text(encoding="utf-8").splitlines()
    placeholder_marker = "*(run `python spike/verify_audio_stack.py` to populate)*"
    filtered = [line for line in lines if placeholder_marker not in line]

    existing_by_name: dict[str, int] = {}
    for idx, line in enumerate(filtered):
        if line.startswith("| ") and not line.startswith("| Track "):
            parts = [p.strip() for p in line.split("|")]
            if len(parts) >= 3:
                existing_by_name[parts[1]] = idx

    for res in results:
        demucs_str = f"{res.demucs_time_sec:.2f}" if res.demucs_time_sec is not None else "skipped"
        vram_str = f"{res.peak_vram_gb:.2f}" if res.peak_vram_gb is not None else "n/a"
        row = (
            f"| {res.track_name} | {res.duration_sec:.2f} | {demucs_str} | {vram_str} | "
            f"{res.dsp_total_time_sec:.2f} | {res.final_lufs:.2f} | {res.final_true_peak_dbtp:.2f} | |"
        )
        if res.track_name in existing_by_name:
            filtered[existing_by_name[res.track_name]] = row
        else:
            filtered.append(row)

    BENCHMARKS_PATH.write_text("\n".join(filtered) + "\n", encoding="utf-8")


def print_summary_table(results: list[TrackResult]) -> None:
    """Print a clean ASCII summary table to stdout."""
    print("\n=== WaveCraft v0.0 Audio Stack Summary ===")
    header = (
        f"{'Track':<32} {'Dur(s)':>7} {'Demucs(s)':>10} {'VRAM(GB)':>9} "
        f"{'DSP(s)':>7} {'LUFS':>7} {'Peak(dBTP)':>11}"
    )
    print(header)
    print("-" * len(header))
    for r in results:
        demucs_s = f"{r.demucs_time_sec:.2f}" if r.demucs_time_sec is not None else "skipped"
        vram_s = f"{r.peak_vram_gb:.2f}" if r.peak_vram_gb is not None else "n/a"
        name = (r.track_name[:29] + "...") if len(r.track_name) > 32 else r.track_name
        print(
            f"{name:<32} {r.duration_sec:>7.2f} {demucs_s:>10} {vram_s:>9} "
            f"{r.dsp_total_time_sec:>7.2f} {r.final_lufs:>7.2f} {r.final_true_peak_dbtp:>11.2f}"
        )


def collect_input_files(paths: list[str]) -> list[Path]:
    if paths:
        resolved = [Path(p).resolve() for p in paths]
        for p in resolved:
            if not p.exists():
                raise FileNotFoundError(f"Input file not found: {p}")
        return resolved

    if not DEFAULT_INPUT_DIR.exists():
        return []

    return sorted(
        p
        for p in DEFAULT_INPUT_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in AUDIO_EXTENSIONS
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="WaveCraft v0.0 Audio & Hardware Spike")
    parser.add_argument("inputs", nargs="*", help="Audio file(s); defaults to spike/input/*")
    parser.add_argument("--no-stems", action="store_true", help="Skip Demucs stem separation")
    parser.add_argument("--segment", type=int, default=7, help="Demucs segment size (default: 7)")
    args = parser.parse_args()

    print(f"PyTorch: {torch.__version__} | CUDA available: {torch.cuda.is_available()}")
    if torch.cuda.is_available():
        props = torch.cuda.get_device_properties(0)
        print(f"GPU: {props.name} | Total VRAM: {props.total_memory / (1024**3):.2f} GB")

    files = collect_input_files(args.inputs)
    if not files:
        print(f"No audio files found in {DEFAULT_INPUT_DIR} and no file arguments passed.")
        return 1

    results: list[TrackResult] = []
    for audio_path in files:
        stem_name = audio_path.stem
        print(f"\nProcessing: {audio_path.name}")
        audio, sr = load_audio_stereo_float32(audio_path)
        duration_sec = audio.shape[0] / sr

        demucs_time: float | None = None
        peak_vram: float | None = None
        demucs_device = "skipped"
        if not args.no_stems:
            stem_dir = DEFAULT_OUTPUT_DIR / stem_name
            demucs_time, peak_vram, demucs_device = run_demucs_separation(
                audio, sr, stem_dir, initial_segment=args.segment
            )
            print(
                f"  [demucs] device={demucs_device} | time={demucs_time:.2f}s | "
                f"peak_vram={peak_vram:.2f} GB -> {stem_dir}"
            )

        processed, timings = run_dsp_pipeline(audio, sr)
        out_flac = DEFAULT_OUTPUT_DIR / f"{stem_name}_slowed.flac"
        write_flac(out_flac, processed, sr)

        dsp_total = timings["varispeed"] + timings["reverb"] + timings["master"]
        print(
            f"  [dsp] varispeed={timings['varispeed']:.2f}s | reverb={timings['reverb']:.2f}s | "
            f"master={timings['master']:.2f}s | LUFS={timings['final_lufs']:.2f} | "
            f"true_peak={timings['final_true_peak_dbtp']:.2f} dBTP -> {out_flac}"
        )

        results.append(
            TrackResult(
                track_name=audio_path.name,
                duration_sec=duration_sec,
                demucs_time_sec=demucs_time,
                peak_vram_gb=peak_vram,
                demucs_device=demucs_device,
                varispeed_time_sec=timings["varispeed"],
                reverb_time_sec=timings["reverb"],
                master_time_sec=timings["master"],
                dsp_total_time_sec=dsp_total,
                final_lufs=timings["final_lufs"],
                final_true_peak_dbtp=timings["final_true_peak_dbtp"],
                output_path=out_flac,
            )
        )

    print_summary_table(results)
    update_benchmarks_md(results)
    print(f"\nUpdated benchmarks: {BENCHMARKS_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
