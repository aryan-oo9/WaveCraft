from __future__ import annotations

import hashlib
import json
import logging
import time
from collections.abc import Iterable
from typing import Any

import httpx
import redis
from sqlalchemy.orm import Session

from app.ai.embeddings import EmbeddingProvider
from app.ai.graph import PromptParseResult, parse_prompt_to_intent
from app.core.config import Settings, get_settings
from app.schemas.intent import Intent

logger = logging.getLogger("wavecraft.ai.cache")

CACHE_KEY_PREFIX = "wavecraft:prompt_intent:v1:"
GROQ_TTL_SEC = 86400
OFFLINE_TTL_SEC = 3600


def build_prompt_cache_key(
    normalized_prompt: str,
    available_ambience: list[str],
    settings: Settings,
) -> str:
    model_tag = settings.groq_model if settings.groq_api_key.strip() else "offline"
    payload = f"{normalized_prompt}|{','.join(sorted(available_ambience))}|{model_tag}"
    digest = hashlib.sha256(payload.encode("utf-8")).hexdigest()
    return f"{CACHE_KEY_PREFIX}{digest}"


def parse_prompt_with_cache(
    prompt: str,
    db: Session | None,
    available_ambience: Iterable[str] = (),
    embedder: EmbeddingProvider | None = None,
    groq_client: httpx.Client | None = None,
    redis_client: Any = None,
    settings: Settings | None = None,
) -> tuple[PromptParseResult, bool]:
    """Parse prompt via LangGraph with Redis caching and transient-error poisoning guard."""
    cfg = settings or get_settings()
    t0 = time.perf_counter()

    normalized_prompt = " ".join(prompt.strip().split())
    allowed_ambience = sorted({a.strip() for a in available_ambience if a.strip()})
    cache_key = build_prompt_cache_key(normalized_prompt, allowed_ambience, cfg)

    client = redis_client
    if client is None:
        try:
            client = redis.Redis.from_url(
                cfg.redis_url,
                decode_responses=True,
                socket_timeout=1.5,
            )
        except Exception as exc:
            logger.warning("Redis client init failed (failing open): %s", exc)
            client = None

    if client is not None:
        try:
            raw_cached = client.get(cache_key)
            if raw_cached:
                cached_data = json.loads(raw_cached)
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                result = PromptParseResult(
                    intent=Intent.model_validate(cached_data["intent"]),
                    provider=cached_data["provider"],
                    fallback_reason=cached_data.get("fallback_reason"),
                    rag_examples=cached_data.get("rag_examples", []),
                    warnings=cached_data.get("warnings", []),
                    latency_ms=latency_ms,
                )
                return result, True
        except Exception as exc:
            logger.warning("Redis intent cache read failed (failing open): %s", exc)

    result = parse_prompt_to_intent(
        prompt=normalized_prompt,
        db=db,
        available_ambience=allowed_ambience,
        embedder=embedder,
        groq_client=groq_client,
        settings=cfg,
    )

    ttl = 0
    if result.provider == "groq":
        ttl = GROQ_TTL_SEC
    elif result.provider == "offline_fallback" and not cfg.groq_api_key.strip():
        ttl = OFFLINE_TTL_SEC
    # If provider == "offline_fallback" while GROQ_API_KEY is set, ttl stays 0 (do not cache)

    if ttl > 0 and client is not None:
        cache_payload = {
            "intent": result.intent.model_dump(mode="json"),
            "provider": result.provider,
            "fallback_reason": result.fallback_reason,
            "rag_examples": result.rag_examples,
            "warnings": result.warnings,
        }
        try:
            client.set(cache_key, json.dumps(cache_payload), ex=ttl)
        except Exception as exc:
            logger.warning("Redis intent cache write failed (failing open): %s", exc)

    return result, False
