"""
OpenAI-Compatible Chat & Reasoning LLM Provider.
Supports DeepSeek (deepseek-chat / deepseek-reasoner), Qwen, OpenAI, and local Ollama / vLLM.
"""
from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import httpx

from ...config import CONFIG
from ...schemas import LlmChatRequest, ModelProviderInfo
from .base import BaseChatLlmProvider


class OpenAiCompatChatProvider(BaseChatLlmProvider):
    def __init__(self, provider_id: str = "deepseek", default_base_url: str | None = None) -> None:
        self.provider_id = provider_id
        self._default_base = default_base_url or CONFIG.default_llm_base_url

    def info(self) -> ModelProviderInfo:
        is_ollama = self.provider_id == "ollama-local"
        return ModelProviderInfo(
            id=self.provider_id,
            category="llm",
            name="Ollama 本地开源大模型" if is_ollama else "DeepSeek 对话与慢思考引擎",
            engine="Ollama OpenAI-Compat" if is_ollama else "DeepSeek V3 / R1 API",
            isOpenSource=True,
            license="MIT (DeepSeek / Qwen Open Weights)",
            commercialReady=True,
            runsLocally=is_ollama,
            ready=True if is_ollama else bool(CONFIG.default_llm_api_key),
            sizeLabel="本地按需加载" if is_ollama else "云端 API",
            summary="负责双回路 ReAct 工具编排、共情回复生成、人设策略编译与后台记忆巩固。",
        )

    def _build_payload(self, req: LlmChatRequest, stream: bool) -> tuple[str, dict[str, str], dict[str, Any]]:
        base = (req.baseUrl or self._default_base).rstrip("/")
        url = base if base.endswith("/chat/completions") else f"{base}/chat/completions"
        key = (req.apiKey or CONFIG.default_llm_api_key).strip()
        model = (req.model or CONFIG.default_llm_model).strip()
        is_reasoner = "reasoner" in model.lower()

        body: dict[str, Any] = {
            "model": model,
            "messages": req.messages,
            "max_tokens": req.maxTokens,
            "stream": stream,
        }
        if not is_reasoner:
            body["temperature"] = req.temperature
            if req.tools:
                body["tools"] = req.tools
                body["tool_choice"] = "auto"

        headers = {"Content-Type": "application/json"}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        return url, headers, body

    async def complete(self, req: LlmChatRequest) -> dict[str, Any]:
        url, headers, body = self._build_payload(req, stream=False)
        async with httpx.AsyncClient(timeout=45.0) as client:
            resp = await client.post(url, headers=headers, json=body)
            resp.raise_for_status()
            return resp.json()

    async def stream_sse(self, req: LlmChatRequest) -> AsyncIterator[bytes]:
        url, headers, body = self._build_payload(req, stream=True)
        async with httpx.AsyncClient(timeout=60.0) as client:
            async with client.stream("POST", url, headers=headers, json=body) as resp:
                resp.raise_for_status()
                async for chunk in resp.aiter_bytes():
                    yield chunk
