from __future__ import annotations

import json
import logging
import re
import subprocess
import time
from collections import deque
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx

from app.audio.structure import parse_progress_line
from app.core.config import REPO_ROOT, Settings, get_settings

logger = logging.getLogger("wavecraft.lyrics")

LYRICS_VERSION = "faster-whisper-1.2.1"
GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"
LRCLIB_SEARCH_URL = "https://lrclib.net/api/search"
LRCLIB_USER_AGENT = "WaveCraft/1.3 (local-first remix studio)"

SUPPORTED_WHISPER_LANGUAGES: dict[str, str] = {
    "auto": "Auto-detect",
    # South Asian
    "hi": "Hindi",
    "pa": "Punjabi",
    "ur": "Urdu",
    "mr": "Marathi",
    "bn": "Bengali",
    "ta": "Tamil",
    "te": "Telugu",
    "gu": "Gujarati",
    "kn": "Kannada",
    "ml": "Malayalam",
    "as": "Assamese",
    "ne": "Nepali",
    "sd": "Sindhi",
    # Global
    "en": "English",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "ja": "Japanese",
    "ko": "Korean",
    "zh": "Chinese",
    "ar": "Arabic",
    "ru": "Russian",
    "pt": "Portuguese",
    "it": "Italian",
    "tr": "Turkish",
    "id": "Indonesian",
    "fa": "Persian",
}

_LRC_LINE_RE = re.compile(r"^\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$")
_NOISE_BRACKETS_RE = re.compile(r"[\(\[][^)\]]*[\)\]]")
_EXT_RE = re.compile(r"\.(?:mp3|wav|flac|m4a|opus|ogg)$", re.IGNORECASE)
_FEAT_RE = re.compile(r"\b(?:ft\.?|feat\.?)\b.*$", re.IGNORECASE)


def clean_track_title(title: str) -> str:
    """Strip file extensions, bitrate/video/source tags, feat. clauses, and extra separators."""
    cleaned = _EXT_RE.sub("", title.strip())
    cleaned = _NOISE_BRACKETS_RE.sub(" ", cleaned)
    cleaned = _FEAT_RE.sub("", cleaned)
    cleaned = re.sub(r"[_|]+", " ", cleaned)
    cleaned = re.sub(r"\s+-\s+", " ", cleaned)
    cleaned = re.sub(
        r"\s+(?:official|lyric|lyrics|audio|video)\s*$", "", cleaned, flags=re.IGNORECASE
    )
    return " ".join(cleaned.split()).strip()


def parse_lrc_to_cues(
    synced_lrc: str,
    duration_sec: float | None = None,
) -> list[dict[str, Any]]:
    """Parse [mm:ss.xx] LRC lines into WaveCraft cue dicts."""
    raw_lines: list[tuple[float, str]] = []
    for line in synced_lrc.splitlines():
        m = _LRC_LINE_RE.match(line.strip())
        if not m:
            continue
        mins = int(m.group(1))
        secs = int(m.group(2))
        frac_str = m.group(3) or "0"
        frac = int(frac_str) / (10 ** len(frac_str))
        start = round(mins * 60.0 + secs + frac, 3)
        text = m.group(4).strip()
        if text:
            raw_lines.append((start, text))

    raw_lines.sort(key=lambda item: item[0])
    cues: list[dict[str, Any]] = []
    for idx, (start, text) in enumerate(raw_lines, start=1):
        if idx < len(raw_lines):
            end = max(start + 0.2, raw_lines[idx][0])
        elif duration_sec is not None and duration_sec > start:
            end = round(min(start + 5.0, float(duration_sec)), 3)
        else:
            end = round(start + 4.0, 3)
        if duration_sec is not None:
            end = min(end, float(duration_sec))
        cues.append(
            {
                "id": idx,
                "start": start,
                "end": round(max(start + 0.1, end), 3),
                "text": text,
                "words": [],
            }
        )
    return cues


