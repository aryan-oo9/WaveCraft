from __future__ import annotations

import mimetypes
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import quote

from fastapi import HTTPException, status
from fastapi.responses import StreamingResponse
from starlette.background import BackgroundTask

CHUNK_SIZE = 64 * 1024

MIME_MAP = {
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".opus": "audio/opus",
    ".ogg": "audio/ogg",
}


def parse_range_header(range_header: str, total_size: int) -> tuple[int, int]:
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


def iter_file_slice(path: Path, start: int, end: int) -> Iterator[bytes]:
    remaining = end - start + 1
    with path.open("rb") as f:
        f.seek(start)
        while remaining > 0:
            chunk = f.read(min(CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def build_audio_range_response(
    file_path: Path,
    download_filename: str,
    range_header: str | None = None,
    download: bool = False,
    cleanup_path: Path | None = None,
) -> StreamingResponse:
    total_size = file_path.stat().st_size
    ext = file_path.suffix.lower()
    media_type = (
        MIME_MAP.get(ext)
        or mimetypes.guess_type(file_path.name)[0]
        or "application/octet-stream"
    )
    disposition_type = "attachment" if download else "inline"
    headers: dict[str, str] = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": f"{disposition_type}; filename*=UTF-8''{quote(download_filename)}",
    }
    background = (
        BackgroundTask(lambda p: p.unlink(missing_ok=True), cleanup_path)
        if cleanup_path
        else None
    )

    if range_header is not None:
        start, end = parse_range_header(range_header, total_size)
        content_length = end - start + 1
        headers["Content-Range"] = f"bytes {start}-{end}/{total_size}"
        headers["Content-Length"] = str(content_length)
        return StreamingResponse(
            iter_file_slice(file_path, start, end),
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            media_type=media_type,
            headers=headers,
            background=background,
        )

    headers["Content-Length"] = str(total_size)
    return StreamingResponse(
        iter_file_slice(file_path, 0, total_size - 1),
        status_code=status.HTTP_200_OK,
        media_type=media_type,
        headers=headers,
        background=background,
    )
