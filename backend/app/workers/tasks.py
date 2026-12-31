from __future__ import annotations

import inspect
import json
import logging
import time
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import redis
from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.audio.analysis import ANALYSIS_VERSION, analyze_audio_file
from app.audio.lyrics import (
    LYRICS_VERSION,
    chunk_segments_to_cues,
    save_lyrics_source,
    transcribe_vocals_from_stems,
)
from app.audio.render import render_audio
from app.audio.separation import DEFAULT_STEM_MODEL, separate_track_stems
from app.audio.structure import STRUCTURE_VERSION, analyze_structure_from_stems
from app.core.config import get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Render, Track, TrackStem
from app.db.session import SessionLocal
from app.db.song_dna import update_song_dna
from app.schemas.remix import RemixPlan
from app.services.gpu_lease import gpu_worker_lease
from app.services.itunes_metadata import enrich_track_metadata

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


class _RenderCancelled(Exception):
    """Internal signal when a render job is cancelled mid-flight."""


def publish_job_event(redis_client: redis.Redis, job: Job) -> None:
    try:
        payload = json.dumps(serialize_job_event(job))
        redis_client.publish(job_events_channel(job.id), payload)
    except Exception as exc:
        logger.warning("Failed to publish job event for %s: %s", job.id, exc)


def _mark_cancelled(db: Session, redis_client: redis.Redis, job: Job, track: Track | None) -> None:
    job.status = "cancelled"
    job.finished_at = datetime.now(UTC)
    if track is not None and track.status == "analyzing":
        track.status = "failed"
    db.commit()
    publish_job_event(redis_client, job)


def _call_with_progress(fn: Any, on_progress: Any, *args: Any, **kwargs: Any) -> Any:
    try:
        sig = inspect.signature(fn)
        accepts = "on_progress" in sig.parameters or any(
            p.kind == inspect.Parameter.VAR_KEYWORD for p in sig.parameters.values()
        )
    except (TypeError, ValueError):
        accepts = False
    if accepts:
        kwargs["on_progress"] = on_progress
    return fn(*args, **kwargs)


def _make_job_progress_cb(
    db: Session,
    redis_client: redis.Redis | None,
    job: Job,
    initial_pct: int = 0,
):
    last_pct = initial_pct

    def _cb(step: str, pct: int) -> None:
        nonlocal last_pct
        clamped = min(99, max(0, int(pct)))
        if clamped < last_pct:
            return
        last_pct = clamped
        job.progress_pct = clamped
        timings_snap = dict(job.stage_timings or {})
        timings_snap["current_step"] = step
        job.stage_timings = timings_snap
        flag_modified(job, "stage_timings")
        db.commit()
        publish_job_event(redis_client, job)

    return _cb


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
        job.progress_pct = 5
        job.started_at = datetime.now(UTC)
        db.commit()
        publish_job_event(redis_client, job)
        on_progress = _make_job_progress_cb(db, redis_client, job, initial_pct=5)

        try:
            t0 = time.perf_counter()
            audio_path = storage.resolve_key(track.file_key)
            song_dna, peaks, sr, channels = _call_with_progress(
                analyze_audio_file, on_progress, audio_path
            )
            analyze_sec = round(time.perf_counter() - t0, 3)

            db.refresh(job)
            if job.cancel_requested:
                _mark_cancelled(db, redis_client, job, track)
                return

            def _merge_analysis_dna(fresh_dna: dict[str, Any]) -> None:
                merged = {**fresh_dna, **song_dna}
                if "metadata" in fresh_dna and "metadata" not in song_dna:
                    merged["metadata"] = fresh_dna["metadata"]
                fresh_dna.clear()
                fresh_dna.update(merged)

            update_song_dna(db, track.id, _merge_analysis_dna, commit=False)
            track.waveform_peaks = {"peaks": peaks, "count": len(peaks)}
            track.sample_rate = sr
            track.channels = channels
            track.analysis_version = ANALYSIS_VERSION
            track.status = "ready"
            db.commit()

            try:
                meta = (track.song_dna or {}).get("metadata") or {}
                if not meta.get("has_cover") or not meta.get("album") or not meta.get("year"):
                    on_progress("Fetching cover & metadata…", 88)
                    enrich_track_metadata(db, track, storage, force=False)
            except Exception:
                logger.debug("Background iTunes enrichment skipped for %s", track.id, exc_info=True)

            timings = dict(job.stage_timings or {})
            timings["analyzing"] = analyze_sec
            timings["current_step"] = "Analysis complete"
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
            db.rollback()
            track = db.get(Track, job.track_id)
            job = db.get(Job, job_uuid)
            if track is not None:
                track.status = "failed"
            if job is not None:
                job.status = "failed"
                job.stage = JobStage.FAILED
                job.error_message = str(exc)
                job.finished_at = datetime.now(UTC)
                db.commit()
                publish_job_event(redis_client, job)


