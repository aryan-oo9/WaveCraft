from __future__ import annotations

import base64
from pathlib import Path
from typing import Any

MAX_COVER_BYTES = 5 * 1024 * 1024
ALLOWED_COVER_MIMES = {"image/jpeg", "image/png", "image/webp"}


def _norm_mime(mime: str | None) -> str | None:
    if not mime:
        return None
    m = mime.strip().lower()
    if m == "image/jpg":
        m = "image/jpeg"
    return m if m in ALLOWED_COVER_MIMES else None


def _first_tag(easy: Any, key: str) -> str | None:
    try:
        val = easy.get(key)
        if isinstance(val, list) and val:
            s = str(val[0]).strip()
            return s or None
        if isinstance(val, str) and val.strip():
            return val.strip()
    except Exception:
        pass
    return None


def _extract_cover(raw_file: Any) -> tuple[bytes | None, str | None]:
    if raw_file is None:
        return None, None

    # 1. FLAC pictures
    pics = getattr(raw_file, "pictures", None)
    if pics:
        for p in pics:
            mime = _norm_mime(getattr(p, "mime", None))
            data = getattr(p, "data", None)
            if mime and isinstance(data, (bytes, bytearray)) and 0 < len(data) <= MAX_COVER_BYTES:
                return bytes(data), mime

    tags = getattr(raw_file, "tags", None)
    if tags is None:
        return None, None

    # 2. ID3 APIC frames (MP3 / WAV)
    try:
        for k in list(tags.keys()):
            if str(k).startswith("APIC"):
                frame = tags[k]
                mime = _norm_mime(getattr(frame, "mime", None))
                data = getattr(frame, "data", None)
                if (
                    mime
                    and isinstance(data, (bytes, bytearray))
                    and 0 < len(data) <= MAX_COVER_BYTES
                ):
                    return bytes(data), mime
    except Exception:
        pass

    # 3. MP4 / M4A covr atom
    try:
        covr = tags.get("covr")
        if isinstance(covr, list) and covr:
            item = covr[0]
            data = bytes(item)
            if 0 < len(data) <= MAX_COVER_BYTES:
                img_fmt = getattr(item, "imageformat", None)
                # MP4Cover.FORMAT_PNG == 14, FORMAT_JPEG == 13
                mime = "image/png" if img_fmt == 14 else "image/jpeg"
                return data, mime
    except Exception:
        pass

    # 4. Ogg / Opus metadata_block_picture
    try:
        from mutagen.flac import Picture

        mbp = tags.get("metadata_block_picture")
        if isinstance(mbp, list) and mbp:
            pic = Picture(base64.b64decode(mbp[0]))
            mime = _norm_mime(pic.mime)
            if mime and pic.data and 0 < len(pic.data) <= MAX_COVER_BYTES:
                return bytes(pic.data), mime
    except Exception:
        pass

    return None, None


def extract_audio_metadata(audio_path: Path) -> dict[str, Any]:
    """Safely extract embedded audio tags and cover art via mutagen (never raises)."""
    empty: dict[str, Any] = {
        "title": None,
        "artist": None,
        "album": None,
        "year": None,
        "genre": None,
        "cover_bytes": None,
        "cover_mime": None,
    }
    try:
        import mutagen

        easy = mutagen.File(str(audio_path), easy=True)
        raw = mutagen.File(str(audio_path))
    except Exception:
        return empty

    title = _first_tag(easy, "title") if easy is not None else None
    artist = _first_tag(easy, "artist") if easy is not None else None
    album = _first_tag(easy, "album") if easy is not None else None
    year_raw = _first_tag(easy, "date") if easy is not None else None
    year = year_raw[:4] if year_raw and len(year_raw) >= 4 else year_raw
    genre = _first_tag(easy, "genre") if easy is not None else None
    cover_bytes, cover_mime = _extract_cover(raw)

    return {
        "title": title[:255] if title else None,
        "artist": artist[:255] if artist else None,
        "album": album[:255] if album else None,
        "year": year[:16] if year else None,
        "genre": genre[:128] if genre else None,
        "cover_bytes": cover_bytes,
        "cover_mime": cover_mime,
    }
