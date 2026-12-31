from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.db.models import Track


def update_song_dna(
    db: Session,
    track_id: UUID,
    mutator: Callable[[dict[str, Any]], Any],
    *,
    commit: bool = True,
) -> Track | None:
    """Lock the Track row FOR UPDATE, merge into fresh song_dna, and optionally commit."""
    stmt = (
        select(Track)
        .where(Track.id == track_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    track = db.scalars(stmt).first()
    if track is None:
        return None

    fresh_dna = dict(track.song_dna or {})
    mutator(fresh_dna)
    track.song_dna = fresh_dna
    flag_modified(track, "song_dna")
    if commit:
        db.commit()
        db.refresh(track)
    return track
