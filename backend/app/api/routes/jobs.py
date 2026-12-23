from __future__ import annotations

import asyncio
import json
import time
from collections.abc import AsyncIterator
from typing import Annotated
from uuid import UUID

import redis.asyncio as aioredis
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.db.models import Job, JobStage
from app.db.session import SessionLocal, get_db
from app.schemas.jobs import JobRead

router = APIRouter(prefix="/api/jobs", tags=["jobs"])

TERMINAL_STATUSES = {"completed", "failed", "cancelled"}
HEARTBEAT_INTERVAL_SEC = 15.0


def _snapshot_payload(job: Job) -> dict:
    return {
        "job_id": str(job.id),
        "track_id": str(job.track_id),
        "job_type": job.job_type,
        "status": job.status,
        "stage": job.stage.value if isinstance(job.stage, JobStage) else str(job.stage),
        "progress_pct": job.progress_pct,
        "stage_timings": job.stage_timings,
        "error_message": job.error_message,
    }


@router.get("/{job_id}", response_model=JobRead)
def get_job(job_id: UUID, db: Annotated[Session, Depends(get_db)]) -> Job:
    job = db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    return job


@router.post("/{job_id}/cancel", response_model=JobRead)
def cancel_job(job_id: UUID, db: Annotated[Session, Depends(get_db)]) -> Job:
    job = db.get(Job, job_id)
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
    if job.status not in TERMINAL_STATUSES:
        job.cancel_requested = True
        db.commit()
        db.refresh(job)
    return job


@router.get("/{job_id}/events")
async def stream_job_events(
    job_id: UUID,
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> StreamingResponse:
    channel = f"job:{job_id}:events"
    client = aioredis.from_url(settings.redis_url, decode_responses=True)
    pubsub = client.pubsub()
    # Subscribe BEFORE reading DB snapshot so no live events are missed
    await pubsub.subscribe(channel)

    try:
        with SessionLocal() as db:
            job = db.get(Job, job_id)
            if job is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Job not found")
            snapshot = _snapshot_payload(job)
    except Exception:
        await pubsub.unsubscribe(channel)
        await pubsub.aclose()
        await client.aclose()
        raise

    async def event_generator() -> AsyncIterator[str]:
        last_heartbeat = time.monotonic()
        try:
            yield f"event: job\ndata: {json.dumps(snapshot)}\n\n"
            if snapshot["status"] in TERMINAL_STATUSES:
                return

            while True:
                if await request.is_disconnected():
                    break
                msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
                if msg is not None and msg.get("type") == "message":
                    raw_data = msg["data"]
                    yield f"event: job\ndata: {raw_data}\n\n"
                    try:
                        parsed = json.loads(raw_data)
                        if parsed.get("status") in TERMINAL_STATUSES:
                            break
                    except json.JSONDecodeError:
                        pass
                else:
                    now = time.monotonic()
                    if now - last_heartbeat >= HEARTBEAT_INTERVAL_SEC:
                        with SessionLocal() as hb_db:
                            hb_job = hb_db.get(Job, job_id)
                            hb_snap = _snapshot_payload(hb_job) if hb_job is not None else None
                        if hb_snap is not None and hb_snap["status"] in TERMINAL_STATUSES:
                            yield f"event: job\ndata: {json.dumps(hb_snap)}\n\n"
                            break
                        yield ": heartbeat\n\n"
                        last_heartbeat = now
                    await asyncio.sleep(0.05)
        finally:
            await pubsub.unsubscribe(channel)
            await pubsub.aclose()
            await client.aclose()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
