from __future__ import annotations

import logging
import time
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager

import redis
import redis.asyncio as aioredis

from app.ai.ollama_provider import OllamaProvider
from app.core.config import Settings, get_settings

logger = logging.getLogger("wavecraft.gpu_lease")

GPU_LEASE_KEY = "wavecraft:gpu_lease"

_RELEASE_LUA = """
if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
else
    return 0
end
"""


def is_gpu_busy(redis_url: str | None = None) -> bool:
    """Return True when the GPU lease is currently held (fails open to False)."""
    url = redis_url or get_settings().redis_url
    try:
        client = redis.Redis.from_url(url, decode_responses=True, socket_connect_timeout=0.5)
        try:
            return bool(client.exists(GPU_LEASE_KEY))
        finally:
            client.close()
    except Exception:
        return False


def acquire_lease_sync(
    redis_url: str,
    owner: str,
    ttl_sec: int = 600,
    wait_sec: float = 0.0,
) -> bool:
    """Try to acquire the Redis GPU lease synchronously; fails open if Redis is down."""
    deadline = time.monotonic() + max(0.0, wait_sec)
    try:
        client = redis.Redis.from_url(redis_url, decode_responses=True, socket_connect_timeout=0.5)
        try:
            while True:
                if client.set(GPU_LEASE_KEY, owner, nx=True, ex=ttl_sec):
                    return True
                if time.monotonic() >= deadline:
                    return False
                time.sleep(0.2)
        finally:
            client.close()
    except Exception:
        logger.debug("Redis unavailable during sync GPU lease acquire; failing open")
        return True


def release_lease_sync(redis_url: str, owner: str) -> None:
    try:
        client = redis.Redis.from_url(redis_url, decode_responses=True, socket_connect_timeout=0.5)
        try:
            client.eval(_RELEASE_LUA, 1, GPU_LEASE_KEY, owner)
        finally:
            client.close()
    except Exception:
        logger.debug("Redis unavailable during sync GPU lease release")


@contextmanager
def gpu_worker_lease(
    settings: Settings | None = None,
    ttl_sec: int = 600,
    wait_sec: float = 45.0,
) -> Iterator[bool]:
    """Hold GPU lease during heavy CUDA worker jobs and unload Ollama safely."""
    cfg = settings or get_settings()
    owner = f"gpu_worker:{uuid.uuid4()}"
    acquired = acquire_lease_sync(cfg.redis_url, owner, ttl_sec=ttl_sec, wait_sec=wait_sec)
    try:
        if acquired or not is_gpu_busy(cfg.redis_url):
            OllamaProvider(cfg).unload_sync()
        yield acquired
    finally:
        if acquired:
            release_lease_sync(cfg.redis_url, owner)


@asynccontextmanager
async def acquire_chat_llm_lease(
    settings: Settings | None = None,
    ttl_sec: int = 45,
) -> AsyncIterator[bool]:
    """Briefly acquire the GPU lease for a chat LLM call; fails open if Redis is down."""
    cfg = settings or get_settings()
    owner = f"chat:{uuid.uuid4()}"
    client: aioredis.Redis | None = None
    acquired = False
    redis_ok = True

    try:
        client = aioredis.from_url(cfg.redis_url, decode_responses=True, socket_connect_timeout=0.5)
        acquired = bool(await client.set(GPU_LEASE_KEY, owner, nx=True, ex=ttl_sec))
    except Exception:
        logger.debug("Redis unavailable during async GPU lease acquire; failing open")
        redis_ok = False
        acquired = True

    try:
        yield acquired
    finally:
        if redis_ok and acquired and client is not None:
            try:
                await client.eval(_RELEASE_LUA, 1, GPU_LEASE_KEY, owner)
            except Exception:
                logger.debug("Redis unavailable during async GPU lease release")
        if client is not None:
            try:
                await client.aclose()
            except Exception:
                pass
