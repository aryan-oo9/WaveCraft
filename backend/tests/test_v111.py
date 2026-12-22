from __future__ import annotations

import hashlib
from uuid import uuid4

import numpy as np
import soundfile as sf
from fastapi.testclient import TestClient

from app.audio.adaptive import resolve_remix_plan
from app.core.config import get_settings
from app.core.storage import LocalDiskStorage
from app.db.models import Remix, Render, Track
from app.db.session import SessionLocal
from app.main import app
from app.schemas.intent import Intent, IntentAmbienceItem
from app.schemas.remix import RemixPlan

client = TestClient(app)


def test_multiformat_remix_audio_download_and_validation() -> None:
    settings = get_settings()
    storage = LocalDiskStorage(settings.storage_path)
    track_id = uuid4()
    render_id = uuid4()
    remix_id = uuid4()
    render_hash = hashlib.sha256(f"v111-{remix_id}".encode()).hexdigest()
    output_key = storage.remix_key(track_id, render_hash)
    flac_path = storage.resolve_key(output_key)
    flac_path.parent.mkdir(parents=True, exist_ok=True)

    sr = 44100
    t = np.linspace(0, 0.5, int(sr * 0.5), endpoint=False, dtype=np.float32)
    stereo = np.stack([0.2 * np.sin(2 * np.pi * 440 * t)] * 2, axis=1)
    with flac_path.open("wb") as f:
        sf.write(f, stereo, sr, format="FLAC", subtype="PCM_24")

    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Export Test",
            artist="Tester",
            file_key=f"tracks/{track_id}.wav",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"trk-{track_id}".encode()).hexdigest(),
            status="ready",
        )
        render = Render(
            id=render_id,
            track_id=track_id,
            render_hash=render_hash,
            remix_plan=RemixPlan().model_dump(mode="json"),
            engine_version="0.4.0",
            status="completed",
            output_file_key=output_key,
        )
        remix = Remix(
            id=remix_id,
            track_id=track_id,
            render_id=render_id,
            mode="preset",
            rule_traces=[],
        )
        db.add_all([track, render, remix])
        db.commit()

    try:
        r_flac = client.get(f"/api/remixes/{remix_id}/audio?format=flac&download=1")
        assert r_flac.status_code == 200
        assert r_flac.headers["content-type"].startswith("audio/flac")
        assert "attachment;" in r_flac.headers.get("content-disposition", "")

        r_wav = client.get(f"/api/remixes/{remix_id}/audio?format=wav&download=1")
        assert r_wav.status_code == 200
        assert r_wav.headers["content-type"].startswith("audio/wav")
        assert "attachment;" in r_wav.headers.get("content-disposition", "")

        r_mp3_192 = client.get(
            f"/api/remixes/{remix_id}/audio?format=mp3&bitrate=192k&download=1"
        )
        assert r_mp3_192.status_code == 200
        assert r_mp3_192.headers["content-type"].startswith("audio/mpeg")

        r_mp3_320 = client.get(
            f"/api/remixes/{remix_id}/audio?format=mp3&bitrate=320k&download=1"
        )
        assert r_mp3_320.status_code == 200
        assert r_mp3_320.headers["content-type"].startswith("audio/mpeg")

        r_bad_fmt = client.get(f"/api/remixes/{remix_id}/audio?format=aac&download=1")
        assert r_bad_fmt.status_code == 422

        r_bad_br = client.get(
            f"/api/remixes/{remix_id}/audio?format=mp3&bitrate=128k&download=1"
        )
        assert r_bad_br.status_code == 422
    finally:
        with SessionLocal() as db:
            rx = db.get(Remix, remix_id)
            if rx is not None:
                db.delete(rx)
            rn = db.get(Render, render_id)
            if rn is not None:
                db.delete(rn)
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
            db.commit()
        storage.delete(output_key)


def test_audible_default_ambience_levels() -> None:
    intent = Intent(
        style="slowed_reverb",
        ambience=[IntentAmbienceItem(name="light_rain", level="medium")],
    )
    plan, _ = resolve_remix_plan(
        intent,
        {
            "bpm": 100.0,
            "bass_energy_ratio": 0.60,
            "onset_density": 2.5,
            "spectral_centroid_hz": 2000.0,
            "vocal_ratio": 0.45,
        },
    )
    assert len(plan.ambience) == 1
    assert plan.ambience[0].relative_db > -18.0
