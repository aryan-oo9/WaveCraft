from __future__ import annotations

import subprocess
import tempfile
import uuid
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID

import redis
from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import JSONResponse, StreamingResponse
from rq import Queue
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.ai.cache import parse_prompt_with_cache
from app.api.routes.system import discover_ambience_items
from app.api.streaming import build_audio_range_response
from app.audio.adaptive import resolve_remix_plan
from app.audio.cache import compute_render_hash
from app.audio.render import ENGINE_VERSION
from app.core.config import Settings, get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Preset, Remix, Render, Track
from app.db.session import get_db
from app.schemas.intent import Intent
from app.schemas.remix import RemixPlan
from app.schemas.remix_api import (
    PlanCreateRequest,
    PlanCreateResponse,
    RagExampleOut,
    RemixCreateRequest,
    RemixCreateResponse,
    RemixRead,
    RemixRenameRequest,
)

router = APIRouter(prefix="/api", tags=["remixes"])


def _get_storage(settings: Settings) -> LocalDiskStorage:
    return LocalDiskStorage(settings.storage_path)


def _enqueue_render_job(settings: Settings, job_id: UUID) -> None:
    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("cpu", connection=conn)
    queue.enqueue("app.workers.tasks.render_remix_job", str(job_id), job_timeout=900)


@router.post("/tracks/{track_id}/plans", response_model=PlanCreateResponse)
def create_plan(
    track_id: UUID,
    body: PlanCreateRequest,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PlanCreateResponse:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    if body.prompt is not None:
        available_ambience = [item["name"] for item in discover_ambience_items(settings)]
        parse_res, is_cached = parse_prompt_with_cache(
            prompt=body.prompt,
            db=db,
            available_ambience=available_ambience,
            settings=settings,
        )
        plan, traces = resolve_remix_plan(parse_res.intent, track.song_dna)
        return PlanCreateResponse(
            remix_plan=plan,
            intent=parse_res.intent,
            rule_traces=traces,
            provider=parse_res.provider,
            cached=is_cached,
            fallback_reason=parse_res.fallback_reason,
            rag_examples=[
                RagExampleOut(
                    prompt_text=ex["prompt_text"],
                    language=ex["language"],
                    similarity=ex["similarity"],
                )
                for ex in parse_res.rag_examples
            ],
            warnings=parse_res.warnings,
            latency_ms=round(parse_res.latency_ms),
        )

    if body.preset_id is not None:
        preset = db.get(Preset, body.preset_id)
        if preset is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preset not found")
        if preset.kind == "fixed" and preset.remix_plan is not None:
            fixed_plan = RemixPlan.model_validate(preset.remix_plan)
            return PlanCreateResponse(
                remix_plan=fixed_plan,
                intent=None,
                rule_traces=[f"fixed preset: {preset.name}"],
            )
        if preset.intent is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Preset has no intent payload for adaptive planning",
            )
        intent = Intent.model_validate(preset.intent)
        if body.spatial_mode is not None:
            intent = intent.model_copy(
                update={
                    "spatial_mode": body.spatial_mode,
                    "spatial_8d": body.spatial_mode == "8d",
                }
            )
        elif body.spatial_8d is not None:
            intent = intent.model_copy(
                update={
                    "spatial_8d": body.spatial_8d,
                    "spatial_mode": "8d" if body.spatial_8d else "off",
                }
            )
    else:
        assert body.intent is not None
        intent = body.intent

    plan, traces = resolve_remix_plan(intent, track.song_dna)
    return PlanCreateResponse(remix_plan=plan, intent=intent, rule_traces=traces)