def _query_lrclib(
    params: dict[str, str],
    duration_sec: float | None,
    timeout_sec: float,
    http_client: httpx.Client | None,
) -> dict[str, Any] | None:
    headers = {"User-Agent": LRCLIB_USER_AGENT}
    try:
        if http_client is not None:
            resp = http_client.get(
                LRCLIB_SEARCH_URL, params=params, headers=headers, timeout=timeout_sec
            )
        else:
            with httpx.Client(timeout=timeout_sec) as client:
                resp = client.get(LRCLIB_SEARCH_URL, params=params, headers=headers)
        resp.raise_for_status()
        items = resp.json()
    except Exception:
        return None

    if not isinstance(items, list):
        return None

    for item in items:
        if not isinstance(item, dict):
            continue
        synced = str(item.get("syncedLyrics") or "").strip()
        if not synced:
            continue
        item_dur = item.get("duration")
        if duration_sec is not None and item_dur is not None:
            try:
                if abs(float(item_dur) - float(duration_sec)) > 5.0:
                    continue
            except (TypeError, ValueError):
                continue
        cues = parse_lrc_to_cues(synced, duration_sec=duration_sec)
        if not cues:
            continue
        return {
            "source": "lrclib",
            "track_name": item.get("trackName"),
            "artist_name": item.get("artistName"),
            "duration": item_dur,
            "cues": cues,
        }
    return None


def fetch_lrclib_synced_lyrics(
    title: str,
    artist: str | None = None,
    duration_sec: float | None = None,
    timeout_sec: float = 8.0,
    http_client: httpx.Client | None = None,
) -> dict[str, Any] | None:
    """Query LRCLIB with track+artist first, then title-only fallback."""
    cleaned_title = clean_track_title(title)
    if not cleaned_title:
        return None

    clean_artist = artist.strip() if artist else ""
    if clean_artist and clean_artist.lower() not in {"unknown", "unknown artist"}:
        hit = _query_lrclib(
            {"track_name": cleaned_title, "artist_name": clean_artist},
            duration_sec=duration_sec,
            timeout_sec=timeout_sec,
            http_client=http_client,
        )
        if hit is not None:
            return hit

    return _query_lrclib(
        {"q": cleaned_title},
        duration_sec=duration_sec,
        timeout_sec=timeout_sec,
        http_client=http_client,
    )


def transcribe_vocals_from_stems(
    vocals_path: Path,
    output_json_path: Path | None = None,
    language: str = "auto",
    model: str = "large-v3-turbo",
    vocal_hint_sec: float | None = None,
    lyrics_python_path: Path | None = None,
    timeout_sec: int = 300,
    on_progress: Callable[[str, int], None] | None = None,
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

    out_path = output_json_path or (vocals_path.parent / "lyrics.json")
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
        raise RuntimeError(f"faster-whisper failed (exit {returncode}): {err_tail}")

    if not out_path.is_file():
        raise RuntimeError(f"Lyrics script did not produce {out_path}")

    return json.loads(out_path.read_text(encoding="utf-8"))


def chunk_segments_to_cues(
    segments: list[dict[str, Any]],
    max_words: int = 9,
    max_duration_sec: float = 4.5,
    pause_split_sec: float = 0.35,
) -> list[dict[str, Any]]:
    """Split long Whisper segments into readable cues, merging orphan 1-word tails."""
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

        seg_cues: list[dict[str, Any]] = []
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
                        seg_cues.append(
                            {
                                "id": 0,
                                "start": round(float(cur_words[0]["start"]), 3),
                                "end": round(float(cur_words[-1]["end"]), 3),
                                "text": cue_text,
                                "words": cur_words,
                            }
                        )
                    cur_words = []
            cur_words.append(w)

        if cur_words:
            cue_text = "".join(str(cw.get("word", "")) for cw in cur_words).strip()
            if cue_text:
                if (
                    len(cur_words) == 1
                    and seg_cues
                    and (float(cur_words[-1]["end"]) - seg_cues[-1]["start"])
                    <= max_duration_sec + 1.5
                ):
                    prev = seg_cues[-1]
                    prev["words"] = list(prev["words"]) + cur_words
                    prev["end"] = round(float(cur_words[-1]["end"]), 3)
                    prev["text"] = "".join(str(cw.get("word", "")) for cw in prev["words"]).strip()
                else:
                    seg_cues.append(
                        {
                            "id": 0,
                            "start": round(float(cur_words[0]["start"]), 3),
                            "end": round(float(cur_words[-1]["end"]), 3),
                            "text": cue_text,
                            "words": cur_words,
                        }
                    )

        for sc in seg_cues:
            sc["id"] = cue_id
            cues.append(sc)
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
    sync_offset_sec: float = 0.0,
) -> str:
    ratio = tempo_ratio if tempo_ratio > 0 else 1.0
    lines: list[str] = []
    for cue in cues:
        text = _pick_cue_text(cue, mode)
        if not text:
            continue
        t = max(0.0, (float(cue.get("start", 0.0)) + sync_offset_sec) / ratio)
        lines.append(f"{_fmt_lrc_ts(t)}{text}")
    return "\n".join(lines) + ("\n" if lines else "")


