from __future__ import annotations

import hashlib
import sys
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

import app.main  # noqa: E402
import app.workers.cpu_worker  # noqa: E402
from app.audio.lyrics import chunk_segments_to_cues, format_lrc, format_srt
from app.core.config import Settings
from app.core.storage import LocalDiskStorage
from app.db.models import Track, TrackStem
from app.db.session import SessionLocal
from app.main import app as fastapi_app

client = TestClient(fastapi_app)


def test_no_faster_whisper_or_ctranslate2_in_api_or_cpu_worker() -> None:
    assert app.main.__name__ == "app.main"
    assert app.workers.cpu_worker.__name__ == "app.workers.cpu_worker"
    assert "faster_whisper" not in sys.modules
    assert "ctranslate2" not in sys.modules
    assert "torch" not in sys.modules


def test_chunk_segments_splits_long_segment_by_words_and_pauses() -> None:
    # 25s segment with a >0.35s pause in the middle and >9 words
    words_part_1 = [
        {"start": 10.0 + i * 0.4, "end": 10.3 + i * 0.4, "word": f" w{i}", "probability": 0.9}
        for i in range(6)
    ]
    words_part_2 = [
        {"start": 15.0 + i * 0.4, "end": 15.3 + i * 0.4, "word": f" w{i + 6}", "probability": 0.9}
        for i in range(11)
    ]
    segments = [
        {
            "start": 10.0,
            "end": 35.0,
            "text": " ".join(f"w{i}" for i in range(17)),
            "words": words_part_1 + words_part_2,
        },
        {"start": 36.0, "end": 39.0, "text": "fallback no words", "words": []},
    ]
    cues = chunk_segments_to_cues(segments, max_words=9, max_duration_sec=4.5, pause_split_sec=0.35)
    assert len(cues) == 4
    assert cues[0]["text"] == "w0 w1 w2 w3 w4 w5"
    assert len(cues[1]["words"]) == 9
    assert cues[-1]["text"] == "fallback no words"


def test_format_lrc_and_srt_scale_timestamps_by_tempo_ratio() -> None:
    cues = [
        {
            "id": 1,
            "start": 10.0,
            "end": 12.0,
            "text": "मूल",
            "text_romanized": "mool",
            "text_english": "root",
        }
    ]
    # 10.0s / 0.80 = 12.50s
    lrc_slow = format_lrc(cues, tempo_ratio=0.80, mode="romanized")
    assert "[00:12.50]mool" in lrc_slow

    # 10.0s / 1.25 = 8.00s, 12.0s / 1.25 = 9.60s
    srt_fast = format_srt(cues, tempo_ratio=1.25, mode="english")
    assert "00:00:08,000 --> 00:00:09,600" in srt_fast
    assert "root" in srt_fast


def test_lyrics_endpoints_validation_conflict_and_romanize_cache(monkeypatch) -> None:
    track_id = uuid4()
    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Lyrics API Test",
            artist="Tester",
            file_key=f"tracks/{track_id}/original.wav",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"v13b-{track_id}".encode()).hexdigest(),
            status="ready",
            stems_cached=False,
            song_dna={"bpm": 100.0},
        )
        db.add(track)
        db.commit()

    try:
        # 1. 400 when stems not cached
        r_no_stems = client.post(f"/api/tracks/{track_id}/lyrics", json={"language": "auto"})
        assert r_no_stems.status_code == 400

        # Add cached vocals stem
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            assert tr is not None
            tr.stems_cached = True
            db.add(
                TrackStem(
                    track_id=track_id,
                    model_name="htdemucs",
                    stem_name="vocals",
                    file_key=LocalDiskStorage.stem_key(track_id, "htdemucs", "vocals"),
                    rms_db=-16.0,
                )
            )
            db.commit()

        # 2. 202 queued + 409 duplicate active job
        with patch("app.api.routes.tracks._enqueue_lyrics_job"):
            r_ok = client.post(f"/api/tracks/{track_id}/lyrics", json={"language": "hi"})
            assert r_ok.status_code == 202
            assert r_ok.json()["status"] == "pending"

            r_dup = client.post(f"/api/tracks/{track_id}/lyrics", json={"language": "hi"})
            assert r_dup.status_code == 409

        # 3. Romanize cache hit after mocked Groq call
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            assert tr is not None
            tr.song_dna = {
                "bpm": 100.0,
                "lyrics": {
                    "version": "faster-whisper-1.2.1",
                    "model": "large-v3-turbo",
                    "requested_language": "hi",
                    "detected_language": "hi",
                    "language_probability": 0.99,
                    "low_confidence": False,
                    "cues": [{"id": 1, "start": 1.0, "end": 3.0, "text": "दिल", "words": []}],
                },
            }
            db.commit()

        from app.api.routes.tracks import get_settings

        fastapi_app.dependency_overrides[get_settings] = lambda: Settings(groq_api_key="test-key")
        try:
            with patch(
                "app.api.routes.tracks.romanize_and_translate_cues",
                return_value=[
                    {
                        "id": 1,
                        "start": 1.0,
                        "end": 3.0,
                        "text": "दिल",
                        "text_romanized": "Dil",
                        "text_english": "Heart",
                        "words": [],
                    }
                ],
            ) as mock_rom:
                r1 = client.post(f"/api/tracks/{track_id}/lyrics/romanize")
                assert r1.status_code == 200
                assert r1.json()["cached"] is False
                assert mock_rom.call_count == 1

                r2 = client.post(f"/api/tracks/{track_id}/lyrics/romanize")
                assert r2.status_code == 200
                assert r2.json()["cached"] is True
                assert mock_rom.call_count == 1

            r_exp = client.get(
                f"/api/tracks/{track_id}/lyrics/export?format=lrc&tempo_ratio=0.5&mode=romanized"
            )
            assert r_exp.status_code == 200
            assert "[00:02.00]Dil" in r_exp.text
        finally:
            fastapi_app.dependency_overrides.clear()
    finally:
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
                db.commit()
