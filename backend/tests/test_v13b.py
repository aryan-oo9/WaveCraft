from __future__ import annotations

import hashlib
import json
import sys
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient

import app.main  # noqa: E402
import app.workers.cpu_worker  # noqa: E402
from app.audio.lyrics import (
    chunk_segments_to_cues,
    clean_track_title,
    fetch_lrclib_synced_lyrics,
    format_lrc,
    format_srt,
    romanize_and_translate_cues,
)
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

        # 1b. Unknown language/model rejected with 422; new codes + large-v3 accepted
        r_bad_lang = client.post(f"/api/tracks/{track_id}/lyrics", json={"language": "xx"})
        assert r_bad_lang.status_code == 422

        r_bad_model = client.post(
            f"/api/tracks/{track_id}/lyrics",
            json={"language": "mr", "model": "bad-model"},
        )
        assert r_bad_model.status_code == 422

        # 2. 202 queued + 409 duplicate active job (testing large-v3)
        with patch("app.api.routes.tracks._enqueue_lyrics_job") as mock_enqueue:
            r_ok = client.post(
                f"/api/tracks/{track_id}/lyrics",
                json={"language": "mr", "model": "large-v3"},
            )
            assert r_ok.status_code == 202
            assert r_ok.json()["status"] == "pending"
            assert mock_enqueue.call_args.args[2] == "mr"
            assert mock_enqueue.call_args.args[3] == "large-v3"

            r_dup = client.post(f"/api/tracks/{track_id}/lyrics", json={"language": "ja"})
            assert r_dup.status_code == 409

        # 2b. Custom .lrc import (invalid 422 + valid 200)
        r_bad_lrc = client.post(
            f"/api/tracks/{track_id}/lyrics/import",
            json={"lrc_text": "no timestamps here"},
        )
        assert r_bad_lrc.status_code == 422

        r_good_lrc = client.post(
            f"/api/tracks/{track_id}/lyrics/import",
            json={"lrc_text": "[00:05.00]First line\n[00:12.50]Second line"},
        )
        assert r_good_lrc.status_code == 200
        assert r_good_lrc.json()["source"] == "imported_lrc"
        assert len(r_good_lrc.json()["lyrics"]["cues"]) == 2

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


def test_lrclib_title_cleaner_parser_and_duration_guard() -> None:
    assert clean_track_title("Jhol (128kbit_Opus) ft. Annural [320kbps].opus") == "Jhol"
    assert clean_track_title("Aasa Kooda (From _Think Indie_)") == "Aasa Kooda"

    seen_params: list[dict[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_params.append(dict(request.url.params))
        # First call (track_name + artist_name) returns empty; retry with q= returns hit
        if "track_name" in request.url.params:
            return httpx.Response(200, json=[])
        return httpx.Response(
            200,
            json=[
                {
                    "trackName": "Wrong Length",
                    "duration": 180.0,
                    "syncedLyrics": "[00:10.00]Wrong song",
                },
                {
                    "trackName": "Right Song",
                    "artistName": "Artist",
                    "duration": 201.5,
                    "syncedLyrics": "[00:12.50]Line one\n[00:18.00]Line two",
                },
            ],
        )

    client_http = httpx.Client(transport=httpx.MockTransport(handler))
    res = fetch_lrclib_synced_lyrics(
        "Right Song (Official Video).mp3",
        artist="Some Artist",
        duration_sec=200.0,
        http_client=client_http,
    )
    assert res is not None
    assert len(seen_params) == 2
    assert seen_params[0]["track_name"] == "Right Song"
    assert seen_params[1]["q"] == "Right Song"
    assert res["source"] == "lrclib"
    assert len(res["cues"]) == 2
    assert res["cues"][0]["start"] == 12.5
    assert res["cues"][0]["end"] == 18.0


def test_orphan_one_word_tail_merge_and_sync_offset() -> None:
    words = [
        {"start": 10.0 + i * 0.35, "end": 10.25 + i * 0.35, "word": f" w{i}", "probability": 0.9}
        for i in range(10)
    ]
    cues = chunk_segments_to_cues(
        [{"start": 10.0, "end": 14.0, "text": "x", "words": words}],
        max_words=9,
        max_duration_sec=4.5,
        pause_split_sec=0.35,
    )
    assert len(cues) == 1
    assert cues[0]["text"].endswith("w9")

    lrc = format_lrc([{"id": 1, "start": 10.0, "end": 12.0, "text": "hi"}], 1.0, "original", -1.5)
    assert "[00:08.50]hi" in lrc


def test_batched_groq_romanization_reasoning_low_and_retry() -> None:
    cues = [
        {"id": i, "start": float(i), "end": float(i + 1), "text": f"दिल {i}"}
        for i in range(1, 31)
    ]
    calls: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        calls.append(body)
        items = body["messages"][1]["content"]
        req_items = json.loads(items)["items"]
        # Drop id=30 on first pass to trigger retry pass
        out_items = [
            {
                "id": it["id"],
                "romanized": f"Dil {it['id']}",
                "english": f"Heart {it['id']}",
            }
            for it in req_items
            if not (len(calls) == 2 and it["id"] == 30)
        ]
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps({"items": out_items})}}]},
        )

    mock_http = httpx.Client(transport=httpx.MockTransport(handler))
    out = romanize_and_translate_cues(
        cues,
        detected_language="hi",
        settings=Settings(groq_api_key="test-key", groq_lyrics_model="openai/gpt-oss-120b"),
        groq_client=mock_http,
    )
    assert len(calls) == 3  # 25 + 5 + 1 retry for id=30
    assert all(c.get("reasoning_effort") == "low" for c in calls)
    assert all(c.get("model") == "openai/gpt-oss-120b" for c in calls)
    assert out[-1]["text_romanized"] == "Dil 30"
    assert out[-1]["text_english"] == "Heart 30"


