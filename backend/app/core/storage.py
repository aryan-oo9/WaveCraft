from __future__ import annotations

import os
import shutil
import tempfile
from abc import ABC, abstractmethod
from pathlib import Path
from typing import BinaryIO
from uuid import UUID


class StorageBackend(ABC):
    """Abstract storage interface for local disk now and S3/MinIO later."""

    @abstractmethod
    def save_bytes(self, key: str, data: bytes) -> str:
        """Persist raw bytes under key and return the canonical key."""

    @abstractmethod
    def open_read(self, key: str) -> BinaryIO:
        """Open a binary read stream for key."""

    @abstractmethod
    def exists(self, key: str) -> bool:
        """Return True if key exists in storage."""

    @abstractmethod
    def delete(self, key: str) -> bool:
        """Delete key if present; return True if deleted."""

    def delete_dir(self, key_prefix: str) -> bool:
        """Delete a directory prefix if present; return True if deleted."""
        return False


class LocalDiskStorage(StorageBackend):
    """UUID-safe local filesystem storage that blocks path traversal."""

    def __init__(self, root_dir: Path | str) -> None:
        self.root_dir = Path(root_dir).resolve()
        self.root_dir.mkdir(parents=True, exist_ok=True)

    def resolve_key(self, key: str) -> Path:
        if not key or key.startswith("/") or key.startswith("\\"):
            raise ValueError(f"Invalid storage key: {key!r}")
        normalized = key.replace("\\", "/")
        candidate = (self.root_dir / normalized).resolve()
        if not candidate.is_relative_to(self.root_dir) or candidate == self.root_dir:
            raise ValueError(f"Path traversal rejected for storage key: {key!r}")
        return candidate

    @staticmethod
    def track_original_key(track_id: UUID, ext: str) -> str:
        clean_ext = ext.lstrip(".").lower()
        if not clean_ext or "/" in clean_ext or "\\" in clean_ext or ".." in clean_ext:
            raise ValueError(f"Invalid file extension: {ext!r}")
        return f"tracks/{track_id}/original.{clean_ext}"

    @staticmethod
    def stem_key(track_id: UUID, model_name: str, stem_name: str) -> str:
        return f"stems/{track_id}/{model_name}/{stem_name}.flac"

    @staticmethod
    def layer_key(track_id: UUID, stretch_hash: str) -> str:
        return f"layers/{track_id}/{stretch_hash}.wav"

    @staticmethod
    def remix_key(track_id: UUID, render_hash: str) -> str:
        return f"remixes/{track_id}/{render_hash}.flac"

    @staticmethod
    def cover_key(track_id: UUID, ext: str) -> str:
        clean_ext = ext.lstrip(".").lower()
        return f"covers/{track_id}.{clean_ext}"

    def save_bytes(self, key: str, data: bytes) -> str:
        target = self.resolve_key(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", dir=target.parent)
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
                f.flush()
            os.replace(tmp_path, target)
        except Exception:
            tmp_path.unlink(missing_ok=True)
            raise
        return key.replace("\\", "/")

    def open_read(self, key: str) -> BinaryIO:
        target = self.resolve_key(key)
        if not target.is_file():
            raise FileNotFoundError(f"Storage key not found: {key!r}")
        return target.open("rb")

    def exists(self, key: str) -> bool:
        return self.resolve_key(key).is_file()

    def delete(self, key: str) -> bool:
        target = self.resolve_key(key)
        if target.is_file():
            target.unlink()
            return True
        return False

    def delete_dir(self, key_prefix: str) -> bool:
        target = self.resolve_key(key_prefix)
        if target.is_dir():
            shutil.rmtree(target, ignore_errors=True)
            return True
        return False
