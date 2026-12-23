from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from app.audio.render import DEFAULT_IR_DIR, ENGINE_VERSION, _find_impulse_response
from app.schemas.remix import RemixPlan

DEFAULT_STEM_MODEL = "htdemucs"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _find_ambience_file(name: str, ambience_dir: Path) -> Path | None:
    if not ambience_dir.exists():
        return None
    for ext in (".flac", ".wav"):
        candidate = ambience_dir / f"{name}{ext}"
        if candidate.is_file():
            return candidate
    return None


def compute_render_hash(
    track_content_hash: str,
    plan: RemixPlan,
    engine_version: str = ENGINE_VERSION,
    stem_model: str = DEFAULT_STEM_MODEL,
    assets_root: Path | None = None,
    preview: bool = False,
    bpm: float | None = None,
    beat_offset_sec: float = 0.0,
    stems_used: bool | None = None,
    segments: list[dict[str, Any]] | None = None,
) -> str:
    """Compute content-addressable SHA-256 render cache key matching docs/03."""
    stem_model_tag = "none" if plan.stems.is_unity() else stem_model

    asset_hashes: list[str] = []
    ambience_dir = (
        (assets_root / "ambience") if assets_root else (DEFAULT_IR_DIR.parent / "ambience")
    )
    ir_dir = (assets_root / "impulse_responses") if assets_root else DEFAULT_IR_DIR

    for layer in sorted(plan.ambience, key=lambda item: item.name):
        amb_path = _find_ambience_file(layer.name, ambience_dir)
        if amb_path is not None:
            asset_hashes.append(f"amb:{layer.name}:{_sha256_file(amb_path)}")
        else:
            asset_hashes.append(f"amb:{layer.name}:missing")

    if plan.reverb.enabled and plan.reverb.profile in {"hall", "cathedral"}:
        ir_path = _find_impulse_response(plan.reverb.profile, ir_dir)
        if ir_path is not None:
            asset_hashes.append(f"ir:{plan.reverb.profile}:{_sha256_file(ir_path)}")

    bpm_tag = f"bpm={float(bpm):.3f}" if bpm and bpm > 0 else "bpm=none"
    beat_tag = f"beat0={float(beat_offset_sec):.4f}"
    stems_used_tag = (
        f"stems={int(bool(stems_used))}"
        if stems_used is not None
        else f"stems={int(not plan.stems.is_unity())}"
    )

    segments_tag = "seg=none"
    if plan.section_aware.enabled and segments:
        seg_json = json.dumps(segments, sort_keys=True, separators=(",", ":"))
        segments_tag = f"seg={hashlib.sha256(seg_json.encode('utf-8')).hexdigest()[:16]}"

    payload = "|".join(
        [
            track_content_hash,
            plan.canonical_json(),
            engine_version,
            stem_model_tag,
            ",".join(asset_hashes),
            "preview=1" if preview else "preview=0",
            bpm_tag,
            beat_tag,
            stems_used_tag,
            segments_tag,
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()
