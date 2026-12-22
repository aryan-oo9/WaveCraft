from __future__ import annotations

import logging
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ai.embeddings import (
    EmbeddingProvider,
    SentenceTransformerEmbedder,
)
from app.ai.examples_data import SEED_PROMPT_EXAMPLES
from app.core.config import get_settings
from app.db.models import PromptExample
from app.db.session import SessionLocal
from app.schemas.intent import Intent

logger = logging.getLogger("wavecraft.ai.seed")


def seed_prompt_examples(
    db: Session,
    embedder: EmbeddingProvider | None = None,
) -> dict[str, int]:
    """Idempotently seed all curated prompt examples into pgvector."""
    if embedder is None:
        settings = get_settings()
        embedder = SentenceTransformerEmbedder(
            model_name=settings.embedding_model,
            device=settings.embedding_device,
        )

    existing_rows = {
        row.prompt_text: row for row in db.scalars(select(PromptExample)).all()
    }

    to_embed_items: list[dict] = []
    skipped = 0
    for item in SEED_PROMPT_EXAMPLES:
        prompt_text = item["prompt_text"]
        validated_intent = Intent.model_validate(item["intent"]).model_dump(mode="json")
        existing = existing_rows.get(prompt_text)
        if (
            existing is not None
            and existing.embedding_model == embedder.model_name
            and existing.intent == validated_intent
            and existing.language == item["language"]
        ):
            skipped += 1
            continue
        to_embed_items.append(
            {
                "prompt_text": prompt_text,
                "intent": validated_intent,
                "language": item["language"],
                "existing": existing,
            }
        )

    inserted = 0
    updated = 0
    if to_embed_items:
        vectors = embedder.embed_texts([item["prompt_text"] for item in to_embed_items])
        for item, vec in zip(to_embed_items, vectors, strict=True):
            existing = item["existing"]
            if existing is not None:
                existing.intent = item["intent"]
                existing.language = item["language"]
                existing.embedding = vec
                existing.embedding_model = embedder.model_name
                updated += 1
            else:
                db.add(
                    PromptExample(
                        id=uuid.uuid4(),
                        prompt_text=item["prompt_text"],
                        intent=item["intent"],
                        language=item["language"],
                        embedding=vec,
                        embedding_model=embedder.model_name,
                    )
                )
                inserted += 1
        db.commit()

    return {"inserted": inserted, "updated": updated, "skipped": skipped}


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(message)s")
    with SessionLocal() as db:
        counts = seed_prompt_examples(db)
    logger.info("Prompt examples seed summary: %s", counts)
    print(f"Seeded prompt_examples: {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
