"""Base interface for Category 4: Multimodal Vision Providers."""
from __future__ import annotations

from abc import ABC, abstractmethod

from ...schemas import ModelProviderInfo, VisionAnalyzeRequest, VisionAnalyzeResponse


class BaseVisionProvider(ABC):
    provider_id: str

    @abstractmethod
    def info(self) -> ModelProviderInfo:
        raise NotImplementedError

    @abstractmethod
    async def analyze(self, req: VisionAnalyzeRequest) -> VisionAnalyzeResponse:
        raise NotImplementedError