def format_srt(
    cues: list[dict[str, Any]],
    tempo_ratio: float = 1.0,
    mode: str = "original",
    sync_offset_sec: float = 0.0,
) -> str:
    ratio = tempo_ratio if tempo_ratio > 0 else 1.0
    blocks: list[str] = []
    idx = 1
    for cue in cues:
        text = _pick_cue_text(cue, mode)
        if not text:
            continue
        s = max(0.0, (float(cue.get("start", 0.0)) + sync_offset_sec) / ratio)
        e = max(s + 0.1, (float(cue.get("end", s + 0.5)) + sync_offset_sec) / ratio)
        blocks.append(f"{idx}\n{_fmt_srt_ts(s)} --> {_fmt_srt_ts(e)}\n{text}")
        idx += 1
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    return text.strip()


def _call_groq_romanize_batch(
    batch: list[dict[str, Any]],
    detected_language: str,
    settings: Settings,
    groq_client: httpx.Client | None,
    max_retries: int = 2,
    retry_backoff_sec: float = 0.6,
) -> dict[int, dict[str, Any]]:
    input_items = [{"id": c["id"], "text": c["text"]} for c in batch]
    system_msg = (
        "You convert song lyric cues into clean Romanized Hinglish (Latin ASCII script only) "
        "and natural English translation.\n"
        f"Source language hint: {detected_language}.\n"
        "Return ONLY valid JSON with key 'items': an array of "
        "{'id': int, 'romanized': str, 'english': str} matching every single input id "
        "without skipping or merging lines."
    )
    payload: dict[str, Any] = {
        "model": settings.resolved_groq_lyrics_model,
        "messages": [
            {"role": "system", "content": system_msg},
            {"role": "user", "content": json.dumps({"items": input_items}, ensure_ascii=False)},
        ],
        "temperature": 0.1,
        "max_tokens": min(6144, max(2048, len(batch) * 200)),
        "reasoning_effort": "low",
        "response_format": {"type": "json_object"},
    }
    headers = {
        "Authorization": f"Bearer {settings.groq_api_key.strip()}",
        "Content-Type": "application/json",
    }
    timeout = max(settings.groq_timeout_sec, 25.0)

    def _post(body: dict[str, Any]) -> httpx.Response:
        if groq_client is not None:
            return groq_client.post(GROQ_CHAT_URL, json=body, headers=headers, timeout=timeout)
        with httpx.Client(timeout=timeout) as client:
            return client.post(GROQ_CHAT_URL, json=body, headers=headers)

    last_exc: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            resp = _post(payload)
            if resp.status_code == 400 and "reasoning_effort" in (resp.text or "").lower():
                payload.pop("reasoning_effort", None)
                resp = _post(payload)

            if resp.status_code == 429 or 500 <= resp.status_code < 600:
                raise httpx.HTTPStatusError(
                    f"Groq transient HTTP {resp.status_code}",
                    request=resp.request,
                    response=resp,
                )

            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"]
            parsed = json.loads(_strip_json_fences(content))
            items = parsed.get("items")
            if not isinstance(items, list):
                raise ValueError("Groq response JSON missing 'items' list")
            return {
                int(item["id"]): item
                for item in items
                if isinstance(item, dict) and "id" in item
            }
        except (httpx.HTTPStatusError, httpx.RequestError, ValueError, KeyError, TypeError) as exc:
            if isinstance(exc, httpx.HTTPStatusError):
                code = exc.response.status_code
                retryable = code == 429 or 500 <= code < 600
                if not retryable:
                    raise
            last_exc = exc
            if attempt < max_retries:
                delay = retry_backoff_sec * (2**attempt)
                logger.warning(
                    "Groq romanize batch (ids %s..%s, size=%d) attempt %d/%d failed: %s; "
                    "retrying in %.1fs",
                    batch[0]["id"],
                    batch[-1]["id"],
                    len(batch),
                    attempt + 1,
                    max_retries + 1,
                    exc,
                    delay,
                )
                if delay > 0:
                    time.sleep(delay)

    assert last_exc is not None
    raise last_exc


