from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class JobRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    job_type: str
    track_id: UUID
    render_id: UUID | None
    status: str
    stage: str
    progress_pct: int
    stage_timings: dict[str, Any] | None
    cancel_requested: bool
    error_message: str | None
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime
    updated_at: datetime
