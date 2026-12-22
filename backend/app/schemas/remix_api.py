from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.intent import Intent
from app.schemas.remix import RemixPlan


class PresetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    description: str
    kind: str
    is_system: bool
    intent: dict[str, Any] | None
    remix_plan: dict[str, Any] | None
    created_at: datetime


class PlanCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset_id: UUID | None = None
    intent: Intent | None = None

    @model_validator(mode="after")
    def _validate_one_input(self) -> PlanCreateRequest:
        if (self.preset_id is None) == (self.intent is None):
            raise ValueError("Provide exactly one of preset_id or intent")
        return self


class PlanCreateResponse(BaseModel):
    remix_plan: RemixPlan
    intent: Intent
    rule_traces: list[str]


class RemixCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    remix_plan: RemixPlan
    mode: Literal["preset", "knobs", "prompt"] = "preset"
    prompt_text: str | None = None
    intent: dict[str, Any] | None = None
    rule_traces: list[str] = Field(default_factory=list)


class RemixCreateResponse(BaseModel):
    remix_id: UUID
    render_id: UUID
    job_id: UUID | None = None
    cache_hit: bool = False
    status: str
    render_hash: str


class RenderSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    render_hash: str
    engine_version: str
    status: str
    output_file_key: str | None
    error_message: str | None
    remix_plan: dict[str, Any]


class RemixRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    track_id: UUID
    render_id: UUID
    mode: str
    prompt_text: str | None
    intent: dict[str, Any] | None
    rule_traces: list[str]
    created_at: datetime
    render: RenderSummary