def _needs_romanize(cue: dict[str, Any], detected_language: str) -> bool:
    rom = str(cue.get("text_romanized") or "").strip()
    eng = str(cue.get("text_english") or "").strip()
    if not rom or not eng:
        return True
    if detected_language != "en" and any(ord(ch) > 127 for ch in rom):
        return True
    return False


def _match_is_valid(match: dict[str, Any], detected_language: str) -> bool:
    cand_rom = str(match.get("romanized") or "").strip()
    cand_eng = str(match.get("english") or "").strip()
    if not cand_rom or not cand_eng:
        return False
    if detected_language != "en" and any(ord(ch) > 127 for ch in cand_rom):
        return False
    return True


def _romanize_batch_with_split(
    batch: list[dict[str, Any]],
    detected_language: str,
    settings: Settings,
    groq_client: httpx.Client | None,
    retry_backoff_sec: float = 0.6,
) -> tuple[dict[int, dict[str, Any]], Exception | None]:
    if not batch:
        return {}, None
    try:
        result = _call_groq_romanize_batch(
            batch,
            detected_language,
            settings,
            groq_client,
            retry_backoff_sec=retry_backoff_sec,
        )
        return result, None
    except Exception as exc:
        logger.warning(
            "Groq romanize batch failed for ids %s..%s (size=%d): %s",
            batch[0]["id"],
            batch[-1]["id"],
            len(batch),
            exc,
        )
        if len(batch) <= 1:
            return {}, exc
        mid = len(batch) // 2
        left_res, left_err = _romanize_batch_with_split(
            batch[:mid], detected_language, settings, groq_client, retry_backoff_sec
        )
        right_res, right_err = _romanize_batch_with_split(
            batch[mid:], detected_language, settings, groq_client, retry_backoff_sec
        )
        merged = {**left_res, **right_res}
        return merged, (left_err or right_err)


def romanize_and_translate_cues(
    cues: list[dict[str, Any]],
    detected_language: str,
    settings: Settings,
    groq_client: httpx.Client | None = None,
    batch_size: int = 15,
    retry_backoff_sec: float = 0.6,
) -> list[dict[str, Any]]:
    """Use Groq (batched, reasoning_effort='low') to add text_romanized and text_english."""
    if not cues:
        return cues

    by_id: dict[int, dict[str, Any]] = {}
    last_error: Exception | None = None
    for start_idx in range(0, len(cues), batch_size):
        batch = cues[start_idx : start_idx + batch_size]
        batch_res, batch_err = _romanize_batch_with_split(
            batch, detected_language, settings, groq_client, retry_backoff_sec=retry_backoff_sec
        )
        by_id.update(batch_res)
        if batch_err is not None:
            last_error = batch_err

    # Retry pass strictly for any missing, empty, or unconverted non-ASCII cue IDs
    missing_cues = [
        cue
        for cue in cues
        if not _match_is_valid(by_id.get(int(cue["id"]), {}), detected_language)
    ]

    if missing_cues:
        logger.warning(
            "Retrying %d/%d lyric cues that were missing or non-ASCII after first pass",
            len(missing_cues),
            len(cues),
        )
        for start_idx in range(0, len(missing_cues), batch_size):
            batch = missing_cues[start_idx : start_idx + batch_size]
            batch_res, batch_err = _romanize_batch_with_split(
                batch,
                detected_language,
                settings,
                groq_client,
                retry_backoff_sec=retry_backoff_sec,
            )
            by_id.update(batch_res)
            if batch_err is not None:
                last_error = batch_err

    if not by_id and last_error is not None:
        raise last_error

    updated: list[dict[str, Any]] = []
    for cue in cues:
        cid = int(cue["id"])
        match = by_id.get(cid, {})
        new_cue = dict(cue)
        rom = str(match.get("romanized") or "").strip()
        eng = str(match.get("english") or "").strip()
        if rom:
            new_cue["text_romanized"] = rom
        if eng:
            new_cue["text_english"] = eng
        updated.append(new_cue)
    return updated