def separate_stems_job(job_id_str: str, model_name: str = DEFAULT_STEM_MODEL) -> None:
    """RQ gpu task: separate track into 4 FLAC stems and update vocal_ratio."""
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    redis_client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    job_uuid = UUID(job_id_str)

    with SessionLocal() as db:
        job = db.get(Job, job_uuid)
        if job is None:
            logger.error("Stem job %s not found", job_id_str)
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

        existing_stems = list(
            db.scalars(
                select(TrackStem).where(
                    TrackStem.track_id == track.id,
                    TrackStem.model_name == model_name,
                )
            ).all()
        )
        if track.stems_cached and len(existing_stems) >= 4:
            timings = dict(job.stage_timings or {})
            timings.update({"separating": 0.0, "cache_hit": True})
            job.stage_timings = timings
            job.status = "completed"
            job.stage = JobStage.COMPLETED
            job.progress_pct = 100
            job.started_at = job.started_at or datetime.now(UTC)
            job.finished_at = datetime.now(UTC)
            db.commit()
            publish_job_event(redis_client, job)
            logger.info("Stem cache hit for track %s (%s)", track.id, model_name)
            return

        job.status = "running"
        job.stage = JobStage.SEPARATING
        job.progress_pct = 5
        job.started_at = datetime.now(UTC)
        db.commit()
        publish_job_event(redis_client, job)
        on_progress = _make_job_progress_cb(db, redis_client, job, initial_pct=5)

        try:
            audio_path = storage.resolve_key(track.file_key)
            with gpu_worker_lease(settings):
                result = _call_with_progress(
                    separate_track_stems,
                    on_progress,
                    audio_path=audio_path,
                    track_id=track.id,
                    storage=storage,
                    model_name=model_name,
                )

            db.refresh(job)
            if job.cancel_requested:
                _mark_cancelled(db, redis_client, job, track)
                return

            for old in existing_stems:
                db.delete(old)
            db.flush()

            for stem_out in result.stems:
                db.add(
                    TrackStem(
                        track_id=track.id,
                        model_name=result.model_name,
                        stem_name=stem_out.stem_name,
                        file_key=stem_out.file_key,
                        rms_db=stem_out.rms_db,
                    )
                )

            if track.song_dna is not None:
                def _merge_stems_dna(fresh_dna: dict[str, Any]) -> None:
                    fresh_dna["vocal_ratio"] = result.vocal_ratio

                update_song_dna(db, track.id, _merge_stems_dna, commit=False)
            track.stems_cached = True

            timings = dict(job.stage_timings or {})
            timings.update(
                {
                    "separating": result.elapsed_sec,
                    "peak_vram_gb": result.peak_vram_gb,
                    "device": result.device_used,
                    "current_step": "Stems ready",
                }
            )
            job.stage_timings = timings
            job.status = "completed"
            job.stage = JobStage.COMPLETED
            job.progress_pct = 100
            job.finished_at = datetime.now(UTC)
            db.commit()

            try:
                meta = (track.song_dna or {}).get("metadata") or {}
                if not meta.get("has_cover") or not meta.get("album") or not meta.get("year"):
                    enrich_track_metadata(db, track, storage, force=False)
            except Exception:
                logger.debug("Background iTunes enrichment skipped for %s", track.id, exc_info=True)

            publish_job_event(redis_client, job)
            logger.info(
                "Separated stems for track %s in %.2fs (vram=%.2f GB, vocal_ratio=%.3f)",
                track.id,
                result.elapsed_sec,
                result.peak_vram_gb,
                result.vocal_ratio,
            )
        except Exception as exc:
            logger.exception("Stem separation failed for job %s", job_id_str)
            db.rollback()
            job = db.get(Job, job_uuid)
            if job is not None:
                job.status = "failed"
                job.stage = JobStage.FAILED
                job.error_message = str(exc)
                job.finished_at = datetime.now(UTC)
                db.commit()
                publish_job_event(redis_client, job)


