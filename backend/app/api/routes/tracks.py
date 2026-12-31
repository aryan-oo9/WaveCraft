from __future__ import annotations

import hashlib
import tempfile
import uuid
from pathlib import Path
from typing import Annotated, Any, Literal
from urllib.parse import quote
from uuid import UUID

import redis
from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, field_validator
from rq import Queue
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.orm.attributes import flag_modified

from app.api.streaming import build_audio_range_response
from app.audio.analysis import probe_audio_duration_sec
from app.audio.lyrics import (
    SUPPORTED_WHISPER_LANGUAGES,
    _needs_romanize,
    fetch_lrclib_synced_lyrics,
    format_lrc,
    format_srt,
    get_lyrics_sources,
    parse_lyrics_text_to_cues,
    romanize_and_translate_cues,
    save_lyrics_source,
)
from app.audio.metadata import extract_audio_metadata
from app.core.config import Settings, get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Track, TrackStem
from app.db.session import get_db
from app.db.song_dna import update_song_dna
from app.schemas.remix_api import TrackBpmUpdateRequest
from app.schemas.tracks import SeparateStemsResponse, TrackRead, TrackUploadResponse
from app.services.itunes_metadata import (
    clean_itunes_query,
    enrich_track_metadata,
    search_itunes_candidates,
)

router = APIRouter(prefix="/api/tracks", tags=["tracks"])

ALLOWED_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".opus", ".ogg"}
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
MAX_DURATION_SEC = 12 * 60.0


def _get_storage(settings: Settings) -> LocalDiskStorage:
    return LocalDiskStorage(settings.storage_path)


def _enqueue_analyze_job(settings: Settings, job_id: UUID) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("cpu", connection=conn)
    queue.enqueue("app.workers.tasks.analyze_track_job", str(job_id), job_timeout=600)


def _enqueue_separate_stems_job(settings: Settings, job_id: UUID) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("gpu", connection=conn)
    queue.enqueue("app.workers.tasks.separate_stems_job", str(job_id), job_timeout=1800)


def _enqueue_structure_job(settings: Settings, job_id: UUID) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("gpu", connection=conn)
    queue.enqueue("app.workers.tasks.analyze_structure_job", str(job_id), job_timeout=600)


def _enqueue_lyrics_job(
    settings: Settings, job_id: UUID, language: str, model: str = "large-v3-turbo"
) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("gpu", connection=conn)
    queue.enqueue(
        "app.workers.tasks.transcribe_lyrics_job",
        str(job_id),
        language,
        model,
        job_timeout=600,
    )


class LyricsTranscribeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: str = "auto"
    model: Literal["large-v3-turbo", "large-v3"] = "large-v3-turbo"

    @field_validator("language")
    @classmethod
    def _validate_language(cls, value: str) -> str:
        normalized = value.strip().lower()
        if normalized not in SUPPORTED_WHISPER_LANGUAGES:
            raise ValueError(
                f"Unsupported language code {value!r}. "
                f"Allowed: {sorted(SUPPORTED_WHISPER_LANGUAGES)}"
            )
        return normalized


class LyricsImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lrc_text: str


class LyricsOffsetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sync_offset_sec: float
    source: Literal["official", "wc"] | None = None


class LyricsSourceSelectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source: Literal["official", "wc"]


class EnrichTrackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    force: bool = False
    query: str | None = None
    itunes_track_id: int | None = None


