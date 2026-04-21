from __future__ import annotations

import json
import math
import os
from functools import lru_cache

import httpx

from .arxiv_client import request_with_retry

OPENROUTER_URL = "https://openrouter.ai/api/v1/embeddings"
DEFAULT_MODEL = "openai/text-embedding-3-large"


def is_embedding_enabled() -> bool:
    return bool(os.getenv("OPENROUTER_API_KEY"))


def get_embedding_model() -> str:
    return os.getenv("OPENROUTER_EMBEDDING_MODEL", DEFAULT_MODEL)


def embedding_input_for_text(text: str) -> str:
    text = (text or "").strip()
    return text if text else "(empty abstract)"


async def embed_texts(texts: list[str]) -> tuple[str, list[list[float]]]:
    api_key = os.getenv("OPENROUTER_API_KEY")
    if not api_key:
        raise ValueError("OPENROUTER_API_KEY is not set")

    model = get_embedding_model()
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model,
        "input": [embedding_input_for_text(text) for text in texts],
        "encoding_format": "float",
    }

    async with httpx.AsyncClient(timeout=60) as client:
        resp = await request_with_retry(client, "POST", OPENROUTER_URL, headers=headers, json=payload)
        data = resp.json()

    embeddings = [item["embedding"] for item in sorted(data.get("data", []), key=lambda item: item.get("index", 0))]
    if len(embeddings) != len(texts):
        raise ValueError("OpenRouter returned an unexpected number of embeddings")
    return model, embeddings


def serialize_embedding(vector: list[float]) -> str:
    return json.dumps(vector, separators=(",", ":"))


@lru_cache(maxsize=2048)
def _deserialize_embedding_cached(raw: str) -> list[float]:
    return json.loads(raw)


def deserialize_embedding(raw: str | None) -> list[float] | None:
    if not raw:
        return None
    return _deserialize_embedding_cached(raw)


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if len(a) != len(b) or not a:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0 or norm_b == 0:
        return 0.0
    return dot / (norm_a * norm_b)
