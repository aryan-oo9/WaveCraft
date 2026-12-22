from __future__ import annotations

import logging
from datetime import UTC, datetime

import redis
from rq import Queue, SimpleWorker
from rq.timeouts import TimerDeathPenalty
from sqlalchemy import select

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.models import Job, JobStage, Track
from app.db.session import SessionLocal

logger = logging.getLogger("wavecraft.worker.cpu")


class WindowsSimpleWorker(SimpleWorker):
    """Windows-safe RQ worker running in-process with TimerDeathPenalty."""

    death_penalty_class = TimerDeathPenalty


def fail_orphaned_running_jobs() -> int:
    """Mark any orphaned `running` analyze jobs as `failed` on worker startup."""
    with SessionLocal() as db:
        orphans = db.scalars(
            select(Job).where(Job.job_type == "analyze", Job.status == "running")
        ).all()
        now = datetime.now(UTC)
        for job in orphans:
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = "Worker restarted while job was running"
            job.finished_at = now
            track = db.get(Track, job.track_id)
            if track is not None and track.status == "analyzing":
                track.status = "failed"
        db.commit()
        return len(orphans)


def run_cpu_worker() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)

    cleaned = fail_orphaned_running_jobs()
    if cleaned:
        logger.warning("Marked %d orphaned running analyze job(s) as failed", cleaned)

    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("cpu", connection=conn)
    worker = WindowsSimpleWorker([queue], connection=conn)
    logger.info("Starting WindowsSimpleWorker on queue 'cpu'")
    worker.work()


if __name__ == "__main__":
    run_cpu_worker()