@router.post("/upload", status_code=status.HTTP_202_ACCEPTED)
async def upload_track(
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    file: Annotated[UploadFile, File(...)],
    title: Annotated[str | None, Form()] = None,
    artist: Annotated[str | None, Form()] = None,
) -> JSONResponse:
    original_name = file.filename or "untitled.wav"
    ext = Path(original_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Unsupported audio format {ext!r}. Allowed: {sorted(ALLOWED_EXTENSIONS)}",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Uploaded file is empty",
        )
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit",
        )

    content_hash = hashlib.sha256(raw_bytes).hexdigest()
    existing = db.scalar(select(Track).where(Track.content_hash == content_hash))
    if existing is not None:
        resp = TrackUploadResponse(
            track_id=existing.id,
            job_id=None,
            duplicate=True,
            track=TrackRead.model_validate(existing),
        )
        return JSONResponse(status_code=status.HTTP_200_OK, content=resp.model_dump(mode="json"))

    with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
        tmp.write(raw_bytes)
        tmp_path = Path(tmp.name)

    try:
        duration_sec = probe_audio_duration_sec(tmp_path)
        meta = extract_audio_metadata(tmp_path)
    except Exception as exc:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Could not decode audio file: {exc}",
        ) from exc
    finally:
        tmp_path.unlink(missing_ok=True)

    if duration_sec > MAX_DURATION_SEC:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=(
                f"Track duration {duration_sec:.1f}s exceeds 12 minute "
                f"({MAX_DURATION_SEC:.0f}s) cap"
            ),
        )

    track_id = uuid.uuid4()
    storage = _get_storage(settings)
    file_key = storage.track_original_key(track_id, ext)
    storage.save_bytes(file_key, raw_bytes)

    cover_storage_key: str | None = None
    cover_mime = meta.get("cover_mime")
    cover_bytes = meta.get("cover_bytes")
    if cover_bytes and cover_mime:
        cover_ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}.get(
            cover_mime, "jpg"
        )
        cover_storage_key = storage.cover_key(track_id, cover_ext)
        storage.save_bytes(cover_storage_key, cover_bytes)

    clean_title = (
        title or meta.get("title") or Path(original_name).stem or "Untitled"
    ).strip()[:255]
    clean_artist = (
        artist.strip()[:255]
        if artist and artist.strip()
        else (meta.get("artist") or None)
    )

    metadata_payload = {
        "title": meta.get("title"),
        "artist": meta.get("artist"),
        "album": meta.get("album"),
        "year": meta.get("year"),
        "genre": meta.get("genre"),
        "has_cover": cover_storage_key is not None,
        "cover_storage_key": cover_storage_key,
        "cover_mime": cover_mime if cover_storage_key else None,
    }

    track = Track(
        id=track_id,
        title=clean_title,
        artist=clean_artist,
        source_type="upload",
        status="analyzing",
        file_key=file_key,
        file_size_bytes=len(raw_bytes),
        content_hash=content_hash,
        song_dna={"metadata": metadata_payload},
    )
    job = Job(
        id=uuid.uuid4(),
        job_type="analyze",
        track_id=track_id,
        status="pending",
        stage=JobStage.QUEUED,
        progress_pct=0,
    )
    db.add(track)
    db.add(job)
    db.commit()
    db.refresh(track)

    _enqueue_analyze_job(settings, job.id)

    resp = TrackUploadResponse(
        track_id=track.id,
        job_id=job.id,
        duplicate=False,
        track=TrackRead.model_validate(track),
    )
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content=resp.model_dump(mode="json"),
    )


@router.get("", response_model=list[TrackRead])
def list_tracks(db: Annotated[Session, Depends(get_db)]) -> list[Track]:
    return list(
        db.scalars(
            select(Track).options(selectinload(Track.stems)).order_by(Track.created_at.desc())
        ).all()
    )


@router.get("/{track_id}", response_model=TrackRead)
def get_track(track_id: UUID, db: Annotated[Session, Depends(get_db)]) -> Track:
    track = db.scalar(
        select(Track).options(selectinload(Track.stems)).where(Track.id == track_id)
    )
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")
    return track


@router.patch("/{track_id}/bpm", response_model=TrackRead)
def update_track_bpm(
    track_id: UUID,
    body: TrackBpmUpdateRequest,
    db: Annotated[Session, Depends(get_db)],
) -> Track:
    track = db.scalar(
        select(Track).options(selectinload(Track.stems)).where(Track.id == track_id)
    )
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    dna["bpm"] = round(body.bpm, 2)
    dna["bpm_overridden"] = True
    track.song_dna = dna
    flag_modified(track, "song_dna")
    db.commit()
    db.refresh(track)
    return track


@router.post("/{track_id}/separate", status_code=status.HTTP_202_ACCEPTED)
def separate_track(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> JSONResponse:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    cached_stems = list(
        db.scalars(
            select(TrackStem).where(
                TrackStem.track_id == track_id,
                TrackStem.model_name == "htdemucs",
            )
        ).all()
    )
    if track.stems_cached and len(cached_stems) >= 4:
        resp = SeparateStemsResponse(track_id=track_id, job_id=None, already_cached=True)
        return JSONResponse(status_code=status.HTTP_200_OK, content=resp.model_dump(mode="json"))

    active_job = db.scalar(
        select(Job).where(
            Job.track_id == track_id,
            Job.job_type == "separate_stems",
            Job.status.in_(("pending", "running")),
        )
    )
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Stem separation job {active_job.id} is already {active_job.status}",
        )

    job = Job(
        id=uuid.uuid4(),
        job_type="separate_stems",
        track_id=track_id,
        status="pending",
        stage=JobStage.QUEUED,
        progress_pct=0,
    )
    db.add(job)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A stem separation job is already active for this track",
        ) from exc

    _enqueue_separate_stems_job(settings, job.id)
    resp = SeparateStemsResponse(track_id=track_id, job_id=job.id, already_cached=False)
    return JSONResponse(status_code=status.HTTP_202_ACCEPTED, content=resp.model_dump(mode="json"))