def analyze_structure_job(job_id_str: str) -> None:
    """RQ gpu task: run isolated all-in-one-infer on cached stems and update song_dna."""
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    redis_client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    job_uuid = UUID(job_id_str)

    with SessionLocal() as db:
        job = db.get(Job, job_uuid)
        if job is None:
            logger.error("Structure job %s not found", job_id_str)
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

        stem_rows = list(
            db.scalars(
                select(TrackStem).where(
                    TrackStem.track_id == track.id,
                    TrackStem.model_name == DEFAULT_STEM_MODEL,
                )
            ).all()
        )
        if len(stem_rows) < 4:
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = "Cached Demucs stems are required; run Separate Stems first."
            job.finished_at = datetime.now(UTC)
            db.commit()
            publish_job_event(redis_client, job)
            return

        job.status = "running"
        job.stage = JobStage.ANALYZING
        job.progress_pct = 5
        job.started_at = datetime.now(UTC)
        db.commit()
        publish_job_event(redis_client, job)
        on_progress = _make_job_progress_cb(db, redis_client, job, initial_pct=5)

        try:
            stems_dir = storage.resolve_key(stem_rows[0].file_key).parent
            out_json = storage.resolve_key(
                storage.layer_key(track.id, "structure")
            ).with_suffix(".json")

            t0 = time.perf_counter()
            with gpu_worker_lease(settings):
                struct_data = _call_with_progress(
                    analyze_structure_from_stems,
                    on_progress,
                    stems_dir=stems_dir,
                    output_json_path=out_json,
                    struct_python_path=settings.resolved_struct_python_path,
                )
            elapsed = round(time.perf_counter() - t0, 3)

            db.refresh(job)
            if job.cancel_requested:
                _mark_cancelled(db, redis_client, job, track)
                return

            chorus_seg = next(
                (
                    s
                    for s in struct_data["segments"]
                    if s.get("label") == "chorus"
                    and (float(s.get("end", 0)) - float(s.get("start", 0))) >= 10.0
                ),
                None,
            )

            def _merge_structure_dna(fresh_dna: dict[str, Any]) -> None:
                fresh_dna["structure_version"] = STRUCTURE_VERSION
                fresh_dna["segments"] = struct_data["segments"]
                fresh_dna["downbeats"] = struct_data["downbeats"]
                fresh_dna["beat_times"] = struct_data["beats"]
                if not fresh_dna.get("bpm_overridden") and struct_data.get("bpm"):
                    fresh_dna["bpm"] = struct_data["bpm"]
                if chorus_seg is not None:
                    fresh_dna["preview_start_sec"] = round(float(chorus_seg["start"]), 2)

            update_song_dna(db, track.id, _merge_structure_dna, commit=False)

            timings = dict(job.stage_timings or {})
            timings["structure"] = elapsed
            timings["current_step"] = "Structure ready"
            if struct_data.get("peak_vram_gb") is not None:
                timings["peak_vram_gb"] = struct_data["peak_vram_gb"]
            job.stage_timings = timings
            job.status = "completed"
            job.stage = JobStage.COMPLETED
            job.progress_pct = 100
            job.finished_at = datetime.now(UTC)
            db.commit()

            try:
                meta = (track.song_dna or {}).get("metadata") or {}
                if not meta.get("has_cover") or not meta.get("album") or not meta.get("year"):
                    enrich_track_metadata(db, track, storage, force=False)
            except Exception:
                logger.debug("Background iTunes enrichment skipped for %s", track.id, exc_info=True)

            publish_job_event(redis_client, job)
            logger.info(
                "Analyzed structure for track %s in %.2fs (%d segments)",
                track.id,
                elapsed,
                len(struct_data["segments"]),
            )
        except Exception as exc:
            logger.exception("Structure analysis failed for job %s", job_id_str)
            db.rollback()
            job = db.get(Job, job_uuid)
            if job is not None:
                job.status = "failed"
                job.stage = JobStage.FAILED
                job.error_message = str(exc)
                job.finished_at = datetime.now(UTC)
                db.commit()
                publish_job_event(redis_client, job)