def test_groq_romanize_retries_and_splits_on_batch_failure() -> None:
    cues = [
        {"id": i, "start": float(i), "end": float(i) + 0.5, "text": f"ਮੁੰਡਾ {i}", "words": []}
        for i in range(1, 16)
    ]
    calls: list[int] = []
    seen_429 = False

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal seen_429
        body = json.loads(request.content.decode("utf-8"))
        req_items = json.loads(body["messages"][1]["content"])["items"]
        calls.append(len(req_items))

        # First call gets HTTP 429 -> automatic retry
        if not seen_429:
            seen_429 = True
            return httpx.Response(429, json={"error": {"message": "rate limited"}})

        # Full 15-cue batch returns truncated JSON -> triggers split-in-half fallback (7 + 8)
        if len(req_items) == 15:
            return httpx.Response(200, json={"choices": [{"message": {"content": '{"items": ['}}]})

        out_items = [
            {
                "id": it["id"],
                "romanized": f"Munda {it['id']}",
                "english": f"Boy {it['id']}",
            }
            for it in req_items
        ]
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": json.dumps({"items": out_items})}}]},
        )

    mock_http = httpx.Client(transport=httpx.MockTransport(handler))
    out = romanize_and_translate_cues(
        cues,
        detected_language="pa",
        settings=Settings(groq_api_key="test-key"),
        groq_client=mock_http,
        retry_backoff_sec=0.0,
    )
    assert seen_429 is True
    assert 7 in calls and 8 in calls
    assert len(out) == 15
    assert all(c["text_romanized"].startswith("Munda ") for c in out)
    assert all(c["text_english"].startswith("Boy ") for c in out)


