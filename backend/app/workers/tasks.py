from __future__ import annotations

import json
import logging
import time
from datetime import UTC, datetime
from uuid import UUID

import redis
from sqlalchemy.orm import Session

from app.audio.analysis import ANALYSIS_VERSION, analyze_audio_file
from app.core.config import get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Track
from app.db.session import SessionLocal

logger = logging.getLogger("wavecraft.worker.cpu")


def job_events_channel(job_id: UUID | str) -> str:
    return f"job:{job_id}:events"


def serialize_job_event(job: Job) -> dict:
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


def publish_job_event(redis_client: redis.Redis, job: Job) -> None:
    payload = json.dumps(serialize_job_event(job))
    redis_client.publish(job_events_channel(job.id), payload)


def _mark_cancelled(db: Session, redis_client: redis.Redis, job: Job, track: Track | None) -> None:
    job.status = "cancelled"
    job.finished_at = datetime.now(UTC)
    if track is not None and track.status == "analyzing":
        track.status = "failed"
    db.commit()
    publish_job_event(redis_client, job)


def analyze_track_job(job_id_str: str) -> None:
    """RQ task: extract Song DNA and waveform peaks for an uploaded track."""
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    redis_client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    job_uuid = UUID(job_id_str)

    with SessionLocal() as db:
        job = db.get(Job, job_uuid)
        if job is None:
            logger.error("Job %s not found", job_id_str)
            return

        track = db.get(Track, job.track_id)
        if track is None:
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = "Associated track not found"
            job.finished_at = datetime.now(UTC)
            db.commit()
            publish_job_event(redis_client, job)
            return

        if job.cancel_requested:
            _mark_cancelled(db, redis_client, job, track)
            return

        job.status = "running"
        job.stage = JobStage.ANALYZING
        job.progress_pct = 15
        job.started_at = datetime.now(UTC)
        db.commit()
        publish_job_event(redis_client, job)

        try:
            t0 = time.perf_counter()
            audio_path = storage.resolve_key(track.file_key)
            song_dna, peaks, sr, channels = analyze_audio_file(audio_path)
            analyze_sec = round(time.perf_counter() - t0, 3)

            db.refresh(job)
            if job.cancel_requested:
                _mark_cancelled(db, redis_client, job, track)
                return

            track.song_dna = song_dna
            track.waveform_peaks = {"peaks": peaks, "count": len(peaks)}
            track.sample_rate = sr
            track.channels = channels
            track.analysis_version = ANALYSIS_VERSION
            track.status = "ready"

            timings = dict(job.stage_timings or {})
            timings["analyzing"] = analyze_sec
            job.stage_timings = timings
            job.status = "completed"
            job.stage = JobStage.COMPLETED
            job.progress_pct = 100
            job.finished_at = datetime.now(UTC)
            db.commit()
            publish_job_event(redis_client, job)
            logger.info("Analyzed track %s in %.2fs", track.id, analyze_sec)
        except Exception as exc:
            logger.exception("Analysis failed for job %s", job_id_str)
            track.status = "failed"
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = str(exc)
            job.finished_at = datetime.now(UTC)
            db.commit()
            publish_job_event(redis_client, job)
