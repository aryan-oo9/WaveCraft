from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import httpx

from app.core.config import REPO_ROOT, Settings, get_settings

LYRICS_VERSION = "faster-whisper-1.2.1"
GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"


def transcribe_vocals_from_stems(
    vocals_path: Path,
    output_json_path: Path | None = None,
    language: str = "auto",
    model: str = "large-v3-turbo",
    vocal_hint_sec: float | None = None,
    lyrics_python_path: Path | None = None,
    timeout_sec: int = 300,
) -> dict[str, Any]:
    """Run faster-whisper in isolated .venv_lyrics subprocess on cached vocals.flac."""
    python_bin = lyrics_python_path or get_settings().resolved_lyrics_python_path
    if not python_bin.is_file():
        raise RuntimeError(
            f"Lyrics Python environment not found at {python_bin}. "
            "Create .venv_lyrics with faster-whisper first."
        )

    script_path = REPO_ROOT / "spike" / "verify_lyrics.py"
    if not script_path.is_file():
        raise RuntimeError(f"Lyrics script missing at {script_path}")

    out_path = output_json_path or (
        vocals_path.parent / "lyrics.json"
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)

    cmd = [
        str(python_bin),
        str(script_path),
        "--audio",
        str(vocals_path),
        "--model",
        model,
        "--language",
        language,
        "--out",
        str(out_path),
    ]
    if vocal_hint_sec is not None and vocal_hint_sec >= 0:
        cmd.extend(["--vocal-hint-sec", f"{float(vocal_hint_sec):.2f}"])

    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout_sec,
        check=False,
    )
    if proc.returncode != 0:
        err_tail = (proc.stderr or proc.stdout or "").strip()[-800:]
        raise RuntimeError(f"faster-whisper failed (exit {proc.returncode}): {err_tail}")

    if not out_path.is_file():
        raise RuntimeError(f"Lyrics script did not produce {out_path}")

    return json.loads(out_path.read_text(encoding="utf-8"))


def chunk_segments_to_cues(
    segments: list[dict[str, Any]],
    max_words: int = 9,
    max_duration_sec: float = 4.5,
    pause_split_sec: float = 0.35,
) -> list[dict[str, Any]]:
    """Split long Whisper segments into readable subtitle cues using word timestamps."""
    cues: list[dict[str, Any]] = []
    cue_id = 1

    for seg in segments:
        words = list(seg.get("words") or [])
        if not words:
            text = str(seg.get("text") or "").strip()
            if text:
                cues.append(
                    {
                        "id": cue_id,
                        "start": round(float(seg.get("start", 0.0)), 3),
                        "end": round(float(seg.get("end", 0.0)), 3),
                        "text": text,
                        "words": [],
                    }
                )
                cue_id += 1
            continue

        cur_words: list[dict[str, Any]] = []
        for w in words:
            w_start = float(w.get("start", 0.0))
            w_end = float(w.get("end", w_start))
            if cur_words:
                prev_end = float(cur_words[-1].get("end", w_start))
                first_start = float(cur_words[0].get("start", w_start))
                pause = w_start - prev_end
                dur = w_end - first_start
                if (
                    len(cur_words) >= max_words
                    or dur >= max_duration_sec
                    or pause >= pause_split_sec
                ):
                    cue_text = "".join(str(cw.get("word", "")) for cw in cur_words).strip()
                    if cue_text:
                        cues.append(
                            {
                                "id": cue_id,
                                "start": round(float(cur_words[0]["start"]), 3),
                                "end": round(float(cur_words[-1]["end"]), 3),
                                "text": cue_text,
                                "words": cur_words,
                            }
                        )
                        cue_id += 1
                    cur_words = []
            cur_words.append(w)

        if cur_words:
            cue_text = "".join(str(cw.get("word", "")) for cw in cur_words).strip()
            if cue_text:
                cues.append(
                    {
                        "id": cue_id,
                        "start": round(float(cur_words[0]["start"]), 3),
                        "end": round(float(cur_words[-1]["end"]), 3),
                        "text": cue_text,
                        "words": cur_words,
                    }
                )
                cue_id += 1

    return cues


