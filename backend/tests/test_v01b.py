from __future__ import annotations

import io
import json
import sys
import uuid
import wave
from pathlib import Path

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

import app.main  # noqa: E402
from app.audio.analysis import analyze_audio_file  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.db.models import Job, JobStage  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402


def _make_synthetic_wav_bytes(duration_sec: float = 4.0, sr: int = 44100) -> bytes:
    t = np.linspace(0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    # 120 BPM pulse + C major triad
    pulse = 0.5 * (1.0 + np.sin(2.0 * np.pi * 2.0 * t))
    chord = (
        np.sin(2.0 * np.pi * 261.63 * t)
        + np.sin(2.0 * np.pi * 329.63 * t)
        + np.sin(2.0 * np.pi * 392.00 * t)
    ) / 3.0
    left = (0.4 * pulse * chord).astype(np.float32)
    right = (0.35 * pulse * chord).astype(np.float32)
    stereo = np.column_stack([left, right])

    buf = io.BytesIO()
    sf.write(buf, stereo, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


def test_song_dna_and_waveform_peaks(tmp_path: Path) -> None:
    wav_path = tmp_path / "synthetic_नाद_ਟੈਸਟ.wav"
    wav_path.write_bytes(_make_synthetic_wav_bytes(duration_sec=4.0))

    dna, peaks, sr, channels = analyze_audio_file(wav_path)
    assert sr == 44100
    assert channels == 2
    assert dna["analysis_version"] == "1.0"
    assert dna["bpm"] > 0
    assert 0.0 <= dna["bpm_confidence"] <= 1.0
    assert len(dna["tempo_candidates"]) >= 2
    assert isinstance(dna["musical_key"], str) and len(dna["musical_key"]) > 0
    assert 0.0 <= dna["key_confidence"] <= 1.0
    assert 3.9 <= dna["duration_sec"] <= 4.1
    assert dna["dynamic_range_db"] >= 0.0
    assert dna["spectral_centroid_hz"] > 0.0
    assert 0.0 <= dna["bass_energy_ratio"] <= 1.0
    assert dna["onset_density"] >= 0.0
    assert dna["vocal_ratio"] is None
    assert dna["preview_start_sec"] == 0.0

    assert len(peaks) == 600
    assert all(0.0 <= p <= 1.0 for p in peaks)


def test_upload_dedup_range_delete_and_sse(tmp_path: Path, monkeypatch) -> None:
    wav_bytes = _make_synthetic_wav_bytes(duration_sec=2.0)
    enqueued: list[str] = []
    monkeypatch.setattr(
        "app.api.routes.tracks._enqueue_analyze_job",
        lambda settings, job_id: enqueued.append(str(job_id)),
    )

    test_settings = Settings(storage_root=str(tmp_path / "storage"))
    app.main.app.dependency_overrides[get_settings] = lambda: test_settings
    track_id: str | None = None
    try:
        with TestClient(app.main.app) as client:
            # 1. First upload -> 202 Accepted
            r1 = client.post(
                "/api/tracks/upload",
                files={"file": ("गुलजार_ਟੈਸਟ.wav", wav_bytes, "audio/wav")},
            )
            assert r1.status_code == 202
            body1 = r1.json()
            assert body1["duplicate"] is False
            track_id = body1["track_id"]
            job_id = body1["job_id"]
            assert enqueued == [job_id]

            # 2. Duplicate upload -> 200 OK
            r2 = client.post(
                "/api/tracks/upload",
                files={"file": ("duplicate.wav", wav_bytes, "audio/wav")},
            )
            assert r2.status_code == 200
            body2 = r2.json()
            assert body2["duplicate"] is True
            assert body2["track_id"] == track_id

            # 3. GET /api/tracks and GET /api/tracks/{id}
            list_resp = client.get("/api/tracks")
            assert list_resp.status_code == 200
            assert any(t["id"] == track_id for t in list_resp.json())

            detail_resp = client.get(f"/api/tracks/{track_id}")
            assert detail_resp.status_code == 200
            assert detail_resp.json()["title"] == "गुलजार_ਟੈਸਟ"

            # 4. HTTP Range streaming -> 206 Partial Content
            range_resp = client.get(
                f"/api/tracks/{track_id}/audio?download=1",
                headers={"Range": "bytes=0-1023"},
            )
            assert range_resp.status_code == 206
            assert range_resp.headers["accept-ranges"] == "bytes"
            assert range_resp.headers["content-range"] == f"bytes 0-1023/{len(wav_bytes)}"
            assert range_resp.headers["content-length"] == "1024"
            assert "filename*=UTF-8''" in range_resp.headers["content-disposition"]
            assert range_resp.content == wav_bytes[:1024]

            # 5. DELETE returns 409 while job is active (pending)
            del_conflict = client.delete(f"/api/tracks/{track_id}")
            assert del_conflict.status_code == 409

            # 6. GET /api/jobs/{id} + cancel + SSE snapshot
            job_resp = client.get(f"/api/jobs/{job_id}")
            assert job_resp.status_code == 200
            assert job_resp.json()["status"] == "pending"

            cancel_resp = client.post(f"/api/jobs/{job_id}/cancel")
            assert cancel_resp.status_code == 200
            assert cancel_resp.json()["cancel_requested"] is True

            # Mark job completed so SSE terminates after snapshot and DELETE succeeds
            with SessionLocal() as db:
                job_row = db.get(Job, uuid.UUID(job_id))
                assert job_row is not None
                job_row.status = "completed"
                job_row.stage = JobStage.COMPLETED
                job_row.progress_pct = 100
                db.commit()

            with client.stream("GET", f"/api/jobs/{job_id}/events") as sse:
                assert sse.status_code == 200
                lines = [line for line in sse.iter_lines() if line]
            assert any(line.startswith("event: job") for line in lines)
            data_line = next(line for line in lines if line.startswith("data: "))
            snapshot = json.loads(data_line[6:])
            assert snapshot["job_id"] == job_id
            assert snapshot["status"] == "completed"

            # 7. DELETE succeeds once job is no longer active
            del_ok = client.delete(f"/api/tracks/{track_id}")
            assert del_ok.status_code == 200
            assert del_ok.json()["deleted"] is True
            track_id = None
    finally:
        if track_id is not None:
            with SessionLocal() as db:
                from app.db.models import Track

                row = db.get(Track, uuid.UUID(track_id))
                if row is not None:
                    db.delete(row)
                    db.commit()
        app.main.app.dependency_overrides.clear()

    assert "torch" not in sys.modules
    assert "demucs" not in sys.modules
    # Sanity check standard-library wave isn't broken by anything
    assert wave is not None
