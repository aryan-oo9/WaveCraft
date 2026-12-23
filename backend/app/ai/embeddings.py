from __future__ import annotations

import hashlib
import math
import re
from typing import Any, Protocol

EMBEDDING_DIM = 384
DEFAULT_EMBEDDING_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"


class EmbeddingProvider(Protocol):
    model_name: str

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        """Embed a batch of texts into unit-normalized 384-dim float vectors."""

    def embed_query(self, text: str) -> list[float]:
        """Embed a single query text into a unit-normalized 384-dim float vector."""


class SentenceTransformerEmbedder:
    """Lazy-loading local CPU sentence-transformers embedder (no top-level torch import)."""

    def __init__(
        self,
        model_name: str = DEFAULT_EMBEDDING_MODEL,
        device: str = "cpu",
    ) -> None:
        self.model_name = model_name
        self.device = device
        self._model: Any = None

    def _get_model(self) -> Any:
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            self._model = SentenceTransformer(self.model_name, device=self.device)
        return self._model

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self._get_model()
        vectors = model.encode(
            texts,
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        return [vec.astype(float).tolist() for vec in vectors]

    def embed_query(self, text: str) -> list[float]:
        return self.embed_texts([text])[0]


_EMBEDDER_CACHE: dict[tuple[str, str], SentenceTransformerEmbedder] = {}


def get_sentence_transformer_embedder(
    model_name: str = DEFAULT_EMBEDDING_MODEL,
    device: str = "cpu",
) -> SentenceTransformerEmbedder:
    key = (model_name, device)
    cached = _EMBEDDER_CACHE.get(key)
    if cached is None:
        cached = SentenceTransformerEmbedder(model_name=model_name, device=device)
        _EMBEDDER_CACHE[key] = cached
    return cached


class DeterministicHashEmbedder:
    """Zero-dependency deterministic 384-dim unit vector embedder for offline CI tests."""

    def __init__(self, model_name: str = "deterministic-hash-384") -> None:
        self.model_name = model_name

    @staticmethod
    def _encode_one(text: str) -> list[float]:
        vec = [0.0] * EMBEDDING_DIM
        tokens = re.findall(r"[a-z0-9]+", text.lower())
        if not tokens:
            tokens = [text.lower() or "empty"]

        # Combine word unigrams and char 3-grams so lexical matches score high cosine similarity
        features: list[str] = list(tokens)
        for tok in tokens:
            if len(tok) >= 3:
                for idx in range(len(tok) - 2):
                    features.append(f"3g:{tok[idx : idx + 3]}")

        for feat in features:
            digest = hashlib.sha256(feat.encode("utf-8")).digest()
            bucket = int.from_bytes(digest[:4], "little") % EMBEDDING_DIM
            sign = 1.0 if (digest[4] & 1) == 0 else -1.0
            vec[bucket] += sign

        norm = math.sqrt(sum(v * v for v in vec))
        if norm <= 1e-12:
            vec[0] = 1.0
            return vec
        return [v / norm for v in vec]

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        return [self._encode_one(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._encode_one(text)
