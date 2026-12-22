from __future__ import annotations

import hashlib
import json
import math
import sys
import uuid
from pathlib import Path

import httpx
import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

import app.main  # noqa: E402
from app.ai.cache import parse_prompt_with_cache  # noqa: E402
from app.ai.embeddings import DeterministicHashEmbedder  # noqa: E402
from app.core.config import Settings, get_settings  # noqa: E402
from app.db.models import Track  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.workers.tasks import render_remix_job  # noqa: E402


class FakeRedis:
    def __init__(self) -> None:
        self.store: dict[str, tuple[str, int | None]] = {}

    def get(self, key: str) -> str | None:
        entry = self.store.get(key)
        return entry[0] if entry is not None else None

    def set(self, key: str, value: str, ex: int | None = None) -> bool:
        self.store[key] = (value, ex)
        return True


def _make_wav(
    path: Path, freq_hz: float = 440.0, duration_sec: float = 2.0, sr: int = 44100
) -> Path:
    t = np.linspace(0.0, duration_sec, int(sr * duration_sec), endpoint=False, dtype=np.float32)
    wave = (0.3 * np.sin(2.0 * math.pi * freq_hz * t)).astype(np.float32)
    with path.open("wb") as f:
        sf.write(f, np.column_stack([wave, wave]), sr, format="WAV", subtype="PCM_16")
    return path


def _create_track_in_db(
    storage_dir: Path,
    title: str,
    song_dna: dict,
    freq_hz: float,
) -> Track:
    track_id = uuid.uuid4()
    file_key = f"tracks/{track_id}/original.wav"
    wav_path = storage_dir / file_key
    wav_path.parent.mkdir(parents=True, exist_ok=True)
    _make_wav(wav_path, freq_hz=freq_hz)
    content_hash = hashlib.sha256(wav_path.read_bytes()).hexdigest()

    track = Track(
        id=track_id,
        title=title,
        artist="Tester",
        source_type="upload",
        status="ready",
        file_key=file_key,
        file_size_bytes=wav_path.stat().st_size,
        content_hash=content_hash,
        analysis_version="1.0",
        song_dna=song_dna,
        stems_cached=False,
    )
    with SessionLocal() as db:
        existing = db.query(Track).filter(Track.content_hash == content_hash).first()
        if existing is not None:
            db.delete(existing)
            db.flush()
        db.add(track)
        db.commit()
        db.refresh(track)
    return track


