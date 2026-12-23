from __future__ import annotations

import logging
from datetime import UTC, datetime

import redis
from rq import Queue, SimpleWorker
from rq.timeouts import TimerDeathPenalty
from sqlalchemy import select

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.models import Job, JobStage, Render, Track
from app.db.session import SessionLocal

logger = logging.getLogger("wavecraft.worker.cpu")


class WindowsSimpleWorker(SimpleWorker):
    """Windows-safe RQ worker running in-process with TimerDeathPenalty."""

    death_penalty_class = TimerDeathPenalty


def _is_rq_job_active(job_id: str, queue: Queue) -> bool:
    try:
        from rq.job import Job as RqJob

        if not RqJob.exists(job_id, connection=queue.connection):
            return False
        rq_job = RqJob.fetch(job_id, connection=queue.connection)
        return rq_job.get_status(refresh=False) in {"queued", "started", "deferred", "scheduled"}
    except Exception:
        return True


def fail_orphaned_jobs(
    job_types: tuple[str, ...] = ("analyze", "render"),
    queue: Queue | None = None,
) -> int:
    """Mark orphaned `running` jobs and unqueued `pending` jobs as `failed` on startup."""
    with SessionLocal() as db:
        candidates = db.scalars(
            select(Job).where(
                Job.job_type.in_(job_types),
                Job.status.in_(("running", "pending")),
            )
        ).all()
        now = datetime.now(UTC)
        cleaned = 0
        for job in candidates:
            if job.status == "pending":
                if queue is None or _is_rq_job_active(str(job.id), queue):
                    continue
                msg = "Worker restarted and pending job was no longer in Redis queue"
            else:
                msg = "Worker restarted while job was running"

            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = msg
            job.finished_at = now
            cleaned += 1
            if job.job_type == "analyze":
                track = db.get(Track, job.track_id)
                if track is not None and track.status == "analyzing":
                    track.status = "failed"
            elif job.job_type == "render" and job.render_id is not None:
                render = db.get(Render, job.render_id)
                if render is not None and render.status in {"queued", "processing"}:
                    render.status = "failed"
                    render.error_message = msg
        db.commit()
        return cleaned


def fail_orphaned_running_jobs() -> int:
    """Backwards-compatible wrapper for startup cleanup."""
    return fail_orphaned_jobs(("analyze", "render"), queue=None)


def run_cpu_worker() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)

    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("cpu", connection=conn)
    cleaned = fail_orphaned_jobs(("analyze", "render"), queue=queue)
    if cleaned:
        logger.warning("Marked %d orphaned CPU job(s) as failed", cleaned)

    worker = WindowsSimpleWorker([queue], connection=conn)
    logger.info("Starting WindowsSimpleWorker on queue 'cpu'")
    worker.work()


if __name__ == "__main__":
    run_cpu_worker()