def _pick_cue_text(cue: dict[str, Any], mode: str) -> str:
    if mode == "romanized":
        return str(cue.get("text_romanized") or cue.get("text") or "").strip()
    if mode == "english":
        return str(cue.get("text_english") or cue.get("text") or "").strip()
    return str(cue.get("text") or "").strip()


def _fmt_lrc_ts(sec: float) -> str:
    sec = max(0.0, sec)
    mins = int(sec // 60)
    rem = sec - (mins * 60)
    return f"[{mins:02d}:{rem:05.2f}]"


def _fmt_srt_ts(sec: float) -> str:
    sec = max(0.0, sec)
    total_ms = int(round(sec * 1000))
    hrs, rem_ms = divmod(total_ms, 3_600_000)
    mins, rem_ms = divmod(rem_ms, 60_000)
    secs, ms = divmod(rem_ms, 1000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def format_lrc(
    cues: list[dict[str, Any]],
    tempo_ratio: float = 1.0,
    mode: str = "original",
) -> str:
    ratio = tempo_ratio if tempo_ratio > 0 else 1.0
    lines: list[str] = []
    for cue in cues:
        text = _pick_cue_text(cue, mode)
        if not text:
            continue
        t = float(cue.get("start", 0.0)) / ratio
        lines.append(f"{_fmt_lrc_ts(t)}{text}")
    return "\n".join(lines) + ("\n" if lines else "")


def format_srt(
    cues: list[dict[str, Any]],
    tempo_ratio: float = 1.0,
    mode: str = "original",
) -> str:
    ratio = tempo_ratio if tempo_ratio > 0 else 1.0
    blocks: list[str] = []
    idx = 1
    for cue in cues:
        text = _pick_cue_text(cue, mode)
        if not text:
            continue
        s = float(cue.get("start", 0.0)) / ratio
        e = max(s + 0.1, float(cue.get("end", s + 0.5)) / ratio)
        blocks.append(f"{idx}\n{_fmt_srt_ts(s)} --> {_fmt_srt_ts(e)}\n{text}")
        idx += 1
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def romanize_and_translate_cues(
    cues: list[dict[str, Any]],
    detected_language: str,
    settings: Settings,
    groq_client: httpx.Client | None = None,
) -> list[dict[str, Any]]:
    """Use Groq to add text_romanized (Hinglish) and text_english to each cue in one call."""
    if not cues:
        return cues

    input_items = [{"id": c["id"], "text": c["text"]} for c in cues]
    system_msg = (
        "You convert song lyric cues into clean Romanized Hinglish (Latin script) "
        "and natural English translation.\n"
        f"Source language hint: {detected_language}.\n"
        "Return ONLY valid JSON with key 'items': an array of "
        "{'id': int, 'romanized': str, 'english': str} matching every input id."
    )
    payload = {
        "model": settings.groq_model,
        "messages": [
            {"role": "system", "content": system_msg},
            {"role": "user", "content": json.dumps({"items": input_items}, ensure_ascii=False)},
        ],
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
    }
    headers = {
        "Authorization": f"Bearer {settings.groq_api_key.strip()}",
        "Content-Type": "application/json",
    }

    if groq_client is not None:
        resp = groq_client.post(
            GROQ_CHAT_URL,
            json=payload,
            headers=headers,
            timeout=max(settings.groq_timeout_sec, 20.0),
        )
    else:
        with httpx.Client(timeout=max(settings.groq_timeout_sec, 20.0)) as client:
            resp = client.post(GROQ_CHAT_URL, json=payload, headers=headers)

    resp.raise_for_status()
    content = resp.json()["choices"][0]["message"]["content"]
    parsed = json.loads(content)
    by_id = {
        int(item["id"]): item
        for item in parsed.get("items", [])
        if isinstance(item, dict) and "id" in item
    }

    updated: list[dict[str, Any]] = []
    for cue in cues:
        cid = int(cue["id"])
        match = by_id.get(cid, {})
        new_cue = dict(cue)
        new_cue["text_romanized"] = str(match.get("romanized") or cue["text"]).strip()
        new_cue["text_english"] = str(match.get("english") or cue["text"]).strip()
        updated.append(new_cue)
    return updated
