"""Base interface for Category 5: Semantic Memory Embedding Providers."""
from __future__ import annotations

from abc import ABC, abstractmethod

from ...schemas import EmbeddingRequest, EmbeddingResponse, ModelProviderInfo


class BaseEmbeddingProvider(ABC):
    provider_id: str

    @abstractmethod
    def info(self) -> ModelProviderInfo:
        raise NotImplementedError

    @abstractmethod
    async def embed(self, req: EmbeddingRequest) -> EmbeddingResponse:
        raise NotImplementedError
