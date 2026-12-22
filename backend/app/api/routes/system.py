from __future__ import annotations

import json
import shutil
import subprocess
import uuid
from typing import Annotated, Any

import redis
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.models import Preset
from app.db.session import get_db
from app.schemas.remix_api import PresetCreateRequest, PresetRead

router = APIRouter(prefix="/api", tags=["system"])

AMBIENCE_EXTENSIONS = {".flac", ".wav"}
GPU_HEARTBEAT_KEY = "wavecraft:worker:gpu:heartbeat"


def _check_ffmpeg() -> dict[str, Any]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        return {"ok": False, "version": None, "error": "ffmpeg not found on PATH"}
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=5,
            check=True,
        )
        first_line = proc.stdout.splitlines()[0] if proc.stdout else "unknown"
        return {"ok": True, "version": first_line}
    except Exception as exc:
        return {"ok": False, "version": None, "error": str(exc)}


@router.get("/health")
def health_check(
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> JSONResponse:
    postgres_ok = False
    pgvector_ok = False
    postgres_error: str | None = None

    try:
        db.execute(text("SELECT 1"))
        postgres_ok = True
        ext_row = db.execute(
            text("SELECT 1 FROM pg_extension WHERE extname = 'vector'")
        ).scalar()
        pgvector_ok = ext_row == 1
    except Exception as exc:
        postgres_error = str(exc)

    redis_ok = False
    redis_error: str | None = None
    gpu_heartbeat: dict[str, Any] | None = None
    try:
        client = redis.Redis.from_url(settings.redis_url, decode_responses=True, socket_timeout=2)
        redis_ok = bool(client.ping())
        raw_hb = client.get(GPU_HEARTBEAT_KEY)
        if raw_hb:
            try:
                gpu_heartbeat = json.loads(raw_hb)
            except json.JSONDecodeError:
                gpu_heartbeat = {"raw": raw_hb}
    except Exception as exc:
        redis_error = str(exc)

    ffmpeg_info = _check_ffmpeg()
    all_ok = postgres_ok and pgvector_ok and redis_ok and bool(ffmpeg_info["ok"])

    payload = {
        "status": "ok" if all_ok else "degraded",
        "version": settings.app_version,
        "checks": {
            "postgres": {"ok": postgres_ok, "error": postgres_error},
            "pgvector": {"ok": pgvector_ok},
            "redis": {"ok": redis_ok, "error": redis_error},
            "ffmpeg": ffmpeg_info,
        },
        "gpu_worker": gpu_heartbeat,
    }
    http_code = status.HTTP_200_OK if all_ok else status.HTTP_503_SERVICE_UNAVAILABLE
    return JSONResponse(status_code=http_code, content=payload)


def discover_ambience_items(settings: Settings) -> list[dict[str, Any]]:
    ambience_dir = settings.assets_path / "ambience"
    if not ambience_dir.exists():
        return []
    return [
        {
            "name": path.stem,
            "filename": path.name,
            "size_bytes": path.stat().st_size,
        }
        for path in sorted(ambience_dir.iterdir(), key=lambda p: p.name.lower())
        if path.is_file() and path.suffix.lower() in AMBIENCE_EXTENSIONS
    ]


@router.get("/ambience")
def list_ambience(settings: Annotated[Settings, Depends(get_settings)]) -> dict[str, Any]:
    return {"items": discover_ambience_items(settings)}


@router.get("/presets", response_model=list[PresetRead])
def list_presets(db: Annotated[Session, Depends(get_db)]) -> list[Preset]:
    return list(
        db.scalars(
            select(Preset).order_by(Preset.is_system.desc(), Preset.name.asc())
        ).all()
    )


@router.post("/presets", response_model=PresetRead, status_code=status.HTTP_201_CREATED)
def create_preset(
    body: PresetCreateRequest,
    db: Annotated[Session, Depends(get_db)],
) -> Preset:
    existing = db.scalar(select(Preset).where(Preset.name == body.name.strip()))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Preset named {body.name!r} already exists",
        )
    preset = Preset(
        id=uuid.uuid4(),
        name=body.name.strip(),
        description=body.description.strip() or f"Custom {body.kind} preset",
        kind=body.kind,
        is_system=False,
        intent=body.intent.model_dump(mode="json") if body.intent is not None else None,
        remix_plan=body.remix_plan.model_dump(mode="json") if body.remix_plan is not None else None,
    )
    db.add(preset)
    db.commit()
    db.refresh(preset)
    return preset


@router.delete("/presets/{preset_id}")
def delete_preset(
    preset_id: uuid.UUID,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    preset = db.get(Preset, preset_id)
    if preset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preset not found")
    if preset.is_system:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="System presets cannot be deleted",
        )
    db.delete(preset)
    db.commit()
    return {"deleted": True, "preset_id": str(preset_id)}
