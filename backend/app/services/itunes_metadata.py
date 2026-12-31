from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import httpx

from app.audio.lyrics import clean_track_title

ITUNES_SEARCH_URL = "https://itunes.apple.com/search"
MAX_COVER_BYTES = 5 * 1024 * 1024
ALLOWED_COVER_MIMES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}

_TOPIC_RE = re.compile(r"\s*-\s*topic\b", re.IGNORECASE)
_VEVO_RE = re.compile(r"\bvevo\b", re.IGNORECASE)
_TOKEN_RE = re.compile(r"[a-z0-9]+")


def clean_artist_name(artist: str | None) -> str:
    """Strip '- Topic' and 'VEVO' suffixes from artist names."""
    if not artist:
        return ""
    cleaned = _TOPIC_RE.sub("", artist)
    cleaned = _VEVO_RE.sub("", cleaned)
    cleaned = " ".join(cleaned.split()).strip()
    if cleaned.lower() in {"unknown", "unknown artist"}:
        return ""
    return cleaned


def clean_itunes_query(title: str, artist: str | None = None) -> str:
    """Build a clean iTunes search query from track title and artist."""
    c_title = clean_track_title(title)
    c_artist = clean_artist_name(artist)
    if c_artist and c_title:
        return f"{c_artist} {c_title}"
    return c_title or c_artist


def upscale_artwork_url(url: str | None) -> str | None:
    """Upgrade 100x100bb iTunes artwork URLs to 600x600bb over HTTPS."""
    if not url:
        return None
    normalized = url.strip()
    if normalized.startswith("http://"):
        normalized = "https://" + normalized[len("http://") :]
    return normalized.replace("100x100bb", "600x600bb")


def _tokenize(text: str | None) -> set[str]:
    if not text:
        return set()
    return set(_TOKEN_RE.findall(text.lower()))


def _score_candidate(
    item_title: str,
    item_artist: str,
    item_duration_sec: float | None,
    ref_title: str | None,
    ref_artist: str | None,
    ref_duration_sec: float | None,
) -> float:
    score = 0.0

    # Title similarity (0..55)
    t_item = _tokenize(clean_track_title(item_title) or item_title)
    t_ref = _tokenize(clean_track_title(ref_title or "") or ref_title)
    if t_item and t_ref:
        overlap = len(t_item & t_ref)
        recall = overlap / len(t_ref)
        precision = overlap / len(t_item)
        score += 55.0 * (0.65 * recall + 0.35 * precision)
    elif t_item:
        score += 20.0

    # Artist similarity (0..25)
    a_ref = _tokenize(clean_artist_name(ref_artist))
    a_item = _tokenize(clean_artist_name(item_artist))
    if a_ref and a_item:
        overlap = len(a_item & a_ref)
        score += 25.0 * (overlap / max(len(a_ref), 1))
    elif not a_ref:
        score += 12.0

    # Duration closeness (0..20, with -25 penalty for >20s mismatch)
    if ref_duration_sec and item_duration_sec:
        diff = abs(item_duration_sec - ref_duration_sec)
        if diff <= 2.0:
            score += 20.0
        elif diff <= 5.0:
            score += 15.0
        elif diff <= 10.0:
            score += 8.0
        elif diff <= 20.0:
            score += 2.0
        else:
            score -= 25.0
    else:
        score += 8.0

    return round(max(0.0, min(100.0, score)), 1)


def _normalize_item(
    raw: dict[str, Any],
    ref_title: str | None,
    ref_artist: str | None,
    ref_duration_sec: float | None,
) -> dict[str, Any] | None:
    track_id = raw.get("trackId")
    title = str(raw.get("trackName") or "").strip()
    artist = str(raw.get("artistName") or "").strip()
    if not track_id or not title:
        return None

    release_date = str(raw.get("releaseDate") or "")
    year = release_date[:4] if len(release_date) >= 4 and release_date[:4].isdigit() else None
    time_ms = raw.get("trackTimeMillis")
    duration_sec = round(float(time_ms) / 1000.0, 2) if isinstance(time_ms, (int, float)) else None

    return {
        "itunes_track_id": int(track_id),
        "title": title,
        "artist": artist or None,
        "album": str(raw.get("collectionName") or "").strip() or None,
        "year": year,
        "genre": str(raw.get("primaryGenreName") or "").strip() or None,
        "explicit": raw.get("trackExplicitness") == "explicit",
        "duration_sec": duration_sec,
        "artwork_url": upscale_artwork_url(raw.get("artworkUrl100")),
        "score": _score_candidate(
            title,
            artist,
            duration_sec,
            ref_title,
            ref_artist,
            ref_duration_sec,
        ),
    }


