from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from app.audio.preview_cache import prune_preview_cache
from app.core.config import get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Render, Track
from app.db.session import SessionLocal
from app.main import app


def _create_dummy_track(db, storage: LocalDiskStorage) -> Track:
    track_id = uuid.uuid4()
    file_key = storage.track_original_key(track_id, "wav")
    storage.save_bytes(file_key, b"RIFF0000WAVEfmt ")
    track = Track(
        id=track_id,
        title="Test Track",
        artist="Test Artist",
        file_key=file_key,
        file_size_bytes=16,
        sample_rate=44100,
        channels=2,
        content_hash=f"hash_{track_id.hex}",
        status="ready",
    )
    db.add(track)
    db.commit()
    db.refresh(track)
    return track


def test_import_recipe_valid_exported_clamping_stripping_and_defaults() -> None:
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    with SessionLocal() as db:
        track = _create_dummy_track(db, storage)
        track_id = track.id

    client = TestClient(app)
    try:
        thread_res = client.get(f"/api/tracks/{track_id}/thread")
        assert thread_res.status_code == 200
        thread_id = thread_res.json()["id"]

        exported_payload = {
            "wavecraft_recipe_version": 1,
            "engine_version": "0.6.0",
            "schema_version": 2,
            "name": "Night Drive Export",
            "unknown_top_level": "should_be_ignored",
            "plan": {
                "unknown_section": {"foo": 123},
                "time_pitch": {
                    "mode": "varispeed",
                    "tempo_ratio": 9.9,  # out of range -> clamp to 1.35
                    "extra_field": True,
                },
                "tone_lofi": {
                    "bass_boost_db": -99.0,  # clamp to -12.0
                    "lowpass_hz": 50000.0,  # clamp to 20000.0
                },
            },
        }

        res = client.post(
            f"/api/chat/threads/{thread_id}/import-recipe",
            json=exported_payload,
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["active_version_id"] == body["version"]["id"]
        assert body["version"]["source"] == "import"
        params = body["version"]["params"]
        assert params["tempo_ratio"] == 1.35
        assert params["bass_boost_db"] == -12.0
        assert params["lowpass_hz"] == 20000.0
        assert params["vocals_gain"] == 1.0  # defaulted missing key
        assert len(body["warnings"]) >= 3
        assert body["message"]["recipe"]["id"] == body["version"]["id"]
    finally:
        client.delete(f"/api/tracks/{track_id}")


def test_import_recipe_rejects_oversized_malformed_and_invalid_fields() -> None:
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    with SessionLocal() as db:
        track = _create_dummy_track(db, storage)
        track_id = track.id

    client = TestClient(app)
    try:
        thread_id = client.get(f"/api/tracks/{track_id}/thread").json()["id"]

        # 1. Oversized (> 64 KB)
        huge = json.dumps({"time_pitch": {"mode": "varispeed", "pad": "x" * 70000}})
        res_huge = client.post(
            f"/api/chat/threads/{thread_id}/import-recipe",
            content=huge.encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        assert res_huge.status_code == 413

        # 2. Malformed JSON
        res_bad = client.post(
            f"/api/chat/threads/{thread_id}/import-recipe",
            content=b"{not-valid-json",
            headers={"Content-Type": "application/json"},
        )
        assert res_bad.status_code == 422

        # 3. Valid JSON but missing WaveCraft recipe fields
        res_empty = client.post(
            f"/api/chat/threads/{thread_id}/import-recipe",
            json={"hello": "world"},
        )
        assert res_empty.status_code == 422
    finally:
        client.delete(f"/api/tracks/{track_id}")


def test_delete_track_cleans_remixes_directory_and_preview_eviction_keeps_full() -> None:
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)

    with SessionLocal() as db:
        track = _create_dummy_track(db, storage)
        track_id = track.id

        # Create 1 full remix + 4 preview renders (1 expired, 3 recent)
        full_hash = f"full_{uuid.uuid4().hex[:12]}"
        full_key = storage.remix_key(track_id, full_hash)
        storage.save_bytes(full_key, b"FLAC_FULL")
        full_render = Render(
            id=uuid.uuid4(),
            track_id=track_id,
            render_hash=full_hash,
            remix_plan={"target_lufs": -14.0},
            engine_version="0.6.0",
            status="completed",
            output_file_key=full_key,
        )
        db.add(full_render)
        db.flush()
        db.add(
            Job(
                id=uuid.uuid4(),
                job_type="render",
                track_id=track_id,
                render_id=full_render.id,
                status="completed",
                stage=JobStage.COMPLETED,
                progress_pct=100,
                stage_timings=None,
            )
        )

        preview_ids: list[uuid.UUID] = []
        preview_keys: list[str] = []
        now = datetime.now(UTC) + timedelta(hours=1)
        for idx in range(4):
            p_hash = f"prev_{idx}_{uuid.uuid4().hex[:10]}"
            p_key = storage.remix_key(track_id, p_hash)
            storage.save_bytes(p_key, b"FLAC_PREV")
            created_at = now - timedelta(days=10) if idx == 3 else now - timedelta(seconds=idx)
            p_render = Render(
                id=uuid.uuid4(),
                track_id=track_id,
                render_hash=p_hash,
                remix_plan={"target_lufs": -14.0},
                engine_version="0.6.0",
                status="completed",
                output_file_key=p_key,
                created_at=created_at,
            )
            db.add(p_render)
            db.flush()
            db.add(
                Job(
                    id=uuid.uuid4(),
                    job_type="render",
                    track_id=track_id,
                    render_id=p_render.id,
                    status="completed",
                    stage=JobStage.COMPLETED,
                    progress_pct=100,
                    stage_timings={"preview": True},
                )
            )
            preview_ids.append(p_render.id)
            preview_keys.append(p_key)
        db.commit()

        # Keep max_clips=2, ttl_days=7 -> idx 2 (over cap) and idx 3 (expired) evicted; full untouched
        evicted = prune_preview_cache(db, storage, max_clips=2, ttl_days=7, now=now)
        assert evicted >= 2
        assert db.get(Render, full_render.id) is not None
        assert storage.exists(full_key)
        assert db.get(Render, preview_ids[0]) is not None
        assert db.get(Render, preview_ids[1]) is not None
        assert db.get(Render, preview_ids[2]) is None
        assert not storage.exists(preview_keys[2])
        assert db.get(Render, preview_ids[3]) is None
        assert not storage.exists(preview_keys[3])

    # Delete track -> remixes/<track_id>/, tracks/<track_id>/, stems/<track_id>/, layers/<track_id>/ removed
    client = TestClient(app)
    del_res = client.delete(f"/api/tracks/{track_id}")
    assert del_res.status_code == 200
    assert del_res.json() == {"deleted": True, "track_id": str(track_id)}
    for folder in ("remixes", "tracks", "stems", "layers"):
        assert not (Path(settings.storage_path) / folder / str(track_id)).exists()

    with SessionLocal() as db:
        assert db.get(Track, track_id) is None
        assert db.get(Render, full_render.id) is None


def test_delete_track_with_missing_optional_files_succeeds() -> None:
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    with SessionLocal() as db:
        track_id = uuid.uuid4()
        track = Track(
            id=track_id,
            title="Partial Test Track",
            artist=None,
            file_key=storage.track_original_key(track_id, "wav"),  # not written to disk
            file_size_bytes=16,
            sample_rate=44100,
            channels=2,
            content_hash=f"partial_{track_id.hex}",
            status="ready",
        )
        db.add(track)
        db.commit()

    client = TestClient(app)
    res = client.delete(f"/api/tracks/{track_id}")
    assert res.status_code == 200
    assert res.json() == {"deleted": True, "track_id": str(track_id)}
