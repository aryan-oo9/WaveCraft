from __future__ import annotations

import hashlib
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import numpy as np
import soundfile as sf

from app.audio.cache import compute_render_hash
from app.audio.render import render_audio
from app.audio.structure import STRUCTURE_VERSION
from app.core.storage import LocalDiskStorage
from app.db.models import Job, JobStage, Track, TrackStem
from app.db.session import SessionLocal
from app.schemas.remix import RemixPlan, SectionAwarePlan
from app.workers.tasks import analyze_structure_job


def test_section_aware_widens_chorus_over_verse_without_clipping(tmp_path: Path) -> None:
    sr = 44100
    dur = 8.0
    t = np.linspace(0.0, dur, int(sr * dur), endpoint=False, dtype=np.float32)
    left = 0.25 * np.sin(2.0 * np.pi * 220.0 * t)
    right = 0.25 * np.cos(2.0 * np.pi * 330.0 * t)
    src = tmp_path / "sec.wav"
    sf.write(src, np.stack([left, right], axis=1), sr, subtype="FLOAT")

    segments = [
        {"start": 0.0, "end": 4.0, "label": "verse"},
        {"start": 4.0, "end": 8.0, "label": "chorus"},
    ]
    plan = RemixPlan(
        section_aware=SectionAwarePlan(
            enabled=True, chorus_width_boost=0.30, chorus_reverb_boost=0.15, verse_trim_db=-1.0
        )
    )
    res = render_audio(src, plan, segments=segments)
    assert res.true_peak_dbtp <= -1.49
    assert "section_aware" in res.stage_timings

    # Compare side-channel RMS in mid-verse (1.5..2.5s) vs mid-chorus (5.5..6.5s)
    verse_slice = res.audio[int(1.5 * sr) : int(2.5 * sr)]
    chorus_slice = res.audio[int(5.5 * sr) : int(6.5 * sr)]
    verse_side = 0.5 * (verse_slice[:, 0] - verse_slice[:, 1])
    chorus_side = 0.5 * (chorus_slice[:, 0] - chorus_slice[:, 1])
    verse_side_rms = float(np.sqrt(np.mean(verse_side**2)))
    chorus_side_rms = float(np.sqrt(np.mean(chorus_side**2)))
    assert chorus_side_rms > verse_side_rms * 1.15


def test_render_hash_changes_only_when_section_aware_enabled() -> None:
    segs = [{"start": 0.0, "end": 12.0, "label": "chorus"}]
    plan_off = RemixPlan(section_aware=SectionAwarePlan(enabled=False))
    plan_on = RemixPlan(section_aware=SectionAwarePlan(enabled=True))

    h_off_1 = compute_render_hash("hash1", plan_off, segments=None)
    h_off_2 = compute_render_hash("hash1", plan_off, segments=segs)
    assert h_off_1 == h_off_2

    h_on_1 = compute_render_hash("hash1", plan_on, segments=segs)
    h_on_2 = compute_render_hash(
        "hash1", plan_on, segments=[{"start": 0.0, "end": 15.0, "label": "chorus"}]
    )
    assert h_on_1 != h_off_1
    assert h_on_1 != h_on_2


def test_analyze_structure_job_updates_song_dna_and_chorus_preview(tmp_path: Path) -> None:
    track_id = uuid4()
    job_id = uuid4()
    stems_dir = tmp_path / "stems" / str(track_id) / "htdemucs"
    stems_dir.mkdir(parents=True)
    for stem_name in ("vocals", "drums", "bass", "other"):
        (stems_dir / f"{stem_name}.flac").write_bytes(b"fake")

    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Struct Test",
            artist="Tester",
            file_key=f"tracks/{track_id}/original.wav",
            file_size_bytes=1024,
            content_hash=hashlib.sha256(f"v13a-{track_id}".encode()).hexdigest(),
            status="ready",
            stems_cached=True,
            song_dna={"bpm": 156.0, "preview_start_sec": 10.0, "beat_times": [0.1, 0.5]},
        )
        db.add(track)
        db.flush()
        for stem_name in ("vocals", "drums", "bass", "other"):
            db.add(
                TrackStem(
                    track_id=track_id,
                    model_name="htdemucs",
                    stem_name=stem_name,
                    file_key=LocalDiskStorage.stem_key(track_id, "htdemucs", stem_name),
                    rms_db=-18.0,
                )
            )
        job = Job(
            id=job_id,
            job_type="analyze_structure",
            track_id=track_id,
            status="pending",
            stage=JobStage.QUEUED,
            progress_pct=0,
        )
        db.add(job)
        db.commit()

    mock_struct = {
        "bpm": 78.0,
        "beats": [0.25, 1.02, 1.79],
        "downbeats": [0.25],
        "segments": [
            {"start": 0.0, "end": 18.0, "label": "intro"},
            {"start": 18.0, "end": 42.0, "label": "verse"},
            {"start": 42.0, "end": 68.0, "label": "chorus"},
        ],
        "elapsed_sec": 12.5,
        "peak_vram_gb": 0.89,
    }

    try:
        with (
            patch(
                "app.workers.tasks.analyze_structure_from_stems",
                return_value=mock_struct,
            ),
            patch("app.workers.tasks.publish_job_event"),
        ):
            analyze_structure_job(str(job_id))

        with SessionLocal() as db:
            refreshed_track = db.get(Track, track_id)
            refreshed_job = db.get(Job, job_id)
            assert refreshed_track is not None
            assert refreshed_job is not None
            assert refreshed_job.status == "completed"
            dna = refreshed_track.song_dna
            assert dna is not None
            assert dna["structure_version"] == STRUCTURE_VERSION
            assert dna["bpm"] == 78.0
            assert dna["preview_start_sec"] == 42.0
            assert len(dna["segments"]) == 3
            assert dna["beat_times"] == [0.25, 1.02, 1.79]
    finally:
        with SessionLocal() as db:
            tr = db.get(Track, track_id)
            if tr is not None:
                db.delete(tr)
                db.commit()
