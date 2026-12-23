from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.remix import RemixPlan


class RecipeSourceHint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str | None = None
    bpm: float | None = None
    key: str | None = None


class RemixRecipe(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wavecraft_recipe_version: Literal[1] = 1
    engine_version: str
    schema_version: int = 2
    exported_at: str
    name: str | None = None
    prompt_text: str | None = None
    source_hint: RecipeSourceHint | None = None
    plan: RemixPlan
