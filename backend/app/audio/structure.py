from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

from app.core.config import REPO_ROOT, get_settings

STRUCTURE_VERSION = "allin1-infer-3.1.0"


def analyze_structure_from_stems(
    stems_dir: Path,
    output_json_path: Path,
    struct_python_path: Path | None = None,
    timeout_sec: int = 300,
) -> dict[str, Any]:
    """Run all-in-one-infer in isolated .venv_struct subprocess using cached stems."""
    python_bin = struct_python_path or get_settings().resolved_struct_python_path
    if not python_bin.is_file():
        raise RuntimeError(
            f"Structure analyzer Python environment not found at {python_bin}. "
            "Create .venv_struct with all-in-one-infer first."
        )

    script_path = REPO_ROOT / "spike" / "verify_structure.py"
    if not script_path.is_file():
        raise RuntimeError(f"Structure analyzer script missing at {script_path}")

    output_json_path.parent.mkdir(parents=True, exist_ok=True)
    track_id = output_json_path.stem

    proc = subprocess.run(
        [
            str(python_bin),
            str(script_path),
            str(stems_dir),
            "--out-dir",
            str(output_json_path.parent),
            "--track-id",
            track_id,
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout_sec,
        check=False,
    )
    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or "").strip()[-800:]
        raise RuntimeError(f"all-in-one-infer failed (exit {proc.returncode}): {err_tail}")

    if not output_json_path.is_file():
        raise RuntimeError(f"Structure analyzer did not produce {output_json_path}")

    data = json.loads(output_json_path.read_text(encoding="utf-8"))
    return {
        "bpm": data.get("bpm"),
        "beats": list(data.get("beats") or []),
        "downbeats": list(data.get("downbeats") or []),
        "segments": list(data.get("segments") or []),
        "elapsed_sec": data.get("elapsed_sec"),
        "peak_vram_gb": data.get("peak_vram_gb"),
    }
