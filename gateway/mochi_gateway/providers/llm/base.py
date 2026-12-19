"""Base interface for Category 1: Chat & Reasoning LLM Providers."""
from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from typing import Any

from ...schemas import LlmChatRequest, ModelProviderInfo


class BaseChatLlmProvider(ABC):
    provider_id: str

    @abstractmethod
    def info(self) -> ModelProviderInfo:
        raise NotImplementedError

    @abstractmethod
    async def complete(self, req: LlmChatRequest) -> dict[str, Any]:
        raise NotImplementedError

    @abstractmethod
    async def stream_sse(self, req: LlmChatRequest) -> AsyncIterator[bytes]:
        raise NotImplementedError
