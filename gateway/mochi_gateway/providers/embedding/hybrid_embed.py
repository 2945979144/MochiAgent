"""
Deterministic Hybrid CJK Character + Bigram Feature Hashing Embedding Provider.
Zero external download required; upgradeable to BGE-Small-zh ONNX / OpenAI `/v1/embeddings`.
"""
from __future__ import annotations

import hashlib
import math
import re

from ...schemas import EmbeddingRequest, EmbeddingResponse, ModelProviderInfo
from .base import BaseEmbeddingProvider


def _tokenize_cjk(text: str) -> list[str]:
    clean = text.lower().strip()
    tokens: list[str] = []
    tokens.extend(re.findall(r"[a-z0-9_]+", clean))
    cjk_runs = re.findall(r"[\u4e00-\u9fff]+", clean)
    for run in cjk_runs:
        tokens.extend(list(run))
        for i in range(len(run) - 1):
            tokens.append(run[i : i + 2])
    return tokens or ["_"]


class HybridCjkEmbeddingProvider(BaseEmbeddingProvider):
    provider_id = "hybrid-cjk"

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="embedding",
            name="CJK 混合特征哈希嵌入 (可升级 BGE-zh)",
            engine="Local Feature Hashing L2 Vector",
            isOpenSource=True,
            license="MIT",
            commercialReady=True,
            runsLocally=True,
            ready=True,
            sizeLabel="内置 0 MB",
            summary="用于长期记忆语义相似度计算与同主题偏好冲突检测（如戒美式改喝燕麦拿铁）。",
        )

    async def embed(self, req: EmbeddingRequest) -> EmbeddingResponse:
        dim = max(32, min(512, req.dimensions))
        vectors: list[list[float]] = []
        for text in req.texts:
            vec = [0.0] * dim
            for tok in _tokenize_cjk(text):
                h = int(hashlib.md5(tok.encode("utf-8")).hexdigest()[:8], 16)
                idx = h % dim
                sign = 1.0 if ((h >> 8) & 1) == 0 else -1.0
                weight = 1.35 if len(tok) >= 2 else 0.85
                vec[idx] += sign * weight
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            vectors.append([round(v / norm, 5) for v in vec])
        return EmbeddingResponse(provider=self.provider_id, dimensions=dim, embeddings=vectors)