@router.post("/tracks/{track_id}/remixes", status_code=status.HTTP_202_ACCEPTED)
def create_remix(
    track_id: UUID,
    body: RemixCreateRequest,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> JSONResponse:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    storage = _get_storage(settings)
    dna = track.song_dna or {}
    track_bpm = float(dna["bpm"]) if dna.get("bpm") else None
    beat_times = dna.get("beat_times") or []
    beat_offset_sec = float(beat_times[0]) if beat_times else 0.0
    stems_used = (not body.remix_plan.stems.is_unity()) or (
        body.remix_plan.spatial_8d.effective_mode in {"4d", "8d"} and track.stems_cached
    )
    render_hash = compute_render_hash(
        track_content_hash=track.content_hash,
        plan=body.remix_plan,
        engine_version=ENGINE_VERSION,
        assets_root=settings.assets_path,
        preview=body.preview,
        bpm=track_bpm,
        beat_offset_sec=beat_offset_sec,
        stems_used=stems_used,
        segments=dna.get("segments"),
    )

    existing_render = db.scalar(select(Render).where(Render.render_hash == render_hash))

    # Cache hit: completed render + output file present on disk
    if (
        existing_render is not None
        and existing_render.status == "completed"
        and existing_render.output_file_key
        and storage.exists(existing_render.output_file_key)
    ):
        remix = Remix(
            id=uuid.uuid4(),
            track_id=track_id,
            render_id=existing_render.id,
            mode=body.mode,
            prompt_text=body.prompt_text,
            intent=body.intent,
            rule_traces=body.rule_traces,
        )
        db.add(remix)
        db.commit()
        resp = RemixCreateResponse(
            remix_id=remix.id,
            render_id=existing_render.id,
            job_id=None,
            cache_hit=True,
            status="completed",
            render_hash=render_hash,
            preview=body.preview,
        )
        return JSONResponse(status_code=status.HTTP_200_OK, content=resp.model_dump(mode="json"))

    # In-flight render: attach a Remix pointing to it and return existing active job
    if existing_render is not None and existing_render.status in {"queued", "processing"}:
        active_job = db.scalar(
            select(Job)
            .where(Job.render_id == existing_render.id, Job.status.in_(("pending", "running")))
            .order_by(Job.created_at.desc())
        )
        remix = Remix(
            id=uuid.uuid4(),
            track_id=track_id,
            render_id=existing_render.id,
            mode=body.mode,
            prompt_text=body.prompt_text,
            intent=body.intent,
            rule_traces=body.rule_traces,
        )
        db.add(remix)
        db.commit()
        resp = RemixCreateResponse(
            remix_id=remix.id,
            render_id=existing_render.id,
            job_id=active_job.id if active_job else None,
            cache_hit=False,
            status=existing_render.status,
            render_hash=render_hash,
            preview=body.preview,
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED, content=resp.model_dump(mode="json")
        )

    plan_dict = body.remix_plan.model_dump(mode="json")
    if existing_render is not None:
        # Retry of previously failed (or missing-file) render: reset row cleanly
        render = existing_render
        render.track_id = track_id
        render.remix_plan = plan_dict
        render.engine_version = ENGINE_VERSION
        render.status = "queued"
        render.output_file_key = None
        render.error_message = None
    else:
        render = Render(
            id=uuid.uuid4(),
            track_id=track_id,
            render_hash=render_hash,
            remix_plan=plan_dict,
            engine_version=ENGINE_VERSION,
            status="queued",
        )
        db.add(render)
        db.flush()

    remix = Remix(
        id=uuid.uuid4(),
        track_id=track_id,
        render_id=render.id,
        mode=body.mode,
        prompt_text=body.prompt_text,
        intent=body.intent,
        rule_traces=body.rule_traces,
    )
    job = Job(
        id=uuid.uuid4(),
        job_type="render",
        track_id=track_id,
        render_id=render.id,
        status="pending",
        stage=JobStage.QUEUED,
        progress_pct=0,
        stage_timings={"preview": body.preview} if body.preview else None,
    )
    db.add(remix)
    db.add(job)
    db.commit()

    _enqueue_render_job(settings, job.id)
    resp = RemixCreateResponse(
        remix_id=remix.id,
        render_id=render.id,
        job_id=job.id,
        cache_hit=False,
        status="queued",
        render_hash=render_hash,
        preview=body.preview,
    )
    return JSONResponse(status_code=status.HTTP_202_ACCEPTED, content=resp.model_dump(mode="json"))


@router.get("/tracks/{track_id}/remixes", response_model=list[RemixRead])
def list_track_remixes(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
) -> list[Remix]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")
    return list(
        db.scalars(
            select(Remix)
            .options(selectinload(Remix.render))
            .where(Remix.track_id == track_id)
            .order_by(Remix.created_at.desc())
        ).all()
    )


@router.get("/remixes/{remix_id}", response_model=RemixRead)
def get_remix(remix_id: UUID, db: Annotated[Session, Depends(get_db)]) -> Remix:
    remix = db.scalar(
        select(Remix).options(selectinload(Remix.render)).where(Remix.id == remix_id)
    )
    if remix is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Remix not found")
    return remix


@router.patch("/remixes/{remix_id}", response_model=RemixRead)
def rename_remix(
    remix_id: UUID,
    body: RemixRenameRequest,
    db: Annotated[Session, Depends(get_db)],
) -> Remix:
    remix = db.scalar(
        select(Remix).options(selectinload(Remix.render)).where(Remix.id == remix_id)
    )
    if remix is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Remix not found")
    next_intent = dict(remix.intent or {})
    next_intent["custom_name"] = body.name
    remix.intent = next_intent
    db.commit()
    db.refresh(remix)
    return remix


@router.delete("/remixes/{remix_id}")
def delete_remix(
    remix_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict:
    remix = db.scalar(
        select(Remix).options(selectinload(Remix.render)).where(Remix.id == remix_id)
    )
    if remix is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Remix not found")

    render = remix.render
    other_refs = db.scalars(
        select(Remix).where(Remix.render_id == render.id, Remix.id != remix_id)
    ).all()
    if not other_refs:
        active_job = db.scalar(
            select(Job).where(
                Job.render_id == render.id,
                Job.status.in_(("pending", "running")),
            )
        )
        if active_job is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot delete remix while render job {active_job.id} is active",
            )

    db.delete(remix)
    db.flush()

    if not other_refs:
        output_key = render.output_file_key
        db.delete(render)
        db.commit()
        if output_key:
            _get_storage(settings).delete(output_key)
    else:
        db.commit()

    return {"deleted": True, "remix_id": str(remix_id)}


@router.get("/remixes/{remix_id}/audio")
def stream_remix_audio(
    remix_id: UUID,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    range_header: Annotated[str | None, Header(alias="Range")] = None,
    format: Annotated[Literal["flac", "wav", "mp3"] | None, Query()] = None,
    bitrate: Annotated[Literal["192k", "320k"], Query()] = "320k",
    download: Annotated[bool, Query()] = False,
) -> StreamingResponse:
    remix = db.scalar(
        select(Remix)
        .options(selectinload(Remix.render), selectinload(Remix.track))
        .where(Remix.id == remix_id)
    )
    if remix is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Remix not found")

    render = remix.render
    if render.status != "completed" or not render.output_file_key:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Remix audio is not ready (status={render.status})",
        )

    storage = _get_storage(settings)
    flac_path = storage.resolve_key(render.output_file_key)
    if not flac_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Rendered audio file missing"
        )

    base_title = remix.track.title if remix.track else f"remix_{remix_id}"
    if format in {"mp3", "wav"}:
        ext = f".{format}"
        with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as tmp:
            out_path = Path(tmp.name)
        codec_args = (
            ["-c:a", "libmp3lame", "-b:a", bitrate]
            if format == "mp3"
            else ["-c:a", "pcm_s24le"]
        )
        try:
            subprocess.run(
                [
                    "ffmpeg",
                    "-y",
                    "-v",
                    "error",
                    "-i",
                    str(flac_path),
                    "-vn",
                    *codec_args,
                    str(out_path),
                ],
                check=True,
                encoding="utf-8",
                errors="replace",
            )
        except Exception as exc:
            out_path.unlink(missing_ok=True)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to encode {format.upper()}: {exc}",
            ) from exc

        return build_audio_range_response(
            file_path=out_path,
            download_filename=f"{base_title}_remix{ext}",
            range_header=range_header,
            download=download,
            cleanup_path=out_path,
        )

    return build_audio_range_response(
        file_path=flac_path,
        download_filename=f"{base_title}_remix.flac",
        range_header=range_header,
        download=download,
    )