def transcribe_lyrics_job(
    job_id_str: str,
    language: str = "auto",
    model: str = "large-v3-turbo",
) -> None:
    """RQ gpu task: run isolated faster-whisper on cached vocals.flac and store cues."""
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    redis_client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    job_uuid = UUID(job_id_str)

    with SessionLocal() as db:
        job = db.get(Job, job_uuid)
        if job is None:
            logger.error("Lyrics job %s not found", job_id_str)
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

        vocals_row = db.scalar(
            select(TrackStem).where(
                TrackStem.track_id == track.id,
                TrackStem.model_name == DEFAULT_STEM_MODEL,
                TrackStem.stem_name == "vocals",
            )
        )
        if vocals_row is None:
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = "Cached vocals.flac stem is required; run Separate Stems first."
            job.finished_at = datetime.now(UTC)
            db.commit()
            publish_job_event(redis_client, job)
            return

        job.status = "running"
        job.stage = JobStage.ANALYZING
        job.progress_pct = 5
        job.started_at = datetime.now(UTC)
        db.commit()
        publish_job_event(redis_client, job)
        on_progress = _make_job_progress_cb(db, redis_client, job, initial_pct=5)

        try:
            vocals_path = storage.resolve_key(vocals_row.file_key)
            out_json = storage.resolve_key(
                storage.layer_key(track.id, "lyrics")
            ).with_suffix(".json")
            initial_dna = track.song_dna or {}
            hint_sec = (
                float(initial_dna["preview_start_sec"])
                if initial_dna.get("preview_start_sec") is not None
                else None
            )

            with gpu_worker_lease(settings):
                raw = _call_with_progress(
                    transcribe_vocals_from_stems,
                    on_progress,
                    vocals_path=vocals_path,
                    output_json_path=out_json,
                    language=language,
                    model=model,
                    vocal_hint_sec=hint_sec,
                    lyrics_python_path=settings.resolved_lyrics_python_path,
                )

            db.refresh(job)
            if job.cancel_requested:
                _mark_cancelled(db, redis_client, job, track)
                return

            cues = chunk_segments_to_cues(raw.get("segments") or [])
            lang_prob = float(raw.get("language_probability") or 0.0)
            wc_payload = {
                "version": LYRICS_VERSION,
                "source": "whisper",
                "model": raw.get("model", "large-v3-turbo"),
                "requested_language": language,
                "detected_language": raw.get("language", language),
                "language_probability": round(lang_prob, 4),
                "low_confidence": (lang_prob < 0.70 and language == "auto"),
                "sync_offset_sec": 0.0,
                "wall_time_sec": raw.get("wall_time_sec"),
                "cues": cues,
            }
            update_song_dna(
                db,
                track.id,
                lambda fresh_dna: save_lyrics_source(fresh_dna, "wc", wc_payload, make_active=True),
                commit=False,
            )

            timings = dict(job.stage_timings or {})
            if raw.get("wall_time_sec") is not None:
                timings["lyrics"] = raw["wall_time_sec"]
            timings["current_step"] = "Lyrics ready"
            job.stage_timings = timings
            job.status = "completed"
            job.stage = JobStage.COMPLETED
            job.progress_pct = 100
            job.finished_at = datetime.now(UTC)
            db.commit()

            try:
                meta = (track.song_dna or {}).get("metadata") or {}
                if not meta.get("has_cover") or not meta.get("album") or not meta.get("year"):
                    enrich_track_metadata(db, track, storage, force=False)
            except Exception:
                logger.debug("Background iTunes enrichment skipped for %s", track.id, exc_info=True)

            publish_job_event(redis_client, job)
            logger.info(
                "Transcribed %d lyric cues for track %s (lang=%s, p=%.3f)",
                len(cues),
                track.id,
                wc_payload["detected_language"],
                lang_prob,
            )
        except Exception as exc:
            logger.exception("Lyrics transcription failed for job %s", job_id_str)
            db.rollback()
            job = db.get(Job, job_uuid)
            if job is not None:
                job.status = "failed"
                job.stage = JobStage.FAILED
                job.error_message = str(exc)
                job.finished_at = datetime.now(UTC)
                db.commit()
                publish_job_event(redis_client, job)


