from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[3]
GPU_HEARTBEAT_KEY = "wavecraft:worker:gpu:heartbeat"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "WaveCraft API"
    app_version: str = "0.1.0"
    log_level: str = "INFO"

    database_url: str = "postgresql+psycopg://wavecraft:wavecraft@localhost:5432/wavecraft"
    redis_url: str = "redis://localhost:6379/0"

    storage_root: str = "storage"
    assets_root: str = "assets"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-20b"
    groq_lyrics_model: str | None = None
    groq_timeout_sec: float = 8.0
    llm_provider: str = "ollama"
    llm_fallback: str = "none"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen3:4b"
    ollama_num_ctx: int = 4096
    ollama_keep_alive: str = "2m"
    embedding_model: str = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
    embedding_device: str = "cpu"
    struct_python_path: str = ""
    lyrics_python_path: str = ""

    @property
    def resolved_struct_python_path(self) -> Path:
        raw = self.struct_python_path.strip()
        if raw:
            p = Path(raw)
            return p if p.is_absolute() else (REPO_ROOT / p).resolve()
        if os.name == "nt":
            return REPO_ROOT / ".venv_struct" / "Scripts" / "python.exe"
        return REPO_ROOT / ".venv_struct" / "bin" / "python"

    @property
    def resolved_groq_lyrics_model(self) -> str:
        raw = (self.groq_lyrics_model or "").strip()
        return raw if raw else self.groq_model

    @property
    def resolved_lyrics_python_path(self) -> Path:
        raw = self.lyrics_python_path.strip()
        if raw:
            p = Path(raw)
            return p if p.is_absolute() else (REPO_ROOT / p).resolve()
        if os.name == "nt":
            return REPO_ROOT / ".venv_lyrics" / "Scripts" / "python.exe"
        return REPO_ROOT / ".venv_lyrics" / "bin" / "python"

    @property
    def storage_path(self) -> Path:
        p = Path(self.storage_root)
        return p if p.is_absolute() else (REPO_ROOT / p).resolve()

    @property
    def assets_path(self) -> Path:
        p = Path(self.assets_root)
        return p if p.is_absolute() else (REPO_ROOT / p).resolve()

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
