from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.main  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.core.storage import LocalDiskStorage  # noqa: E402


def test_no_torch_or_demucs_imported_in_api() -> None:
    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules


def test_local_disk_storage_crud_and_traversal_guard(tmp_path: Path) -> None:
    storage = LocalDiskStorage(tmp_path / "storage")
    track_id = uuid.uuid4()
    key = storage.track_original_key(track_id, ".FLAC")
    assert key == f"tracks/{track_id}/original.flac"

    payload = b"wavecraft-test-bytes"
    saved_key = storage.save_bytes(key, payload)
    assert saved_key == key
    assert storage.exists(key)

    with storage.open_read(key) as stream:
        assert stream.read() == payload

    assert storage.delete(key) is True
    assert storage.exists(key) is False
    assert storage.delete(key) is False

    for bad_key in ("../escape.txt", "/etc/passwd", r"\windows\system32", "tracks/../../evil"):
        with pytest.raises(ValueError):
            storage.resolve_key(bad_key)


def test_health_endpoint() -> None:
    with TestClient(app.main.app) as client:
        resp = client.get("/api/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["checks"]["postgres"]["ok"] is True
    assert body["checks"]["pgvector"]["ok"] is True
    assert body["checks"]["redis"]["ok"] is True
    assert body["checks"]["ffmpeg"]["ok"] is True


def test_ambience_endpoint_lists_only_audio_files(tmp_path: Path) -> None:
    ambience_dir = tmp_path / "assets" / "ambience"
    ambience_dir.mkdir(parents=True)
    (ambience_dir / ".gitkeep").write_text("", encoding="utf-8")
    (ambience_dir / "light_rain.flac").write_bytes(b"fake-flac")
    (ambience_dir / "vinyl_crackle.wav").write_bytes(b"fake-wav")
    (ambience_dir / "notes.txt").write_text("ignore", encoding="utf-8")

    test_settings = Settings(assets_root=str(tmp_path / "assets"))
    app.main.app.dependency_overrides[get_settings] = lambda: test_settings
    try:
        with TestClient(app.main.app) as client:
            resp = client.get("/api/ambience")
        assert resp.status_code == 200
        items = resp.json()["items"]
        assert [item["filename"] for item in items] == ["light_rain.flac", "vinyl_crackle.wav"]
        assert [item["name"] for item in items] == ["light_rain", "vinyl_crackle"]
    finally:
        app.main.app.dependency_overrides.clear()