@router.post("/{track_id}/structure", status_code=status.HTTP_202_ACCEPTED)
def analyze_track_structure(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> JSONResponse:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    cached_stems = list(
        db.scalars(
            select(TrackStem).where(
                TrackStem.track_id == track_id,
                TrackStem.model_name == "htdemucs",
            )
        ).all()
    )
    if not track.stems_cached or len(cached_stems) < 4:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cached Demucs stems are required; run Separate Stems first.",
        )

    active_job = db.scalar(
        select(Job).where(
            Job.track_id == track_id,
            Job.job_type == "analyze_structure",
            Job.status.in_(("pending", "running")),
        )
    )
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Structure analysis job {active_job.id} is already {active_job.status}",
        )

    job = Job(
        id=uuid.uuid4(),
        job_type="analyze_structure",
        track_id=track_id,
        status="pending",
        stage=JobStage.QUEUED,
        progress_pct=0,
    )
    db.add(job)
    db.commit()

    _enqueue_structure_job(settings, job.id)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={"track_id": str(track_id), "job_id": str(job.id)},
    )


@router.get("/{track_id}/cover")
def get_track_cover(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    meta = (track.song_dna or {}).get("metadata") or {}
    cover_key = meta.get("cover_storage_key")
    cover_mime = meta.get("cover_mime") or "image/jpeg"
    if not meta.get("has_cover") or not cover_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No cover art")

    storage = _get_storage(settings)
    try:
        cover_path = storage.resolve_key(cover_key)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No cover art") from exc
    if not cover_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cover art missing")

    return Response(
        content=cover_path.read_bytes(),
        media_type=cover_mime,
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.get("/{track_id}/audio")
def stream_track_audio(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    range_header: Annotated[str | None, Header(alias="Range")] = None,
    download: Annotated[bool, Query()] = False,
) -> StreamingResponse:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    storage = _get_storage(settings)
    try:
        file_path = storage.resolve_key(track.file_key)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio missing") from exc
    if not file_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio file not found")

    ext = file_path.suffix.lower()
    return build_audio_range_response(
        file_path=file_path,
        download_filename=f"{track.title}{ext}",
        range_header=range_header,
        download=download,
    )


@router.delete("/{track_id}")
def delete_track(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    active_job = db.scalar(
        select(Job).where(
            Job.track_id == track_id,
            Job.status.in_(("pending", "running")),
        )
    )
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot delete track while job {active_job.id} is {active_job.status}",
        )

    file_key = track.file_key
    cover_key = ((track.song_dna or {}).get("metadata") or {}).get("cover_storage_key")
    stem_keys = [
        s.file_key
        for s in db.scalars(select(TrackStem).where(TrackStem.track_id == track_id)).all()
    ]
    db.delete(track)
    db.commit()

    storage = _get_storage(settings)
    for key in (file_key, cover_key, *stem_keys):
        if not key:
            continue
        try:
            storage.delete(key)
        except Exception:
            pass
    for prefix in (
        f"tracks/{track_id}",
        f"stems/{track_id}",
        f"layers/{track_id}",
        f"remixes/{track_id}",
    ):
        try:
            storage.delete_dir(prefix)
        except Exception:
            pass
    return {"deleted": True, "track_id": str(track_id)}


@router.post("/{track_id}/lyrics", status_code=status.HTTP_202_ACCEPTED)
def transcribe_track_lyrics(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    body: LyricsTranscribeRequest | None = None,
) -> JSONResponse:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    vocals_row = db.scalar(
        select(TrackStem).where(
            TrackStem.track_id == track_id,
            TrackStem.model_name == "htdemucs",
            TrackStem.stem_name == "vocals",
        )
    )
    if not track.stems_cached or vocals_row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cached vocals.flac stem is required; run Separate Stems first.",
        )

    active_job = db.scalar(
        select(Job).where(
            Job.track_id == track_id,
            Job.job_type == "transcribe_lyrics",
            Job.status.in_(("pending", "running")),
        )
    )
    if active_job is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Lyrics transcription job {active_job.id} is already {active_job.status}",
        )

    req_lang = body.language if body is not None else "auto"
    req_model = body.model if body is not None else "large-v3-turbo"
    job = Job(
        id=uuid.uuid4(),
        job_type="transcribe_lyrics",
        track_id=track_id,
        status="pending",
        stage=JobStage.QUEUED,
        progress_pct=0,
    )
    db.add(job)
    db.commit()

    _enqueue_lyrics_job(settings, job.id, req_lang, req_model)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={"track_id": str(track_id), "job_id": str(job.id), "status": "pending"},
    )


