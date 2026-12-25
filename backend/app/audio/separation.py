from __future__ import annotations

import contextlib
import gc
import io
import logging
import math
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from uuid import UUID

import numpy as np
import soundfile as sf
import soxr

from app.audio.analysis import load_audio_stereo_float32
from app.core.storage import LocalDiskStorage

logger = logging.getLogger("wavecraft.audio.separation")

DEFAULT_STEM_MODEL = "htdemucs"
DEFAULT_SEGMENT_SEC = 7


@dataclass(frozen=True)
class StemOutput:
    stem_name: str
    file_key: str
    rms_db: float


@dataclass(frozen=True)
class SeparationResult:
    model_name: str
    stems: list[StemOutput]
    vocal_ratio: float
    elapsed_sec: float
    peak_vram_gb: float
    device_used: str


def _compute_rms_db(audio: np.ndarray) -> float:
    rms = float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))
    return round(20.0 * math.log10(max(rms, 1e-12)), 2)


class _DemucsTqdmCapture(io.TextIOBase):
    """Captures Demucs tqdm stderr output and maps 0..100% into 20..82%."""

    _PCT_RE = re.compile(r"(\d{1,3})%\|")

    def __init__(self, on_progress: Callable[[str, int], None] | None) -> None:
        super().__init__()
        self._on_progress = on_progress
        self._last_pct = 20
        self._last_emit = 0.0

    def write(self, s: str) -> int:
        if self._on_progress is not None and s:
            matches = self._PCT_RE.findall(s)
            if matches:
                raw_pct = min(100, max(0, int(matches[-1])))
                mapped = 20 + int(0.62 * raw_pct)
                now = time.monotonic()
                if mapped >= self._last_pct + 2 or (
                    mapped > self._last_pct and now - self._last_emit >= 0.5
                ):
                    self._last_pct = mapped
                    self._last_emit = now
                    self._on_progress("Separating stems…", mapped)
        return len(s)


def separate_track_stems(
    audio_path: Path,
    track_id: UUID,
    storage: LocalDiskStorage,
    model_name: str = DEFAULT_STEM_MODEL,
    initial_segment: int = DEFAULT_SEGMENT_SEC,
    on_progress: Callable[[str, int], None] | None = None,
) -> SeparationResult:
    """Separate audio into 4 FLAC stems using Demucs (lazy-imported for GPU worker only)."""
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

    if on_progress is not None:
        on_progress("Loading HTDemucs…", 10)
    audio, sr = load_audio_stereo_float32(audio_path)
    model = get_model(model_name)
    model.eval()

    model_sr = int(model.samplerate)
    mix = soxr.resample(audio, sr, model_sr, quality="VHQ") if sr != model_sr else audio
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
    inp = None
    out = None

    try:
        for device, seg in attempts:
            try:
                if device == "cuda":
                    torch.cuda.empty_cache()
                    torch.cuda.reset_peak_memory_stats()

                model.to(device)
                inp = wav_tensor.to(device)
                kwargs: dict = {
                    "device": device,
                    "split": True,
                    "overlap": 0.25,
                    "progress": on_progress is not None,
                }
                if seg is not None:
                    kwargs["segment"] = seg

                if on_progress is not None:
                    on_progress("Separating stems…", 20)
                capture = _DemucsTqdmCapture(on_progress)
                with (
                    torch.no_grad(),
                    contextlib.redirect_stderr(capture)
                    if on_progress is not None
                    else contextlib.nullcontext(),
                ):
                    out = apply_model(model, inp, **kwargs)

                sources = out.squeeze(0).detach().cpu().numpy()
                used_device = f"{device}(seg={seg})" if seg is not None else device
                if device == "cuda":
                    peak_vram_gb = round(torch.cuda.max_memory_allocated() / (1024**3), 3)
                break
            except RuntimeError as exc:
                msg = str(exc).lower()
                if device == "cuda" and ("out of memory" in msg or "cuda" in msg):
                    logger.warning("CUDA OOM at segment=%s; retrying smaller segment/CPU", seg)
                    torch.cuda.empty_cache()
                    continue
                raise
    finally:
        stem_sources = list(model.sources)
        model.to("cpu")
        del model, inp, out, wav_tensor
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()

    elapsed_sec = round(time.perf_counter() - t_start, 3)
    if sources is None:
        raise RuntimeError("Demucs separation failed on all device attempts")

    stem_outputs: list[StemOutput] = []
    stem_energies: dict[str, float] = {}

    save_pcts = [85, 89, 93, 97]
    for idx, stem_name in enumerate(stem_sources):
        if on_progress is not None:
            on_progress(f"Saving {stem_name}…", save_pcts[idx] if idx < len(save_pcts) else 97)
        stem_audio = np.ascontiguousarray(sources[idx].T, dtype=np.float32)
        clipped = np.clip(stem_audio, -1.0, 1.0)
        energy = float(np.sum(np.square(stem_audio, dtype=np.float64)))
        stem_energies[stem_name] = energy

        key = storage.stem_key(track_id, model_name, stem_name)
        target = storage.resolve_key(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("wb") as f:
            sf.write(f, clipped, model_sr, format="FLAC", subtype="PCM_24")

        stem_outputs.append(
            StemOutput(
                stem_name=stem_name,
                file_key=key,
                rms_db=_compute_rms_db(stem_audio),
            )
        )

    total_energy = sum(stem_energies.values())
    vocal_energy = stem_energies.get("vocals", 0.0)
    vocal_ratio = round(vocal_energy / total_energy, 4) if total_energy > 1e-12 else 0.0

    return SeparationResult(
        model_name=model_name,
        stems=stem_outputs,
        vocal_ratio=vocal_ratio,
        elapsed_sec=elapsed_sec,
        peak_vram_gb=peak_vram_gb,
        device_used=used_device,
    )