def render_remix_job(job_id_str: str, preview: bool = False) -> None:
    """RQ cpu task: execute DSP render_audio for a Render row and store FLAC output."""
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    redis_client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    job_uuid = UUID(job_id_str)

    with SessionLocal() as db:
        job = db.get(Job, job_uuid)
        if job is None:
            logger.error("Render job %s not found", job_id_str)
            return

        track = db.get(Track, job.track_id)
        render = db.get(Render, job.render_id) if job.render_id else None
        if track is None or render is None:
            job.status = "failed"
            job.stage = JobStage.FAILED
            job.error_message = "Associated track or render record not found"
            job.finished_at = datetime.now(UTC)
            if render is not None:
                render.status = "failed"
                render.error_message = job.error_message
            db.commit()
            publish_job_event(redis_client, job)
            return

        if job.cancel_requested:
            render.status = "failed"
            render.error_message = "Cancelled before processing"
            _mark_cancelled(db, redis_client, job, track)
            return

        job.status = "running"
        job.stage = JobStage.DSP
        job.progress_pct = 5
        job.started_at = datetime.now(UTC)
        render.status = "processing"
        render.error_message = None
        db.commit()
        publish_job_event(redis_client, job)

        last_pct = 5

        def _on_progress(sub_stage: str, pct: int) -> None:
            nonlocal last_pct
            if pct <= last_pct:
                return
            last_pct = pct
            db.refresh(job)
            if job.cancel_requested:
                raise _RenderCancelled()
            job.progress_pct = pct
            if sub_stage == "saving":
                job.stage = JobStage.ENCODING
            timings_snap = dict(job.stage_timings or {})
            timings_snap["current_step"] = sub_stage
            job.stage_timings = timings_snap
            flag_modified(job, "stage_timings")
            db.commit()
            publish_job_event(redis_client, job)

        try:
            plan = RemixPlan.model_validate(render.remix_plan)
            source_path = storage.resolve_key(track.file_key)

            stems_dir = None
            if not plan.stems.is_unity() or (plan.spatial_8d.enabled and track.stems_cached):
                stem_rows = list(
                    db.scalars(
                        select(TrackStem).where(
                            TrackStem.track_id == track.id,
                            TrackStem.model_name == DEFAULT_STEM_MODEL,
                        )
                    ).all()
                )
                if not plan.stems.is_unity() and len(stem_rows) < 4:
                    raise RuntimeError(
                        "Stems are required for this remix; run Separate Stems first."
                    )
                if len(stem_rows) >= 4:
                    stems_dir = storage.resolve_key(stem_rows[0].file_key).parent

            output_key = storage.remix_key(track.id, render.render_hash)
            output_path = storage.resolve_key(output_key)
            ir_dir = settings.assets_path / "impulse_responses"
            ambience_dir = settings.assets_path / "ambience"
            stretch_cache_dir = storage.resolve_key(storage.layer_key(track.id, "init")).parent
            stretch_cache_dir.mkdir(parents=True, exist_ok=True)
            dna = track.song_dna or {}
            track_bpm = float(dna["bpm"]) if dna.get("bpm") else None
            beat_times = dna.get("beat_times") or []
            beat_offset_sec = float(beat_times[0]) if beat_times else 0.0
            is_preview = preview or bool((job.stage_timings or {}).get("preview"))
            window = None
            if is_preview:
                start_sec = float(dna.get("preview_start_sec") or 0.0)
                window = (start_sec, 30.0)

            result = render_audio(
                source_path=source_path,
                plan=plan,
                stems_dir=stems_dir,
                window=window,
                output_path=output_path,
                impulse_responses_dir=ir_dir,
                ambience_dir=ambience_dir,
                bpm=track_bpm,
                stretch_cache_dir=stretch_cache_dir,
                on_progress=_on_progress,
                beat_offset_sec=beat_offset_sec,
                segments=dna.get("segments"),
            )

            db.refresh(job)
            if job.cancel_requested:
                render.status = "failed"
                render.error_message = "Cancelled during render"
                _mark_cancelled(db, redis_client, job, track)
                return

            render.status = "completed"
            render.output_file_key = output_key
            render.error_message = None

            timings = dict(job.stage_timings or {})
            timings.pop("current_step", None)
            timings.update(result.stage_timings)
            timings["integrated_lufs"] = result.integrated_lufs
            timings["true_peak_dbtp"] = result.true_peak_dbtp
            job.stage_timings = timings
            job.status = "completed"
            job.stage = JobStage.COMPLETED
            job.progress_pct = 100
            job.finished_at = datetime.now(UTC)
            db.commit()

            try:
                meta = (track.song_dna or {}).get("metadata") or {}
                if not meta.get("has_cover") or not meta.get("album") or not meta.get("year"):
                    enrich_track_metadata(db, track, storage, force=False)
            except Exception:
                logger.debug("Background iTunes enrichment skipped for %s", track.id, exc_info=True)

            publish_job_event(redis_client, job)
            if is_preview:
                from app.audio.preview_cache import prune_preview_cache_safe

                prune_preview_cache_safe(settings)
            logger.info(
                "Rendered remix %s (LUFS=%.2f, peak=%.2f dBTP)",
                render.id,
                result.integrated_lufs,
                result.true_peak_dbtp,
            )
        except _RenderCancelled:
            render.status = "failed"
            render.error_message = "Cancelled during render"
            _mark_cancelled(db, redis_client, job, track)
            return
        except Exception as exc:
            logger.exception("Render failed for job %s", job_id_str)
            db.rollback()
            render = db.get(Render, job.render_id) if job.render_id else None
            job = db.get(Job, job_uuid)
            if render is not None:
                render.status = "failed"
                render.error_message = str(exc)
            if job is not None:
                job.status = "failed"
                job.stage = JobStage.FAILED
                job.error_message = str(exc)
                job.finished_at = datetime.now(UTC)
                db.commit()
                publish_job_event(redis_client, job)
