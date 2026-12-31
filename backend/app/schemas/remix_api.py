from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.intent import Intent, SpatialMode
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


class PresetCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=500)
    kind: Literal["adaptive", "fixed"]
    intent: Intent | None = None
    remix_plan: RemixPlan | None = None

    @model_validator(mode="after")
    def _validate_kind_payload(self) -> PresetCreateRequest:
        if self.kind == "adaptive" and self.intent is None:
            raise ValueError("intent is required for adaptive presets")
        if self.kind == "fixed" and self.remix_plan is None:
            raise ValueError("remix_plan is required for fixed presets")
        return self


class TrackBpmUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bpm: float = Field(ge=30.0, le=300.0)


class PlanCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preset_id: UUID | None = None
    intent: Intent | None = None
    prompt: str | None = None
    spatial_mode: SpatialMode | None = None
    spatial_8d: bool | None = None

    @model_validator(mode="after")
    def _validate_one_input(self) -> PlanCreateRequest:
        provided = sum(
            1 for item in (self.preset_id, self.intent, self.prompt) if item is not None
        )
        if provided != 1:
            raise ValueError("Provide exactly one of preset_id, intent, or prompt")
        if self.prompt is not None and not self.prompt.strip():
            raise ValueError("prompt cannot be blank")
        return self


class RagExampleOut(BaseModel):
    prompt_text: str
    language: str
    similarity: float


class PlanCreateResponse(BaseModel):
    remix_plan: RemixPlan
    intent: Intent | None = None
    rule_traces: list[str]
    provider: Literal["groq", "offline_fallback"] | None = None
    cached: bool = False
    fallback_reason: str | None = None
    rag_examples: list[RagExampleOut] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    latency_ms: int | None = None


class RemixCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    remix_plan: RemixPlan
    mode: Literal["preset", "knobs", "prompt"] = "preset"
    prompt_text: str | None = None
    intent: dict[str, Any] | None = None
    rule_traces: list[str] = Field(default_factory=list)
    preview: bool = False


class RemixCreateResponse(BaseModel):
    remix_id: UUID
    render_id: UUID
    job_id: UUID | None = None
    cache_hit: bool = False
    status: str
    render_hash: str
    preview: bool = False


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


class RemixRenameRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=120)

    @field_validator("name")
    @classmethod
    def _strip_non_empty(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Remix name cannot be blank")
        return cleaned
