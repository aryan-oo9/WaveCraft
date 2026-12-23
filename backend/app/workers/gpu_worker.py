from __future__ import annotations

import json
import logging
import threading
from datetime import UTC, datetime

import redis
from rq import Queue
from sqlalchemy import select

from app.core.config import GPU_HEARTBEAT_KEY, get_settings
from app.core.logging import configure_logging
from app.db.models import Job, JobStage
from app.db.session import SessionLocal
from app.workers.cpu_worker import WindowsSimpleWorker, fail_orphaned_jobs

logger = logging.getLogger("wavecraft.worker.gpu")

HEARTBEAT_INTERVAL_SEC = 10
HEARTBEAT_TTL_SEC = 30


def fail_orphaned_separate_stems_jobs() -> int:
    """Mark any orphaned `running` separate_stems jobs as `failed` on startup."""
    with SessionLocal() as db:
        orphans = db.scalars(
            select(Job).where(Job.job_type == "separate_stems", Job.status == "running")
        ).all()
        now = datetime.now(UTC)
        for job in orphans:
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = "GPU worker restarted while job was running"
            job.finished_at = now
        db.commit()
        return len(orphans)


def collect_gpu_heartbeat() -> dict:
    """Collect CUDA/GPU status (lazy-imports torch inside GPU worker only)."""
    import torch

    cuda_ok = bool(torch.cuda.is_available())
    device_name = torch.cuda.get_device_name(0) if cuda_ok else None
    vram_total_gb = (
        round(torch.cuda.get_device_properties(0).total_memory / (1024**3), 2)
        if cuda_ok
        else None
    )
    vram_allocated_gb = (
        round(torch.cuda.memory_allocated(0) / (1024**3), 3) if cuda_ok else None
    )
    return {
        "queue": "gpu",
        "cuda_available": cuda_ok,
        "device_name": device_name,
        "vram_total_gb": vram_total_gb,
        "vram_allocated_gb": vram_allocated_gb,
        "timestamp": datetime.now(UTC).isoformat(),
    }


def _heartbeat_loop(redis_url: str, stop_event: threading.Event) -> None:
    client = redis.Redis.from_url(redis_url, decode_responses=True)
    while not stop_event.is_set():
        try:
            payload = collect_gpu_heartbeat()
            client.set(GPU_HEARTBEAT_KEY, json.dumps(payload), ex=HEARTBEAT_TTL_SEC)
        except Exception:
            logger.exception("Failed to publish GPU worker heartbeat")
        stop_event.wait(HEARTBEAT_INTERVAL_SEC)


def run_gpu_worker() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)

    conn = redis.Redis.from_url(settings.redis_url)
    queue = Queue("gpu", connection=conn)
    cleaned = fail_orphaned_jobs(
        ("separate_stems", "analyze_structure", "transcribe_lyrics"),
        queue=queue,
    )
    if cleaned:
        logger.warning("Marked %d orphaned separate_stems job(s) as failed", cleaned)

    stop_event = threading.Event()
    hb_thread = threading.Thread(
        target=_heartbeat_loop,
        args=(settings.redis_url, stop_event),
        daemon=True,
    )
    hb_thread.start()

    worker = WindowsSimpleWorker([queue], connection=conn)
    logger.info("Starting WindowsSimpleWorker on queue 'gpu'")
    try:
        worker.work()
    finally:
        stop_event.set()


if __name__ == "__main__":
    run_gpu_worker()