def test_romanize_endpoint_reports_partial_status_when_some_cues_fail() -> None:
    track_id = uuid4()
    with SessionLocal() as db:
        db.add(
            Track(
                id=track_id,
                title="Vachari",
                artist="Test",
                file_key="tracks/vachari.mp3",
                file_size_bytes=100,
                content_hash=f"vachari-{track_id.hex}",
                status="ready",
                song_dna={
                    "lyrics": {
                        "version": "faster-whisper-1.2.1",
                        "source": "whisper",
                        "detected_language": "pa",
                        "low_confidence": False,
                        "cues": [
                            {"id": 1, "start": 1.0, "end": 2.0, "text": "ਦਿਲ", "words": []},
                            {"id": 2, "start": 2.0, "end": 3.0, "text": "ਰਾਤ", "words": []},
                        ],
                    }
                },
            )
        )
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
                    "end": 2.0,
                    "text": "ਦਿਲ",
                    "text_romanized": "Dil",
                    "text_english": "Heart",
                    "words": [],
                },
                {
                    "id": 2,
                    "start": 2.0,
                    "end": 3.0,
                    "text": "ਰਾਤ",
                    "words": [],
                },
            ],
        ):
            res = client.post(f"/api/tracks/{track_id}/lyrics/romanize")
            assert res.status_code == 200
            data = res.json()
            assert data["status"] == "partial"
            assert data["translated_count"] == 1
            assert data["untranslated_count"] == 1
    finally:
        fastapi_app.dependency_overrides.clear()
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
                db.commit()


def test_dual_source_lyrics_coexist_and_cache_per_source() -> None:
    from app.audio.lyrics import save_lyrics_source

    track_id = uuid4()
    wc_payload = {
        "version": "faster-whisper-1.2.1",
        "source": "whisper",
        "model": "large-v3-turbo",
        "requested_language": "pa",
        "detected_language": "pa",
        "language_probability": 0.96,
        "low_confidence": False,
        "sync_offset_sec": 0.0,
        "cues": [{"id": 1, "start": 0.5, "end": 2.5, "text": "ਦਿਲ", "words": []}],
    }
    dna: dict = {}
    save_lyrics_source(dna, "wc", wc_payload, make_active=True)

    with SessionLocal() as db:
        db.add(
            Track(
                id=track_id,
                title="Dual Source Test",
                artist="Test",
                file_key="tracks/dual.mp3",
                file_size_bytes=100,
                content_hash=f"dual-{track_id.hex}",
                status="ready",
                song_dna=dna,
            )
        )
        db.commit()

    from app.api.routes.tracks import get_settings

    fastapi_app.dependency_overrides[get_settings] = lambda: Settings(groq_api_key="test-key")
    try:
        # Import SRT into official without wiping wc
        srt_res = client.post(
            f"/api/tracks/{track_id}/lyrics/import",
            json={"lrc_text": "1\n00:00:01,000 --> 00:00:03,000\nਮੁੰਡਾ\n"},
        )
        assert srt_res.status_code == 200
        body = srt_res.json()
        assert body["source"] == "imported_srt"
        assert "official" in body["lyrics_sources"]
        assert "wc" in body["lyrics_sources"]
        assert body["lyrics_sources"]["wc"]["cues"][0]["text"] == "ਦਿਲ"

        # Romanize official -> caches on official only, does not call Groq on repeat
        with patch(
            "app.api.routes.tracks.romanize_and_translate_cues",
            return_value=[
                {
                    "id": 1,
                    "start": 1.0,
                    "end": 3.0,
                    "text": "ਮੁੰਡਾ",
                    "text_romanized": "Munda",
                    "text_english": "Boy",
                    "words": [],
                }
            ],
        ) as mock_rom:
            r1 = client.post(f"/api/tracks/{track_id}/lyrics/romanize?source=official")
            assert r1.status_code == 200
            assert r1.json()["cached"] is False
            assert mock_rom.call_count == 1

            r2 = client.post(
                f"/api/tracks/{track_id}/lyrics/romanize?source=official&target=english"
            )
            assert r2.status_code == 200
            assert r2.json()["cached"] is True
            assert mock_rom.call_count == 1

            # force=true re-runs Groq even when cached
            r3 = client.post(
                f"/api/tracks/{track_id}/lyrics/romanize?source=official&target=hinglish&force=true"
            )
            assert r3.status_code == 200
            assert r3.json()["cached"] is False
            assert mock_rom.call_count == 2

        # Switch back to wc and verify wc cues stayed untouched
        sw = client.patch(f"/api/tracks/{track_id}/lyrics/source", json={"source": "wc"})
        assert sw.status_code == 200
        assert sw.json()["active_source"] == "wc"
        assert sw.json()["lyrics"]["cues"][0]["text"] == "ਦਿਲ"
    finally:
        fastapi_app.dependency_overrides.clear()
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
                db.commit()
