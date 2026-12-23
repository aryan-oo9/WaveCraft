from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import PromptExample


def retrieve_similar_examples(
    db: Session,
    query_embedding: list[float],
    top_k: int = 4,
) -> list[dict[str, Any]]:
    """Retrieve top-k nearest prompt examples via pgvector cosine similarity."""
    if top_k <= 0:
        return []

    distance_expr = PromptExample.embedding.cosine_distance(query_embedding)
    try:
        rows = db.execute(
            select(
                PromptExample.prompt_text,
                PromptExample.intent,
                PromptExample.language,
                distance_expr.label("distance"),
            )
            .order_by(distance_expr.asc())
            .limit(top_k)
        ).all()
    except Exception:
        db.rollback()
        raise

    results: list[dict[str, Any]] = []
    for row in rows:
        distance = float(row.distance) if row.distance is not None else 1.0
        results.append(
            {
                "prompt_text": row.prompt_text,
                "intent": row.intent,
                "language": row.language,
                "similarity": round(max(0.0, 1.0 - distance), 4),
            }
        )
    return results
