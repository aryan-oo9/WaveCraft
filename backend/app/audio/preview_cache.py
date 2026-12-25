from __future__ import annotations

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.storage import LocalDiskStorage, StorageBackend
from app.db.models import Job, Remix, Render
from app.db.session import SessionLocal

logger = logging.getLogger("wavecraft.audio.preview_cache")

MAX_PREVIEW_CLIPS = 25
PREVIEW_TTL_DAYS = 7


def prune_preview_cache(
    db: Session,
    storage: StorageBackend,
    *,
    max_clips: int = MAX_PREVIEW_CLIPS,
    ttl_days: int = PREVIEW_TTL_DAYS,
    now: datetime | None = None,
) -> int:
    """Evict excess or expired preview-only Render rows and their .flac files.

    Full remixes (any Render with a non-preview job, or without a preview job)
    are never touched.
    """
    current_time = now or datetime.now(UTC)
    cutoff = current_time - timedelta(days=ttl_days)

    renders = list(
        db.scalars(
            select(Render)
            .where(Render.status == "completed")
            .order_by(Render.created_at.desc())
        ).all()
    )
    if not renders:
        return 0

    render_ids = [r.id for r in renders]
    jobs = list(
        db.scalars(
            select(Job).where(Job.render_id.in_(render_ids), Job.job_type == "render")
        ).all()
    )

    jobs_by_render: dict[object, list[Job]] = {}
    for job in jobs:
        if job.render_id is not None:
            jobs_by_render.setdefault(job.render_id, []).append(job)

    preview_renders: list[Render] = []
    for render in renders:
        r_jobs = jobs_by_render.get(render.id, [])
        if not r_jobs:
            continue
        has_preview = any(
            isinstance(j.stage_timings, dict) and j.stage_timings.get("preview") is True
            for j in r_jobs
        )
        has_full = any(
            not (isinstance(j.stage_timings, dict) and j.stage_timings.get("preview") is True)
            for j in r_jobs
        )
        if has_preview and not has_full:
            preview_renders.append(render)

    evict_ids = []
    for idx, render in enumerate(preview_renders):
        created_at = render.created_at
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=UTC)
        expired = created_at < cutoff
        over_cap = idx >= max_clips
        if not expired and not over_cap:
            continue

        if render.output_file_key:
            try:
                storage.delete(render.output_file_key)
            except Exception:
                logger.warning(
                    "Failed to delete preview file %s",
                    render.output_file_key,
                    exc_info=True,
                )
        evict_ids.append(render.id)

    if evict_ids:
        db.execute(update(Job).where(Job.render_id.in_(evict_ids)).values(render_id=None))
        db.execute(delete(Remix).where(Remix.render_id.in_(evict_ids)))
        db.execute(delete(Render).where(Render.id.in_(evict_ids)))
        db.commit()
    return len(evict_ids)


def prune_preview_cache_safe(settings: Settings) -> int:
    """Best-effort wrapper around prune_preview_cache that never raises."""
    try:
        storage = LocalDiskStorage(settings.storage_path)
        with SessionLocal() as db:
            evicted = prune_preview_cache(db, storage)
            if evicted:
                logger.info("Pruned %d stale/excess preview clip(s)", evicted)
            return evicted
    except Exception:
        logger.warning("Preview cache prune failed", exc_info=True)
        return 0