def _query_itunes(
    params: dict[str, Any],
    ref_title: str | None,
    ref_artist: str | None,
    duration_sec: float | None,
    timeout_sec: float,
    http_client: httpx.Client | None,
) -> list[dict[str, Any]]:
    try:
        if http_client is not None:
            resp = http_client.get(ITUNES_SEARCH_URL, params=params, timeout=timeout_sec)
        else:
            with httpx.Client(timeout=timeout_sec) as client:
                resp = client.get(ITUNES_SEARCH_URL, params=params)
        resp.raise_for_status()
        payload = resp.json()
    except Exception:
        return []

    results = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(results, list):
        return []

    normalized: list[dict[str, Any]] = []
    for raw in results:
        if not isinstance(raw, dict):
            continue
        item = _normalize_item(raw, ref_title, ref_artist, duration_sec)
        if item is not None:
            normalized.append(item)

    normalized.sort(key=lambda x: x["score"], reverse=True)
    return normalized


def search_itunes_candidates(
    query: str,
    *,
    ref_title: str | None = None,
    ref_artist: str | None = None,
    duration_sec: float | None = None,
    limit: int = 5,
    timeout_sec: float = 8.0,
    http_client: httpx.Client | None = None,
) -> list[dict[str, Any]]:
    """Search iTunes (IN first, US fallback) and return top scored song matches."""
    clean_q = " ".join(query.split()).strip()
    if not clean_q:
        return []

    effective_ref_title = ref_title or clean_q
    for country in ("IN", "US"):
        matches = _query_itunes(
            {
                "term": clean_q,
                "media": "music",
                "entity": "song",
                "limit": limit,
                "country": country,
            },
            ref_title=effective_ref_title,
            ref_artist=ref_artist,
            duration_sec=duration_sec,
            timeout_sec=timeout_sec,
            http_client=http_client,
        )
        if matches:
            return matches[:limit]
    return []


def is_allowed_apple_cdn_url(url: str) -> bool:
    """Allow only HTTPS URLs hosted on Apple's *.mzstatic.com CDN."""
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return host == "mzstatic.com" or host.endswith(".mzstatic.com")


