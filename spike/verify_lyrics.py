"""Isolated spike for faster-whisper (large-v3-turbo) on cached Demucs vocals.

Usage (run with .venv_lyrics):
    .venv_lyrics\\Scripts\\python.exe spike/verify_lyrics.py --audio <vocals.flac>
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path


def _register_nvidia_dlls() -> list[str]:
    """Locate nvidia.cublas / nvidia.cudnn DLL dirs in .venv_lyrics and register them."""
    registered: list[str] = []
    for pkg_name in ("nvidia.cublas", "nvidia.cudnn"):
        spec = importlib.util.find_spec(pkg_name)
        if spec is None or not spec.submodule_search_locations:
            continue
        pkg_root = Path(next(iter(spec.submodule_search_locations)))
        for sub in ("bin", "lib"):
            cand = pkg_root / sub
            if cand.is_dir():
                cand_str = str(cand.resolve())
                if hasattr(os, "add_dll_directory"):
                    os.add_dll_directory(cand_str)
                os.environ["PATH"] = cand_str + os.pathsep + os.environ.get("PATH", "")
                registered.append(cand_str)
    return registered


def _query_vram_mb() -> int | None:
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3,
            check=True,
        )
        first = proc.stdout.strip().splitlines()[0].strip()
        return int(first)
    except Exception:
        return None


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Verify faster-whisper on cached vocals.flac")
    parser.add_argument("--audio", type=Path, required=True, help="Path to vocals.flac")
    parser.add_argument("--model", type=str, default="large-v3-turbo")
    parser.add_argument(
        "--language",
        type=str,
        default="auto",
    )
    parser.add_argument("--vocal-hint-sec", type=float, default=None)
    parser.add_argument("--out", type=Path, default=None)
    args = parser.parse_args()

    audio_path = args.audio.resolve()
    if not audio_path.is_file():
        raise FileNotFoundError(f"Audio file not found: {audio_path}")

    dll_dirs = _register_nvidia_dlls()
    import numpy as np  # noqa: E402
    from faster_whisper import WhisperModel  # noqa: E402
    from faster_whisper.audio import decode_audio  # noqa: E402

    track_id = (
        audio_path.parents[1].name
        if audio_path.parent.name == "htdemucs"
        else audio_path.stem
    )
    out_path = args.out or Path("spike/lyrics_out") / f"{track_id}.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)

    vram_before = _query_vram_mb()
    t0 = time.perf_counter()

    print("PROGRESS 12 Loading Whisper model…", flush=True)
    compute_type = "int8_float16" if args.model == "large-v3" else "float16"
    model = WhisperModel(args.model, device="cuda", compute_type=compute_type)
    lang_arg: str | None = None if args.language == "auto" else args.language
    pre_detected_prob: float | None = None

    if lang_arg is None:
        sr_16k = 16000
        audio_16k = decode_audio(str(audio_path), sampling_rate=sr_16k)
        win_len = 30 * sr_16k
        if len(audio_16k) > win_len:
            if args.vocal_hint_sec is not None and args.vocal_hint_sec >= 0:
                start_idx = min(int(round(args.vocal_hint_sec * sr_16k)), len(audio_16k) - win_len)
            else:
                # Pick loudest 30s vocal window (1s blocks) to skip instrumental intros
                sec_blocks = len(audio_16k) // sr_16k
                trimmed = audio_16k[: sec_blocks * sr_16k].reshape(sec_blocks, sr_16k)
                sec_energy = np.mean(trimmed * trimmed, axis=1)
                rolling = np.convolve(sec_energy, np.ones(30, dtype=np.float32), mode="valid")
                start_idx = int(np.argmax(rolling)) * sr_16k
            audio_slice = audio_16k[start_idx : start_idx + win_len]
        else:
            audio_slice = audio_16k
        det_lang, det_prob, _ = model.detect_language(audio_slice)
        if float(det_prob) >= 0.55:
            lang_arg = det_lang
            pre_detected_prob = float(det_prob)

    segments_iter, info = model.transcribe(
        str(audio_path),
        language=lang_arg,
        language_detection_segments=4,
        language_detection_threshold=0.75,
        beam_size=5,
        word_timestamps=True,
        condition_on_previous_text=False,
        vad_filter=True,
        vad_parameters={
            "min_silence_duration_ms": 600,
            "speech_pad_ms": 250,
            "threshold": 0.35,
        },
    )

    segments_out: list[dict] = []
    total_words = 0
    vram_peak = vram_before
    total_duration = float(getattr(info, "duration", 0.0) or 0.0)
    last_emit_pct = 23
    print("PROGRESS 25 Transcribing lyrics…", flush=True)
    for seg in segments_iter:
        if total_duration > 0:
            pct = 25 + int(60 * min(1.0, float(seg.end) / total_duration))
            if pct >= last_emit_pct + 2:
                last_emit_pct = pct
                print(f"PROGRESS {pct} Transcribing lyrics…", flush=True)
        words_out = [
            {
                "start": round(float(w.start), 3),
                "end": round(float(w.end), 3),
                "word": w.word,
                "probability": round(float(w.probability), 4),
            }
            for w in (seg.words or [])
        ]
        total_words += len(words_out)
        segments_out.append(
            {
                "start": round(float(seg.start), 3),
                "end": round(float(seg.end), 3),
                "text": seg.text.strip(),
                "words": words_out,
            }
        )
        cur_vram = _query_vram_mb()
        if cur_vram is not None and (vram_peak is None or cur_vram > vram_peak):
            vram_peak = cur_vram

    print("PROGRESS 88 Aligning lyric cues…", flush=True)
    wall_time = round(time.perf_counter() - t0, 3)
    vram_delta_mb = (
        (vram_peak - vram_before) if (vram_peak is not None and vram_before is not None) else None
    )

    final_lang_prob = (
        pre_detected_prob
        if pre_detected_prob is not None
        else float(info.language_probability)
    )
    payload = {
        "track_id": track_id,
        "model": args.model,
        "dll_dirs": dll_dirs,
        "language": info.language,
        "language_probability": round(final_lang_prob, 4),
        "duration": round(float(info.duration), 3),
        "wall_time_sec": wall_time,
        "vram_before_mb": vram_before,
        "vram_peak_mb": vram_peak,
        "vram_delta_mb": vram_delta_mb,
        "segment_count": len(segments_out),
        "word_count": total_words,
        "segments": segments_out,
    }
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    print(
        f"\n=== Lyrics Spike: {track_id} ===\n"
        f"Model: {args.model} | Language: {info.language} "
        f"(p={final_lang_prob:.3f}) | Duration: {info.duration:.2f}s\n"
        f"Wall Time: {wall_time:.2f}s | Segments: {len(segments_out)} | Words: {total_words} | "
        f"VRAM delta: {vram_delta_mb} MB (peak total: {vram_peak} MB)\n"
        f"Saved: {out_path}"
    )
    print("\nFirst 15 transcribed lines:")
    for seg in segments_out[:15]:
        print(f"  [{seg['start']:6.2f}s -> {seg['end']:6.2f}s] {seg['text']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
