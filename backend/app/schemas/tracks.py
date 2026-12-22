from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class TrackStemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    stem_name: str
    model_name: str
    rms_db: float


class TrackRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    artist: str | None
    source_type: str
    status: str
    file_size_bytes: int
    sample_rate: int | None
    channels: int | None
    content_hash: str
    analysis_version: str | None
    song_dna: dict[str, Any] | None
    waveform_peaks: dict[str, Any] | None
    stems_cached: bool
    stems: list[TrackStemRead] = Field(default_factory=list)
    created_at: datetime


class TrackUploadResponse(BaseModel):
    track_id: UUID
    job_id: UUID | None = None
    duplicate: bool = False
    track: TrackRead


class SeparateStemsResponse(BaseModel):
    track_id: UUID
    job_id: UUID | None = None
    already_cached: bool = False
