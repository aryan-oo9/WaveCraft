from __future__ import annotations

import hashlib
import mimetypes
import tempfile
import uuid
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated, Any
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
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse, StreamingResponse
from rq import Queue
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.audio.analysis import probe_audio_duration_sec
from app.core.config import Settings, get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Track, TrackStem
from app.db.session import get_db
from app.schemas.tracks import SeparateStemsResponse, TrackRead, TrackUploadResponse

router = APIRouter(prefix="/api/tracks", tags=["tracks"])

ALLOWED_EXTENSIONS = {".mp3", ".wav", ".flac", ".m4a", ".opus", ".ogg"}
MAX_UPLOAD_BYTES = 100 * 1024 * 1024
MAX_DURATION_SEC = 12 * 60.0
CHUNK_SIZE = 64 * 1024

MIME_MAP = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".opus": "audio/opus",
    ".ogg": "audio/ogg",
}


def _get_storage(settings: Settings) -> LocalDiskStorage:
    return LocalDiskStorage(settings.storage_path)


def _enqueue_analyze_job(settings: Settings, job_id: UUID) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("cpu", connection=conn)
    queue.enqueue("app.workers.tasks.analyze_track_job", str(job_id), job_timeout=600)


def _enqueue_separate_stems_job(settings: Settings, job_id: UUID) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("gpu", connection=conn)
    queue.enqueue("app.workers.tasks.separate_stems_job", str(job_id), job_timeout=900)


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
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unsupported audio format {ext!r}. Allowed: {sorted(ALLOWED_EXTENSIONS)}",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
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
    except Exception as exc:
        tmp_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Could not decode audio file: {exc}",
        ) from exc
    finally:
        tmp_path.unlink(missing_ok=True)

    if duration_sec > MAX_DURATION_SEC:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=(
                f"Track duration {duration_sec:.1f}s exceeds 12 minute "
                f"({MAX_DURATION_SEC:.0f}s) cap"
            ),
        )

    track_id = uuid.uuid4()
    storage = _get_storage(settings)
    file_key = storage.track_original_key(track_id, ext)
    storage.save_bytes(file_key, raw_bytes)

    clean_title = (title or Path(original_name).stem or "Untitled").strip()[:255]
    clean_artist = artist.strip()[:255] if artist else None

    track = Track(
        id=track_id,
        title=clean_title,
        artist=clean_artist,
        source_type="upload",
        status="analyzing",
        file_key=file_key,
        file_size_bytes=len(raw_bytes),
        content_hash=content_hash,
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


def _parse_range_header(range_header: str, total_size: int) -> tuple[int, int]:
    if not range_header.startswith("bytes="):
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Invalid Range unit",
        )
    spec = range_header[6:].strip()
    if "," in spec or "-" not in spec:
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Unsupported Range header",
        )
    start_str, end_str = spec.split("-", 1)
    if not start_str and not end_str:
        raise HTTPException(
            status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
            detail="Empty Range bounds",
        )
    if start_str == "":
        suffix_len = int(end_str)
        if suffix_len <= 0:
            raise HTTPException(status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE)
        start = max(0, total_size - suffix_len)
        end = total_size - 1
    else:
        start = int(start_str)
        end = int(end_str) if end_str else total_size - 1
        if start < 0 or start >= total_size or end < start:
            raise HTTPException(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                detail="Requested range not satisfiable",
                headers={"Content-Range": f"bytes */{total_size}"},
            )
        end = min(end, total_size - 1)
    return start, end


def _iter_file_slice(path: Path, start: int, end: int) -> Iterator[bytes]:
    remaining = end - start + 1
    with path.open("rb") as f:
        f.seek(start)
        while remaining > 0:
            chunk = f.read(min(CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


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

    total_size = file_path.stat().st_size
    ext = file_path.suffix.lower()
    media_type = (
        MIME_MAP.get(ext)
        or mimetypes.guess_type(file_path.name)[0]
        or "application/octet-stream"
    )

    safe_download_name = f"{track.title}{ext}"
    disposition_type = "attachment" if download else "inline"
    headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": f"{disposition_type}; filename*=UTF-8''{quote(safe_download_name)}",
    }

    if range_header is not None:
        start, end = _parse_range_header(range_header, total_size)
        content_length = end - start + 1
        headers["Content-Range"] = f"bytes {start}-{end}/{total_size}"
        headers["Content-Length"] = str(content_length)
        return StreamingResponse(
            _iter_file_slice(file_path, start, end),
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            media_type=media_type,
            headers=headers,
        )

    headers["Content-Length"] = str(total_size)
    return StreamingResponse(
        _iter_file_slice(file_path, 0, total_size - 1),
        status_code=status.HTTP_200_OK,
        media_type=media_type,
        headers=headers,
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
    stem_keys = [
        s.file_key
        for s in db.scalars(select(TrackStem).where(TrackStem.track_id == track_id)).all()
    ]
    db.delete(track)
    db.commit()

    storage = _get_storage(settings)
    storage.delete(file_key)
    for stem_key in stem_keys:
        storage.delete(stem_key)
    return {"deleted": True, "track_id": str(track_id)}
