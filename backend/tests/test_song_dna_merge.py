from __future__ import annotations

import uuid

from app.db.models import Track
from app.db.session import SessionLocal
from app.db.song_dna import update_song_dna


def test_update_song_dna_preserves_concurrent_subkeys() -> None:
    track_id = uuid.uuid4()
    with SessionLocal() as setup_db:
        setup_db.add(
            Track(
                id=track_id,
                title="Merge Test",
                artist="Tester",
                file_key=f"tracks/{track_id}/orig.wav",
                file_size_bytes=16,
                sample_rate=44100,
                channels=2,
                content_hash=f"merge_{track_id.hex}",
                status="ready",
                song_dna={"bpm": 120.0, "metadata": {"title": "Merge Test"}},
            )
        )
        setup_db.commit()

    try:
        # Session A loads the track first (stale snapshot in identity map)
        with SessionLocal() as db_a:
            stale_track = db_a.get(Track, track_id)
            assert stale_track is not None
            assert stale_track.song_dna is not None
            assert "segments" not in stale_track.song_dna

            # Session B concurrently updates segments + metadata
            with SessionLocal() as db_b:
                update_song_dna(
                    db_b,
                    track_id,
                    lambda dna: dna.update(
                        {
                            "segments": [{"start": 0.0, "end": 12.0, "label": "intro"}],
                            "metadata": {**(dna.get("metadata") or {}), "album": "Test Album"},
                        }
                    ),
                )

            # Session A now updates lyrics using update_song_dna (must not wipe Session B's keys)
            update_song_dna(
                db_a,
                track_id,
                lambda dna: dna.update({"lyrics": {"source": "whisper", "cues": [{"id": 1}]}}),
            )

        with SessionLocal() as verify_db:
            final_track = verify_db.get(Track, track_id)
            assert final_track is not None
            dna = final_track.song_dna or {}
            assert dna.get("bpm") == 120.0
            assert dna.get("segments") == [{"start": 0.0, "end": 12.0, "label": "intro"}]
            assert dna.get("metadata", {}).get("album") == "Test Album"
            assert dna.get("lyrics", {}).get("source") == "whisper"
    finally:
        with SessionLocal() as cleanup_db:
            row = cleanup_db.get(Track, track_id)
            if row is not None:
                cleanup_db.delete(row)
                cleanup_db.commit()
