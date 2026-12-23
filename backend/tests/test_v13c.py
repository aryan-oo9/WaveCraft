from __future__ import annotations

import hashlib
import subprocess
from pathlib import Path
from uuid import uuid4

from fastapi.testclient import TestClient
from mutagen.id3 import APIC, ID3, TALB, TCON, TDRC, TIT2, TPE1

from app.audio.metadata import MAX_COVER_BYTES, extract_audio_metadata
from app.audio.render import ENGINE_VERSION
from app.db.models import Remix, Render, Track
from app.db.session import SessionLocal
from app.main import app
from app.schemas.remix import RemixPlan

client = TestClient(app)


def test_extract_audio_metadata_corrupt_untagged_and_valid_id3(tmp_path: Path) -> None:
    # 1. Corrupt / non-audio file never raises
    corrupt = tmp_path / "corrupt.mp3"
    corrupt.write_bytes(b"not-a-valid-mp3-header")
    meta_bad = extract_audio_metadata(corrupt)
    assert meta_bad["title"] is None
    assert meta_bad["cover_bytes"] is None

    # 2. Valid ID3 tags + JPEG cover art
    base_mp3 = tmp_path / "base.mp3"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=0.2",
            "-c:a",
            "libmp3lame",
            "-q:a",
            "9",
            str(base_mp3),
        ],
        check=True,
        capture_output=True,
    )
    mp3_tagged = tmp_path / "tagged.mp3"
    mp3_tagged.write_bytes(base_mp3.read_bytes())
    tags = ID3()
    tags.add(TIT2(encoding=3, text="Test Song"))
    tags.add(TPE1(encoding=3, text="Test Artist"))
    tags.add(TALB(encoding=3, text="Test Album"))
    tags.add(TDRC(encoding=3, text="2025"))
    tags.add(TCON(encoding=3, text="Lo-Fi"))
    tags.add(APIC(encoding=3, mime="image/jpeg", type=3, desc="Cover", data=b"\xff\xd8\xff\xe0jpg"))
    tags.save(mp3_tagged)

    meta_ok = extract_audio_metadata(mp3_tagged)
    assert meta_ok["title"] == "Test Song"
    assert meta_ok["artist"] == "Test Artist"
    assert meta_ok["album"] == "Test Album"
    assert meta_ok["year"] == "2025"
    assert meta_ok["genre"] == "Lo-Fi"
    assert meta_ok["cover_mime"] == "image/jpeg"
    assert meta_ok["cover_bytes"] == b"\xff\xd8\xff\xe0jpg"

    # 3. Oversized (> 5 MB) cover art is safely dropped
    mp3_big = tmp_path / "big_cover.mp3"
    mp3_big.write_bytes(base_mp3.read_bytes())
    tags_big = ID3()
    tags_big.add(TIT2(encoding=3, text="Big Cover"))
    tags_big.add(
        APIC(
            encoding=3,
            mime="image/png",
            type=3,
            desc="Big",
            data=b"0" * (MAX_COVER_BYTES + 10),
        )
    )
    tags_big.save(mp3_big)
    meta_big = extract_audio_metadata(mp3_big)
    assert meta_big["title"] == "Big Cover"
    assert meta_big["cover_bytes"] is None


def test_recipe_export_and_validate_endpoints() -> None:
    track_id = uuid4()
    render_id = uuid4()
    remix_id = uuid4()
    render_hash = hashlib.sha256(f"v13c-{remix_id}".encode()).hexdigest()

    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Recipe Song",
            artist="Tester",
            file_key=f"tracks/{track_id}/original.wav",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"trk-{track_id}".encode()).hexdigest(),
            status="ready",
            song_dna={"bpm": 110.0, "musical_key": "C minor"},
        )
        render = Render(
            id=render_id,
            track_id=track_id,
            render_hash=render_hash,
            remix_plan=RemixPlan().model_dump(mode="json"),
            engine_version=ENGINE_VERSION,
            status="completed",
            output_file_key=f"remixes/{track_id}/{render_hash}.flac",
        )
        remix = Remix(
            id=remix_id,
            track_id=track_id,
            render_id=render_id,
            mode="preset",
            intent={"style": "slowed_reverb"},
            rule_traces=[],
        )
        db.add_all([track, render, remix])
        db.commit()

    try:
        r_exp = client.get(f"/api/remixes/{remix_id}/recipe")
        assert r_exp.status_code == 200
        assert "attachment;" in r_exp.headers.get("content-disposition", "")
        raw_text = r_exp.text
        assert str(track_id) not in raw_text
        assert str(remix_id) not in raw_text
        assert "tracks/" not in raw_text

        recipe_obj = r_exp.json()
        assert recipe_obj["wavecraft_recipe_version"] == 1
        assert recipe_obj["engine_version"] == ENGINE_VERSION

        # Valid same-version recipe
        r_val = client.post("/api/recipes/validate", json=recipe_obj)
        assert r_val.status_code == 200
        assert r_val.json()["valid"] is True
        assert r_val.json()["warnings"] == []

        # Version mismatch produces warning
        old_recipe = dict(recipe_obj)
        old_recipe["engine_version"] = "0.4.0"
        r_warn = client.post("/api/recipes/validate", json=old_recipe)
        assert r_warn.status_code == 200
        assert len(r_warn.json()["warnings"]) == 1

        # Invalid out-of-range plan returns 422
        bad_recipe = dict(recipe_obj)
        bad_recipe["plan"] = {"time_pitch": {"mode": "varispeed", "tempo_ratio": 9.9}}
        r_bad = client.post("/api/recipes/validate", json=bad_recipe)
        assert r_bad.status_code == 422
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