def test_prompt_planning_endpoint_redis_cache_and_dna_adaptation(
    tmp_path: Path, monkeypatch
) -> None:
    storage_dir = tmp_path / "storage"
    assets_dir = tmp_path / "assets"
    (assets_dir / "ambience").mkdir(parents=True)
    rain_wav = _make_wav(tmp_path / "rain_tmp.wav", freq_hz=220.0, duration_sec=2.0)
    rain_data, rain_sr = sf.read(str(rain_wav), dtype="float32")
    sf.write(str(assets_dir / "ambience" / "light_rain.flac"), rain_data, rain_sr, format="FLAC")

    track_a = _create_track_in_db(
        storage_dir,
        "Heavy Bass Punjabi",
        {
            "bpm": 116.0,
            "bass_energy_ratio": 0.80,
            "onset_density": 4.7,
            "spectral_centroid_hz": 2500.0,
            "vocal_ratio": 0.36,
        },
        freq_hz=440.0,
    )
    track_b = _create_track_in_db(
        storage_dir,
        "Slow Acoustic Ballad",
        {
            "bpm": 72.0,
            "bass_energy_ratio": 0.46,
            "onset_density": 1.6,
            "spectral_centroid_hz": 1700.0,
            "vocal_ratio": 0.50,
        },
        freq_hz=550.0,
    )

    test_settings = Settings(
        storage_root=str(storage_dir),
        assets_root=str(assets_dir),
        groq_api_key="test-groq-key",
        groq_model="openai/gpt-oss-20b",
    )
    app.main.app.dependency_overrides[get_settings] = lambda: test_settings
    monkeypatch.setattr("app.workers.tasks.get_settings", lambda: test_settings)

    enqueued: list[str] = []
    monkeypatch.setattr(
        "app.api.routes.remixes._enqueue_render_job",
        lambda settings, job_id: enqueued.append(str(job_id)),
    )

    fake_redis = FakeRedis()
    embedder = DeterministicHashEmbedder()
    groq_calls = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal groq_calls
        groq_calls += 1
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "style": "slowed_reverb",
                                    "intensity": 0.7,
                                    "vocals": "softer",
                                    "bass": "keep",
                                    "reverb_feel": "headphone_light",
                                    "ambience": [{"name": "light_rain", "level": "medium"}],
                                    "spatial_8d": False,
                                    "explicit_tempo_ratio": None,
                                }
                            )
                        }
                    }
                ]
            },
        )

    mock_http = httpx.Client(transport=httpx.MockTransport(handler))

    def fake_parse_with_cache(**kwargs):
        return parse_prompt_with_cache(
            prompt=kwargs["prompt"],
            db=kwargs["db"],
            available_ambience=kwargs["available_ambience"],
            embedder=embedder,
            groq_client=mock_http,
            redis_client=fake_redis,
            settings=test_settings,
        )

    monkeypatch.setattr("app.api.routes.remixes.parse_prompt_with_cache", fake_parse_with_cache)

    try:
        with TestClient(app.main.app) as client:
            # Blank prompt -> 422
            bad_resp = client.post(
                f"/api/tracks/{track_a.id}/plans",
                json={"prompt": "   "},
            )
            assert bad_resp.status_code == 422

            # 1. First prompt call -> hits mocked Groq, caches intent
            prompt_text = "Late night baarish vibe, awaz soft kar"
            r1 = client.post(f"/api/tracks/{track_a.id}/plans", json={"prompt": prompt_text})
            assert r1.status_code == 200
            b1 = r1.json()
            assert b1["provider"] == "groq"
            assert b1["cached"] is False
            assert b1["intent"]["style"] == "slowed_reverb"
            assert groq_calls == 1

            # 2. Second identical prompt on track B -> hits Redis cache (no Groq call),
            # yet adapts uniquely to track B's Song DNA!
            r2 = client.post(f"/api/tracks/{track_b.id}/plans", json={"prompt": prompt_text})
            assert r2.status_code == 200
            b2 = r2.json()
            assert b2["provider"] == "groq"
            assert b2["cached"] is True
            assert groq_calls == 1

            assert (
                b1["remix_plan"]["reverb"]["highpass_hz"]
                > b2["remix_plan"]["reverb"]["highpass_hz"]
            )
            assert (
                b2["remix_plan"]["time_pitch"]["tempo_ratio"]
                > b1["remix_plan"]["time_pitch"]["tempo_ratio"]
            )
            assert b1["rule_traces"] != b2["rule_traces"]

            # 3. Persist and render remix with mode="prompt" and prompt_text
            # (reset vocals=1.0 so unity stem bypass works without Demucs stems)
            plan_for_render = dict(b1["remix_plan"])
            plan_for_render["stems"] = {"vocals": 1.0, "drums": 1.0, "bass": 1.0, "other": 1.0}
            rem_resp = client.post(
                f"/api/tracks/{track_a.id}/remixes",
                json={
                    "remix_plan": plan_for_render,
                    "mode": "prompt",
                    "prompt_text": prompt_text,
                    "intent": b1["intent"],
                    "rule_traces": b1["rule_traces"],
                },
            )
            assert rem_resp.status_code == 202
            remix_id = rem_resp.json()["remix_id"]
            job_id = rem_resp.json()["job_id"]
            assert enqueued == [job_id]

            render_remix_job(job_id)

            hist = client.get(f"/api/tracks/{track_a.id}/remixes").json()
            assert len(hist) == 1
            assert hist[0]["id"] == remix_id
            assert hist[0]["mode"] == "prompt"
            assert hist[0]["prompt_text"] == prompt_text
            assert hist[0]["render"]["status"] == "completed"
    finally:
        with SessionLocal() as db:
            for tid in (track_a.id, track_b.id):
                row = db.get(Track, tid)
                if row is not None:
                    db.delete(row)
            db.commit()
        app.main.app.dependency_overrides.clear()

    assert "torch" not in sys.modules
    assert "sentence_transformers" not in sys.modules


def test_transient_groq_error_does_not_poison_redis_cache() -> None:
    fake_redis = FakeRedis()
    embedder = DeterministicHashEmbedder()
    cfg = Settings(groq_api_key="test-key", groq_model="openai/gpt-oss-20b")
    attempt = 0

    def flaky_handler(request: httpx.Request) -> httpx.Response:
        nonlocal attempt
        attempt += 1
        if attempt == 1:
            return httpx.Response(429, json={"error": "rate_limited"})
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "style": "speed_up",
                                    "intensity": 0.7,
                                    "vocals": "keep",
                                    "bass": "more",
                                    "reverb_feel": "none",
                                    "ambience": [],
                                    "spatial_8d": False,
                                    "explicit_tempo_ratio": None,
                                }
                            )
                        }
                    }
                ]
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(flaky_handler))

    # First call hits 429 -> falls back offline and MUST NOT cache
    res1, cached1 = parse_prompt_with_cache(
        prompt="gym speed up heavy bass",
        db=None,
        available_ambience=[],
        embedder=embedder,
        groq_client=client,
        redis_client=fake_redis,
        settings=cfg,
    )
    assert res1.provider == "offline_fallback"
    assert res1.fallback_reason == "groq_http_429"
    assert cached1 is False
    assert len(fake_redis.store) == 0

    # Second call retries Groq cleanly and caches on success
    res2, cached2 = parse_prompt_with_cache(
        prompt="gym speed up heavy bass",
        db=None,
        available_ambience=[],
        embedder=embedder,
        groq_client=client,
        redis_client=fake_redis,
        settings=cfg,
    )
    assert res2.provider == "groq"
    assert cached2 is False
    assert len(fake_redis.store) == 1

    # Third call hits Redis cache
    res3, cached3 = parse_prompt_with_cache(
        prompt="gym speed up heavy bass",
        db=None,
        available_ambience=[],
        embedder=embedder,
        groq_client=client,
        redis_client=fake_redis,
        settings=cfg,
    )
    assert res3.provider == "groq"
    assert cached3 is True
    assert attempt == 2
