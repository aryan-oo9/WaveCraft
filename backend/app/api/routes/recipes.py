from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Annotated, Any
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.audio.render import ENGINE_VERSION
from app.db.models import Remix
from app.db.session import get_db
from app.schemas.recipe import RecipeSourceHint, RemixRecipe
from app.schemas.remix import RemixPlan

router = APIRouter(prefix="/api", tags=["recipes"])


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug[:64] or "wavecraft"


@router.get("/remixes/{remix_id}/recipe")
def export_remix_recipe(
    remix_id: UUID,
    db: Annotated[Session, Depends(get_db)],
) -> Response:
    remix = db.scalar(
        select(Remix)
        .options(selectinload(Remix.render), selectinload(Remix.track))
        .where(Remix.id == remix_id)
    )
    if remix is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Remix not found")

    track = remix.track
    render = remix.render
    dna = (track.song_dna if track else None) or {}
    style_name = (remix.intent or {}).get("style") if isinstance(remix.intent, dict) else None
    recipe_name = style_name or remix.mode
    source_hint = (
        RecipeSourceHint(
            title=track.title,
            bpm=float(dna["bpm"]) if dna.get("bpm") else None,
            key=str(dna["musical_key"]) if dna.get("musical_key") else None,
        )
        if track is not None
        else None
    )

    recipe = RemixRecipe(
        wavecraft_recipe_version=1,
        engine_version=render.engine_version,
        schema_version=2,
        exported_at=datetime.now(UTC).isoformat(),
        name=recipe_name,
        prompt_text=remix.prompt_text,
        source_hint=source_hint,
        plan=RemixPlan.model_validate(render.remix_plan),
    )
    slug = _slugify(f"{track.title if track else 'remix'}-{recipe_name}")
    filename = f"{slug}-recipe.json"
    encoded = quote(filename)
    return Response(
        content=recipe.model_dump_json(indent=2),
        media_type="application/json; charset=utf-8",
        headers={
            "Content-Disposition": (
                f'attachment; filename="{filename}"; filename*=UTF-8\'\'{encoded}'
            )
        },
    )


@router.post("/recipes/validate")
def validate_remix_recipe(recipe: RemixRecipe) -> dict[str, Any]:
    warnings: list[str] = []
    if recipe.engine_version != ENGINE_VERSION:
        warnings.append(
            f"Recipe was exported on engine v{recipe.engine_version} "
            f"(current engine is v{ENGINE_VERSION}); output may differ slightly."
        )
    if recipe.schema_version != 2:
        warnings.append(f"Unexpected recipe schema_version={recipe.schema_version}.")

    return {
        "valid": True,
        "plan": recipe.plan.model_dump(mode="json"),
        "warnings": warnings,
        "recipe": recipe.model_dump(mode="json"),
    }