def download_cover_art(
    url: str,
    dest_path: Path,
    *,
    timeout_sec: float = 8.0,
    http_client: httpx.Client | None = None,
) -> bool:
    """Download cover art from Apple CDN, verify MIME and <=5MB, and write atomically."""
    if not url or not is_allowed_apple_cdn_url(url):
        return False

    try:
        if http_client is not None:
            resp = http_client.get(url, timeout=timeout_sec)
        else:
            with httpx.Client(timeout=timeout_sec, follow_redirects=False) as client:
                resp = client.get(url)
        resp.raise_for_status()
        content_type = str(resp.headers.get("content-type") or "").split(";")[0].strip().lower()
        if content_type not in ALLOWED_COVER_MIMES:
            return False
        data = resp.content
        if not data or len(data) > MAX_COVER_BYTES:
            return False
    except Exception:
        return False

    dest_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_cover_", dir=dest_path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
            f.flush()
        os.replace(tmp_path, dest_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        return False
    return True


def _looks_messy_title(title: str | None) -> bool:
    if not title or not title.strip():
        return True
    t = title.strip()
    return bool(
        re.search(r"[_|]|\.(?:mp3|wav|flac|m4a|opus|ogg)$|[\(\[][^)\]]*[\)\]]", t, re.IGNORECASE)
    )


def _lookup_itunes_by_id(
    itunes_track_id: int,
    ref_title: str | None,
    ref_artist: str | None,
    duration_sec: float | None,
    timeout_sec: float = 8.0,
    http_client: httpx.Client | None = None,
) -> dict[str, Any] | None:
    try:
        params = {"id": itunes_track_id, "entity": "song"}
        if http_client is not None:
            resp = http_client.get(
                "https://itunes.apple.com/lookup", params=params, timeout=timeout_sec
            )
        else:
            with httpx.Client(timeout=timeout_sec) as client:
                resp = client.get("https://itunes.apple.com/lookup", params=params)
        resp.raise_for_status()
        payload = resp.json()
    except Exception:
        return None
    results = payload.get("results") if isinstance(payload, dict) else None
    if not isinstance(results, list):
        return None
    for raw in results:
        if isinstance(raw, dict):
            item = _normalize_item(raw, ref_title, ref_artist, duration_sec)
            if item is not None:
                return item
    return None


def enrich_track_metadata(
    db: Any,
    track: Any,
    storage: Any,
    *,
    force: bool = False,
    query: str | None = None,
    itunes_track_id: int | None = None,
    min_score: float = 45.0,
    http_client: httpx.Client | None = None,
) -> tuple[bool, str]:
    """Enrich track.song_dna['metadata'] and cover art from iTunes Search API."""
    from sqlalchemy.orm.attributes import flag_modified

    dna = dict(track.song_dna or {})
    meta = dict(dna.get("metadata") or {})
    duration_sec = float(dna["duration_sec"]) if dna.get("duration_sec") else None

    if not force and meta.get("has_cover") and meta.get("album") and meta.get("year"):
        return False, "Track already has cover art and album/year metadata."

    search_query = (query or "").strip() or clean_itunes_query(track.title, track.artist)
    if not search_query and itunes_track_id is None:
        return False, "Empty search query."

    match: dict[str, Any] | None = None
    if itunes_track_id is not None:
        if search_query:
            candidates = search_itunes_candidates(
                search_query,
                ref_title=track.title,
                ref_artist=track.artist,
                duration_sec=duration_sec,
                limit=10,
                http_client=http_client,
            )
            match = next((c for c in candidates if c["itunes_track_id"] == itunes_track_id), None)
        if match is None:
            match = _lookup_itunes_by_id(
                itunes_track_id,
                track.title,
                track.artist,
                duration_sec,
                http_client=http_client,
            )
        if match is None:
            return False, f"iTunes track {itunes_track_id} not found."
    else:
        candidates = search_itunes_candidates(
            search_query,
            ref_title=track.title,
            ref_artist=track.artist,
            duration_sec=duration_sec,
            limit=5,
            http_client=http_client,
        )
        if not candidates or candidates[0]["score"] < min_score:
            return False, "No confident iTunes match found."
        match = candidates[0]

    # Merge metadata fields
    if match.get("album"):
        meta["album"] = match["album"]
    if match.get("year"):
        meta["year"] = match["year"]
    if match.get("genre"):
        meta["genre"] = match["genre"]
    meta["explicit"] = bool(match.get("explicit"))
    meta["metadata_source"] = "itunes"
    meta["itunes_track_id"] = match["itunes_track_id"]

    from app.db.song_dna import update_song_dna

    new_title = track.title
    new_artist = track.artist
    title_updated = False
    artist_updated = False

    if force or _looks_messy_title(track.title) or not meta.get("title"):
        if match.get("title"):
            meta["title"] = match["title"]
            new_title = str(match["title"])[:255]
            title_updated = True

    if (
        force
        or not track.artist
        or track.artist.strip().lower() in {"unknown", "unknown artist"}
        or not meta.get("artist")
    ):
        if match.get("artist"):
            meta["artist"] = match["artist"]
            new_artist = str(match["artist"])[:255]
            artist_updated = True

    # Download & cache cover art only if missing or forced
    artwork_url = match.get("artwork_url")
    if artwork_url and (force or not meta.get("has_cover")):
        cover_key = storage.cover_key(track.id, "jpg")
        dest_path = storage.resolve_key(cover_key)
        if download_cover_art(artwork_url, dest_path, http_client=http_client):
            meta["has_cover"] = True
            meta["cover_storage_key"] = cover_key
            meta["cover_mime"] = "image/jpeg"
            meta["cover_version"] = int(meta.get("cover_version") or 0) + 1

    def _merge_metadata(fresh_dna: dict[str, Any]) -> None:
        fresh_meta = dict(fresh_dna.get("metadata") or {})
        fresh_meta.update(meta)
        fresh_dna["metadata"] = fresh_meta

    locked_track = update_song_dna(db, track.id, _merge_metadata, commit=False)
    if locked_track is not None:
        if title_updated:
            locked_track.title = new_title
        if artist_updated:
            locked_track.artist = new_artist
        db.commit()
        db.refresh(locked_track)
        if locked_track is not track:
            track.song_dna = locked_track.song_dna
            track.title = locked_track.title
            track.artist = locked_track.artist
    else:
        dna["metadata"] = meta
        track.song_dna = dna
        from sqlalchemy.orm.attributes import flag_modified
        flag_modified(track, "song_dna")
        db.commit()
        db.refresh(track)
    matched_artist = match.get("artist") or "Unknown"
    return True, f"Enriched from iTunes ({match.get('title')} — {matched_artist})."
