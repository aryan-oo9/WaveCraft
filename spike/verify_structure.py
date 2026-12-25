"""Isolated spike for all-in-one-infer on WaveCraft's cached Demucs stems.

Usage (run with .venv_struct):
    .venv_struct\\Scripts\\python.exe spike/verify_structure.py <stems_dir>
"""

from __future__ import annotations

import argparse
import json
import tempfile
import time
from pathlib import Path

import allin1_infer
import soundfile as sf
import torch


def analyze_stems_dir(stems_dir: Path, out_dir: Path, track_id: str | None = None) -> dict:
    stems_dir = stems_dir.resolve()
    tid = track_id or (
        stems_dir.parent.name if stems_dir.name == "htdemucs" else stems_dir.name
    )

    print("PROGRESS 12 Loading structure model…", flush=True)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cuda":
        torch.cuda.empty_cache()
        torch.cuda.reset_peak_memory_stats()

    t0 = time.perf_counter()
    with (
        tempfile.TemporaryDirectory() as tmp_wavs,
        tempfile.TemporaryDirectory() as tmp_demix,
        tempfile.TemporaryDirectory() as tmp_spec,
    ):
        print("PROGRESS 25 Preparing stems…", flush=True)
        wav_dir = Path(tmp_wavs)
        for name in ("bass", "drums", "other", "vocals"):
            data, sr = sf.read(stems_dir / f"{name}.flac", dtype="float32")
            sf.write(wav_dir / f"{name}.wav", data, sr, format="WAV", subtype="PCM_16")

        stems = allin1_infer.StemsInput(
            bass=wav_dir / "bass.wav",
            drums=wav_dir / "drums.wav",
            other=wav_dir / "other.wav",
            vocals=wav_dir / "vocals.wav",
            identifier=tid,
        )
        print("PROGRESS 40 Running All-In-One inference…", flush=True)
        res = allin1_infer.analyze(
            stems_input=stems,
            device=device,
            multiprocess=False,
            demix_dir=tmp_demix,
            spec_dir=tmp_spec,
            keep_byproducts=False,
        )
        print("PROGRESS 85 Finalizing structure…", flush=True)
    elapsed_sec = round(time.perf_counter() - t0, 3)

    peak_vram_gb = (
        round(torch.cuda.max_memory_allocated() / (1024**3), 3) if device == "cuda" else 0.0
    )

    segments = [
        {
            "start": round(float(seg.start), 3),
            "end": round(float(seg.end), 3),
            "label": str(seg.label),
        }
        for seg in res.segments
    ]
    payload = {
        "track_id": tid,
        "device": device,
        "elapsed_sec": elapsed_sec,
        "peak_vram_gb": peak_vram_gb,
        "bpm": round(float(res.bpm), 2),
        "beat_count": len(res.beats),
        "downbeat_count": len(res.downbeats),
        "beats": [round(float(b), 4) for b in res.beats],
        "downbeats": [round(float(d), 4) for d in res.downbeats],
        "segments": segments,
    }

    print("PROGRESS 92 Saving beats & sections…", flush=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"{tid}.json"
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print(f"\n=== Track: {tid} ===")
    print(
        f"Device: {device} | Time: {elapsed_sec:.2f}s | Peak VRAM: {peak_vram_gb:.3f} GB | "
        f"BPM: {payload['bpm']} | Beats: {payload['beat_count']} | Downbeats: {payload['downbeat_count']}"
    )
    print("Segments:")
    for seg in segments:
        print(f"  {seg['start']:6.2f}s -> {seg['end']:6.2f}s | {seg['label']}")
    print(f"Saved: {out_path}")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("stems_dir", type=Path, help="Directory with 4 cached .flac stems")
    parser.add_argument("--out-dir", type=Path, default=Path("spike/structure_out"))
    parser.add_argument("--track-id", type=str, default=None)
    args = parser.parse_args()
    analyze_stems_dir(args.stems_dir, args.out_dir, track_id=args.track_id)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
