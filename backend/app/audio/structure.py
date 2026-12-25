from __future__ import annotations

import json
import re
import subprocess
import time
from collections import deque
from collections.abc import Callable
from pathlib import Path
from typing import Any

from app.core.config import REPO_ROOT, get_settings

STRUCTURE_VERSION = "allin1-infer-3.1.0"
_PROGRESS_LINE_RE = re.compile(r"^PROGRESS\s+(\d{1,3})\s+(.+)$")


def parse_progress_line(line: str) -> tuple[int, str] | None:
    """Parse 'PROGRESS <pct> <step>' lines; return None for unrelated logs."""
    match = _PROGRESS_LINE_RE.match(line.strip())
    if not match:
        return None
    pct = min(100, max(0, int(match.group(1))))
    step = match.group(2).strip()
    return (pct, step) if step else None


def analyze_structure_from_stems(
    stems_dir: Path,
    output_json_path: Path,
    struct_python_path: Path | None = None,
    timeout_sec: int = 300,
    on_progress: Callable[[str, int], None] | None = None,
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

    cmd = [
        str(python_bin),
        str(script_path),
        str(stems_dir),
        "--out-dir",
        str(output_json_path.parent),
        "--track-id",
        track_id,
    ]
    tail: deque[str] = deque(maxlen=40)
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )
    deadline = time.monotonic() + timeout_sec
    try:
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            tail.append(raw_line.rstrip())
            if on_progress is not None:
                parsed = parse_progress_line(raw_line)
                if parsed is not None:
                    pct, step = parsed
                    on_progress(step, pct)
            if time.monotonic() > deadline:
                proc.kill()
                raise subprocess.TimeoutExpired(cmd, timeout_sec)
        returncode = proc.wait(timeout=max(1, int(deadline - time.monotonic())))
    except Exception:
        if proc.poll() is None:
            proc.kill()
            proc.wait()
        raise

    if returncode != 0:
        err_tail = "\n".join(tail).strip()[-800:]
        raise RuntimeError(f"all-in-one-infer failed (exit {returncode}): {err_tail}")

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
