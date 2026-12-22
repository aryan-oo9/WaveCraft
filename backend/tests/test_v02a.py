from __future__ import annotations

import hashlib
import sys
import uuid
from pathlib import Path

from fastapi.testclient import TestClient

import app.main  # noqa: E402
from app.audio.separation import SeparationResult, StemOutput  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.db.models import Job, JobStage, Track, TrackStem  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.workers.tasks import separate_stems_job  # noqa: E402


def test_no_torch_in_api_after_v02a_imports() -> None:
    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules


def test_separate_endpoint_lifecycle_and_worker_task(tmp_path: Path, monkeypatch) -> None:
    storage_dir = tmp_path / "storage"
    storage_dir.mkdir(parents=True)
    track_id = uuid.uuid4()
    file_key = f"tracks/{track_id}/original.wav"
    (storage_dir / "tracks" / str(track_id)).mkdir(parents=True)
    (storage_dir / file_key).write_bytes(b"fake-wav-data")

    test_settings = Settings(storage_root=str(storage_dir))
    monkeypatch.setattr("app.workers.tasks.get_settings", lambda: test_settings)
    app.main.app.dependency_overrides[get_settings] = lambda: test_settings

    enqueued: list[str] = []
    monkeypatch.setattr(
        "app.api.routes.tracks._enqueue_separate_stems_job",
        lambda settings, job_id: enqueued.append(str(job_id)),
    )

    def fake_separate(audio_path: Path, track_id: uuid.UUID, storage, model_name: str = "htdemucs"):
        stems = []
        for idx, name in enumerate(("drums", "bass", "other", "vocals")):
            key = storage.stem_key(track_id, model_name, name)
            storage.save_bytes(key, b"fake-flac-stem")
            stems.append(StemOutput(stem_name=name, file_key=key, rms_db=-16.0 - idx))
        return SeparationResult(
            model_name=model_name,
            stems=stems,
            vocal_ratio=0.3821,
            elapsed_sec=1.25,
            peak_vram_gb=1.11,
            device_used="cuda(seg=7)",
        )

    monkeypatch.setattr("app.workers.tasks.separate_track_stems", fake_separate)

    with SessionLocal() as db:
        db.add(
            Track(
                id=track_id,
                title="Test Track",
                artist="Artist",
                source_type="upload",
                status="ready",
                file_key=file_key,
                file_size_bytes=13,
                content_hash=hashlib.sha256(str(track_id).encode()).hexdigest(),
                analysis_version="1.0",
                song_dna={"bpm": 120.0, "vocal_ratio": None},
                stems_cached=False,
            )
        )
        db.commit()

    try:
        with TestClient(app.main.app) as client:
            # 1. First POST /separate -> 202 Accepted
            r1 = client.post(f"/api/tracks/{track_id}/separate")
            assert r1.status_code == 202
            job_id = r1.json()["job_id"]
            assert enqueued == [job_id]

            # 2. Second POST /separate while active -> 409 Conflict
            r2 = client.post(f"/api/tracks/{track_id}/separate")
            assert r2.status_code == 409

            # 3. Execute worker task (mocked separator)
            separate_stems_job(job_id)

            # 4. Verify track, stems, song_dna["vocal_ratio"], and stage_timings
            detail = client.get(f"/api/tracks/{track_id}")
            assert detail.status_code == 200
            body = detail.json()
            assert body["stems_cached"] is True
            assert body["song_dna"]["vocal_ratio"] == 0.3821
            assert len(body["stems"]) == 4

            with SessionLocal() as db:
                job_row = db.get(Job, uuid.UUID(job_id))
                assert job_row is not None
                assert job_row.status == "completed"
                assert job_row.stage == JobStage.COMPLETED
                assert job_row.stage_timings["separating"] == 1.25
                assert job_row.stage_timings["peak_vram_gb"] == 1.11
                stems = db.query(TrackStem).filter(TrackStem.track_id == track_id).all()
                assert len(stems) == 4

            # 5. POST /separate when already cached -> 200 OK
            r3 = client.post(f"/api/tracks/{track_id}/separate")
            assert r3.status_code == 200
            assert r3.json()["already_cached"] is True
    finally:
        with SessionLocal() as db:
            row = db.get(Track, track_id)
            if row is not None:
                db.delete(row)
                db.commit()
        app.main.app.dependency_overrides.clear()

    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules
