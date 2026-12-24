from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import AsyncIterator
from typing import Any

import httpx

from app.core.config import Settings, get_settings

logger = logging.getLogger("wavecraft.ai.ollama")

_THINK_OPEN = "<think>"
_THINK_CLOSE = "</think>"
_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)
_REPLY_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {"reply": {"type": "string"}},
    "required": ["reply"],
}


def strip_think_tags(text: str) -> str:
    """Remove complete or unclosed <think>...</think> blocks from non-streaming text."""
    cleaned = _THINK_BLOCK_RE.sub("", text)
    close_idx = cleaned.lower().find(_THINK_CLOSE)
    if close_idx != -1:
        cleaned = cleaned[close_idx + len(_THINK_CLOSE) :]
    idx = cleaned.lower().find(_THINK_OPEN)
    if idx != -1:
        cleaned = cleaned[:idx]
    return cleaned.strip()


class ThinkFilter:
    """Streaming <think>...</think> stripper handling tags split across chunks."""

    def __init__(self) -> None:
        self._in_think = False
        self._buf = ""
        self._emitted: list[str] = []

    @staticmethod
    def _trailing_prefix_len(text: str, tag: str) -> int:
        max_k = min(len(text), len(tag) - 1)
        lower_text = text.lower()
        for k in range(max_k, 0, -1):
            if lower_text.endswith(tag[:k]):
                return k
        return 0

    def feed(self, chunk: str) -> str:
        if not chunk:
            return ""
        self._buf += chunk
        out: list[str] = []

        while self._buf:
            lower = self._buf.lower()
            if not self._in_think:
                close_idx = lower.find(_THINK_CLOSE)
                open_idx = lower.find(_THINK_OPEN)
                # If </think> appears without a prior <think>, discard everything before it
                if close_idx != -1 and (open_idx == -1 or close_idx < open_idx):
                    out.clear()
                    self._emitted.clear()
                    self._buf = self._buf[close_idx + len(_THINK_CLOSE) :]
                    continue
                if open_idx != -1:
                    if open_idx > 0:
                        out.append(self._buf[:open_idx])
                    self._buf = self._buf[open_idx + len(_THINK_OPEN) :]
                    self._in_think = True
                    continue
                keep = max(
                    self._trailing_prefix_len(self._buf, _THINK_OPEN),
                    self._trailing_prefix_len(self._buf, _THINK_CLOSE),
                )
                if keep > 0:
                    if len(self._buf) > keep:
                        out.append(self._buf[:-keep])
                    self._buf = self._buf[-keep:]
                else:
                    out.append(self._buf)
                    self._buf = ""
                break
            else:
                idx = lower.find(_THINK_CLOSE)
                if idx != -1:
                    self._buf = self._buf[idx + len(_THINK_CLOSE) :]
                    self._in_think = False
                    continue
                keep = self._trailing_prefix_len(self._buf, _THINK_CLOSE)
                self._buf = self._buf[-keep:] if keep > 0 else ""
                break

        joined = "".join(out)
        if joined:
            self._emitted.append(joined)
        return joined

    def flush(self) -> str:
        if self._in_think:
            self._buf = ""
            return ""
        rem = self._buf
        self._buf = ""
        return rem


class _JsonReplyExtractor:
    """Incrementally extracts the string value of `"reply": "..."` from streamed JSON."""

    def __init__(self) -> None:
        self._raw = ""
        self._started = False
        self._done = False
        self._pos = 0
        self._escaped = False
        self._unicode_buf: str | None = None

    def feed(self, chunk: str) -> str:
        if self._done or not chunk:
            return ""
        self._raw += chunk
        if not self._started:
            m = re.search(r'"reply"\s*:\s*"', self._raw)
            if not m:
                return ""
            self._started = True
            self._pos = m.end()

        out: list[str] = []
        while self._pos < len(self._raw):
            ch = self._raw[self._pos]
            self._pos += 1
            if self._unicode_buf is not None:
                self._unicode_buf += ch
                if len(self._unicode_buf) == 4:
                    try:
                        out.append(chr(int(self._unicode_buf, 16)))
                    except ValueError:
                        pass
                    self._unicode_buf = None
                continue
            if self._escaped:
                self._escaped = False
                if ch == "n":
                    out.append("\n")
                elif ch == "t":
                    out.append("\t")
                elif ch == "u":
                    self._unicode_buf = ""
                else:
                    out.append(ch)
                continue
            if ch == "\\":
                self._escaped = True
                continue
            if ch == '"':
                self._done = True
                break
            out.append(ch)
        return "".join(out)


class OllamaProvider:
    """Native Ollama /api/chat client with ThinkFilter and Qwen3 num_ctx consistency."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.base_url = self.settings.ollama_base_url.rstrip("/")
        self.model = self.settings.ollama_model
        self.num_ctx = self.settings.ollama_num_ctx
        self.keep_alive = self.settings.ollama_keep_alive

    async def plan(
        self,
        messages: list[dict[str, str]],
        json_schema: dict[str, Any],
    ) -> dict[str, Any]:
        timeout = httpx.Timeout(30.0, connect=2.0)
        last_exc: Exception | None = None

        async with httpx.AsyncClient(timeout=timeout) as client:
            for num_predict in (400, 600):
                payload = {
                    "model": self.model,
                    "messages": messages,
                    "stream": False,
                    "think": False,
                    "format": json_schema,
                    "keep_alive": self.keep_alive,
                    "options": {
                        "num_ctx": self.num_ctx,
                        "temperature": 0,
                        "num_predict": num_predict,
                    },
                }
                resp = await client.post(f"{self.base_url}/api/chat", json=payload)
                resp.raise_for_status()
                data = resp.json()
                message = data.get("message") or {}
                raw_content = str(message.get("content") or "")
                cleaned = strip_think_tags(raw_content)
                try:
                    parsed = json.loads(cleaned)
                    if isinstance(parsed, dict):
                        return parsed
                    raise json.JSONDecodeError("Expected JSON object", cleaned, 0)
                except json.JSONDecodeError as exc:
                    last_exc = exc
                    logger.warning(
                        "Ollama plan JSON parse failed (num_predict=%d): %s",
                        num_predict,
                        exc,
                    )

        assert last_exc is not None
        raise last_exc

    async def stream_reply(self, messages: list[dict[str, str]]) -> AsyncIterator[str]:
        timeout = httpx.Timeout(30.0, connect=2.0)
        payload = {
            "model": self.model,
            "messages": messages,
            "stream": True,
            "think": False,
            "format": _REPLY_JSON_SCHEMA,
            "keep_alive": self.keep_alive,
            "options": {
                "num_ctx": self.num_ctx,
                "temperature": 0.6,
                "num_predict": 180,
            },
        }
        extractor = _JsonReplyExtractor()
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("POST", f"{self.base_url}/api/chat", json=payload) as resp:
                resp.raise_for_status()
                async for line in resp.aiter_lines():
                    if not line.strip():
                        continue
                    try:
                        chunk_data = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    msg = chunk_data.get("message") or {}
                    content = msg.get("content") or ""
                    if content:
                        out = extractor.feed(str(content))
                        if out:
                            yield out
                    if chunk_data.get("done"):
                        break

    async def health(self) -> dict[str, Any]:
        timeout = httpx.Timeout(2.0, connect=2.0)
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.get(f"{self.base_url}/api/ps")
                resp.raise_for_status()
                data = resp.json()
        except Exception:
            return {
                "provider": "ollama",
                "reachable": False,
                "model_loaded": False,
                "size_vram": 0,
                "size": 0,
            }

        models = data.get("models") or []
        matched = None
        for m in models:
            name = str(m.get("name") or m.get("model") or "")
            if name == self.model or name.startswith(f"{self.model}:"):
                matched = m
                break
        if matched is None and models:
            matched = models[0]

        return {
            "provider": "ollama",
            "reachable": True,
            "model_loaded": matched is not None,
            "size_vram": int(matched.get("size_vram", 0)) if matched else 0,
            "size": int(matched.get("size", 0)) if matched else 0,
        }

    async def warm(self) -> bool:
        timeout = httpx.Timeout(30.0, connect=2.0)
        payload = {
            "model": self.model,
            "messages": [{"role": "user", "content": "ok"}],
            "stream": False,
            "think": False,
            "keep_alive": self.keep_alive,
            "options": {
                "num_ctx": self.num_ctx,
                "num_predict": 1,
            },
        }
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(f"{self.base_url}/api/chat", json=payload)
                return resp.status_code == 200
        except Exception:
            return False

    async def unload(self) -> None:
        timeout = httpx.Timeout(5.0, connect=2.0)
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                await client.post(
                    f"{self.base_url}/api/generate",
                    json={"model": self.model, "keep_alive": 0},
                )
        except Exception:
            return

    def unload_sync(self, wait_sec: float = 3.0) -> None:
        """Unload Ollama model synchronously (used by gpu_worker before CUDA jobs)."""
        timeout = httpx.Timeout(3.0, connect=1.5)
        try:
            with httpx.Client(timeout=timeout) as client:
                ps_resp = client.get(f"{self.base_url}/api/ps")
                if ps_resp.status_code == 200:
                    models = ps_resp.json().get("models") or []
                    if not models:
                        return
                client.post(
                    f"{self.base_url}/api/generate",
                    json={"model": self.model, "keep_alive": 0},
                )
                deadline = time.monotonic() + wait_sec
                while time.monotonic() < deadline:
                    check = client.get(f"{self.base_url}/api/ps")
                    if check.status_code == 200 and not (check.json().get("models") or []):
                        break
                    time.sleep(0.25)
        except Exception:
            logger.debug("Ollama unload_sync skipped/failed", exc_info=True)