@router.post("/{track_id}/lyrics/fetch")
def fetch_official_lyrics(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    meta = dna.get("metadata") or {}
    duration_sec = float(dna["duration_sec"]) if dna.get("duration_sec") else None
    result = fetch_lrclib_synced_lyrics(
        title=meta.get("title") or track.title,
        artist=meta.get("artist") or track.artist,
        duration_sec=duration_sec,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No synced lyrics found on LRCLIB for this track; try Transcribe (Whisper).",
        )

    lyrics_payload = {
        "version": "lrclib-v1",
        "source": "lrclib",
        "model": "lrclib",
        "requested_language": "auto",
        "detected_language": "auto",
        "language_probability": 1.0,
        "low_confidence": False,
        "sync_offset_sec": 0.0,
        "cues": result["cues"],
    }
    sources_holder: dict[str, Any] = {}

    def _merge_official_lyrics(fresh_dna: dict[str, Any]) -> None:
        sources_holder["sources"] = save_lyrics_source(
            fresh_dna, "official", lyrics_payload, make_active=True
        )

    update_song_dna(db, track_id, _merge_official_lyrics)
    return {
        "source": "lrclib",
        "active_source": "official",
        "lyrics": lyrics_payload,
        "lyrics_sources": sources_holder.get("sources", {}),
    }


@router.post("/{track_id}/lyrics/import")
def import_custom_lrc_lyrics(
    track_id: UUID,
    body: LyricsImportRequest,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    duration_sec = float(dna["duration_sec"]) if dna.get("duration_sec") else None
    cues, source_tag = parse_lyrics_text_to_cues(body.lrc_text, duration_sec=duration_sec)
    if not cues:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="No valid [mm:ss] LRC or SRT timestamped lines found.",
        )

    lyrics_payload = {
        "version": "imported-v1" if source_tag == "imported_srt" else "imported-lrc-v1",
        "source": source_tag,
        "model": "manual",
        "requested_language": "auto",
        "detected_language": "auto",
        "language_probability": 1.0,
        "low_confidence": False,
        "sync_offset_sec": 0.0,
        "cues": cues,
    }
    sources = save_lyrics_source(dna, "official", lyrics_payload, make_active=True)
    track.song_dna = dna
    flag_modified(track, "song_dna")
    db.commit()
    return {
        "source": source_tag,
        "active_source": "official",
        "lyrics": lyrics_payload,
        "lyrics_sources": sources,
    }


@router.patch("/{track_id}/lyrics/source")
def select_lyrics_source(
    track_id: UUID,
    body: LyricsSourceSelectRequest,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    sources, _ = get_lyrics_sources(dna)
    dna["lyrics_sources"] = sources
    dna["lyrics_active_source"] = body.source
    if body.source in sources:
        dna["lyrics"] = sources[body.source]
    track.song_dna = dna
    flag_modified(track, "song_dna")
    db.commit()
    return {
        "active_source": body.source,
        "lyrics": sources.get(body.source),
        "lyrics_sources": sources,
    }


@router.patch("/{track_id}/lyrics/offset")
def update_lyrics_offset(
    track_id: UUID,
    body: LyricsOffsetRequest,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    sources, active_source = get_lyrics_sources(dna)
    target_source = body.source or active_source
    lyrics = dict(sources.get(target_source) or dna.get("lyrics") or {})
    if not lyrics.get("cues"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No synced lyrics found for this track.",
        )

    clamped = round(max(-10.0, min(10.0, float(body.sync_offset_sec))), 2)
    lyrics["sync_offset_sec"] = clamped
    save_lyrics_source(
        dna, target_source, lyrics, make_active=(target_source == active_source)
    )
    track.song_dna = dna
    flag_modified(track, "song_dna")
    db.commit()
    return {"sync_offset_sec": clamped, "active_source": active_source, "lyrics": lyrics}


@router.post("/{track_id}/lyrics/romanize")
def romanize_track_lyrics(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    force: Annotated[bool, Query()] = False,
    source: Annotated[Literal["official", "wc"] | None, Query()] = None,
    target: Annotated[Literal["all", "hinglish", "english"], Query()] = "all",
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    sources, active_source = get_lyrics_sources(dna)
    target_source = source or active_source
    lyrics = dict(sources.get(target_source) or ({} if source else (dna.get("lyrics") or {})))
    cues = list(lyrics.get("cues") or [])
    if not cues:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No transcribed lyrics found; run Transcribe Lyrics or Fetch Official first.",
        )

    detected_language = str(lyrics.get("detected_language") or "auto")
    pending_cues = (
        cues if force else [c for c in cues if _needs_romanize(c, detected_language, target=target)]
    )
    if not pending_cues:
        return {
            "cached": True,
            "status": "ok",
            "source": target_source,
            "translated_count": len(cues),
            "untranslated_count": 0,
            "lyrics": lyrics,
        }

    if not settings.groq_api_key.strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="GROQ_API_KEY is not configured for AI romanization/translation.",
        )

    try:
        updated_subset = romanize_and_translate_cues(
            cues=pending_cues,
            detected_language=detected_language,
            settings=settings,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Groq romanization failed: {exc}",
        ) from exc

    untranslated_count = sum(
        1 for c in updated_subset if _needs_romanize(c, detected_language, target=target)
    )
    translated_count = len(updated_subset) - untranslated_count
    rom_status = (
        "ok"
        if untranslated_count == 0
        else ("failed" if translated_count == 0 else "partial")
    )

    updated_by_id = {int(c["id"]): c for c in updated_subset}
    result_holder: dict[str, Any] = {}

    def _merge_romanized_lyrics(fresh_dna: dict[str, Any]) -> None:
        fresh_sources, fresh_active = get_lyrics_sources(fresh_dna)
        fresh_lyrics = dict(
            fresh_sources.get(target_source)
            or ({} if source else (fresh_dna.get("lyrics") or {}))
        )
        fresh_cues = list(fresh_lyrics.get("cues") or cues)
        fresh_lyrics["cues"] = [updated_by_id.get(int(c["id"]), c) for c in fresh_cues]
        save_lyrics_source(
            fresh_dna, target_source, fresh_lyrics, make_active=(target_source == fresh_active)
        )
        result_holder["lyrics"] = fresh_lyrics

    update_song_dna(db, track_id, _merge_romanized_lyrics)
    return {
        "cached": False,
        "status": rom_status,
        "source": target_source,
        "translated_count": translated_count,
        "untranslated_count": untranslated_count,
        "lyrics": result_holder.get("lyrics", lyrics),
    }


@router.get("/{track_id}/lyrics/export")
def export_track_lyrics(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    format: Annotated[Literal["lrc", "srt"], Query()] = "lrc",
    tempo_ratio: Annotated[float, Query(gt=0.25, le=2.5)] = 1.0,
    mode: Annotated[Literal["original", "romanized", "english"], Query()] = "original",
    source: Annotated[Literal["official", "wc"] | None, Query()] = None,
) -> Response:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    sources, active_source = get_lyrics_sources(dna)
    target_source = source or active_source
    lyrics = sources.get(target_source) or ({} if source else (dna.get("lyrics") or {}))
    cues = list(lyrics.get("cues") or [])
    if not cues:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No transcribed lyrics available to export.",
        )

    sync_offset = float(lyrics.get("sync_offset_sec") or 0.0)
    content = (
        format_srt(cues, tempo_ratio=tempo_ratio, mode=mode, sync_offset_sec=sync_offset)
        if format == "srt"
        else format_lrc(cues, tempo_ratio=tempo_ratio, mode=mode, sync_offset_sec=sync_offset)
    )
    filename = f"{track.title}_lyrics.{format}"
    ascii_fallback = filename.encode("ascii", "ignore").decode("ascii") or f"lyrics.{format}"
    encoded = quote(filename)
    return Response(
        content=content,
        media_type="text/plain; charset=utf-8",
        headers={
            "Content-Disposition": (
                f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded}'
            )
        },
    )


@router.get("/{track_id}/itunes-candidates")
def get_itunes_candidates(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    q: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    dna = dict(track.song_dna or {})
    duration_sec = float(dna["duration_sec"]) if dna.get("duration_sec") else None
    search_query = (q or "").strip() or clean_itunes_query(track.title, track.artist)
    candidates = search_itunes_candidates(
        search_query,
        ref_title=track.title,
        ref_artist=track.artist,
        duration_sec=duration_sec,
        limit=5,
    )
    return {"query": search_query, "candidates": candidates}


@router.post("/{track_id}/enrich")
def enrich_track_endpoint(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    body: EnrichTrackRequest | None = None,
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    req = body or EnrichTrackRequest()
    storage = _get_storage(settings)
    matched, message = enrich_track_metadata(
        db,
        track,
        storage,
        force=req.force,
        query=req.query,
        itunes_track_id=req.itunes_track_id,
    )
    return {
        "track": TrackRead.model_validate(track),
        "matched": matched,
        "message": message,
    }
