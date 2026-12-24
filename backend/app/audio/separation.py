from __future__ import annotations

import gc
import logging
import math
import time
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


def separate_track_stems(
    audio_path: Path,
    track_id: UUID,
    storage: LocalDiskStorage,
    model_name: str = DEFAULT_STEM_MODEL,
    initial_segment: int = DEFAULT_SEGMENT_SEC,
) -> SeparationResult:
    """Separate audio into 4 FLAC stems using Demucs (lazy-imported for GPU worker only)."""
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model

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
                    "progress": False,
                }
                if seg is not None:
                    kwargs["segment"] = seg

                with torch.no_grad():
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

    for idx, stem_name in enumerate(stem_sources):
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
