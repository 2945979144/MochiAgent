"""
Typed request/response schemas across all 5 model categories in Mochi Model Gateway:
1. LLM (Chat & Reasoning)
2. TTS (Text-to-Speech)
3. ASR (Automatic Speech & Emotion Recognition)
4. Vision (Multimodal Image Understanding)
5. Embedding (Semantic Memory Vectors)
"""
from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field

ModelCategory = Literal["llm", "tts", "asr", "vision", "embedding"]


class VoicePresetInfo(BaseModel):
    id: str
    name: str
    personaFit: str
    gender: str = "female"
    language: str = "zh-CN"
    description: str = ""


class ModelProviderInfo(BaseModel):
    id: str
    category: ModelCategory
    name: str
    engine: str
    isOpenSource: bool
    license: str
    commercialReady: bool
    runsLocally: bool
    ready: bool
    sizeLabel: str
    summary: str
    voices: list[VoicePresetInfo] = Field(default_factory=list)


class GatewayCatalogResponse(BaseModel):
    version: str
    defaults: dict[str, str]
    providers: list[ModelProviderInfo]


# --- 1. LLM ---
class LlmChatRequest(BaseModel):
    provider: str = "deepseek"
    baseUrl: str | None = None
    apiKey: str | None = None
    model: str = "deepseek-chat"
    messages: list[dict[str, Any]]
    tools: list[dict[str, Any]] | None = None
    temperature: float = 0.78
    maxTokens: int = 420
    stream: bool = False


# --- 2. TTS ---
class TtsSynthesizeRequest(BaseModel):
    text: str
    provider: str | None = None
    voice: str | None = None
    speed: float = 1.0
    personaPreset: str = "healing"


class TtsBenchmarkItem(BaseModel):
    provider: str
    voice: str
    label: str
    isOpenSource: bool
    license: str
    runsLocally: bool
    ok: bool
    latencyMs: int
    audioMime: str = "audio/wav"
    audioBase64: str = ""
    sampleRate: int = 24000
    durationSec: float = 0.0
    error: str | None = None


class TtsBenchmarkRequest(BaseModel):
    text: str = "今天也辛苦啦，不管多晚回来，麻薯都在这儿留着暖灯等你哦～"
    speed: float = 1.0


# --- 3. ASR ---
class AsrTranscribeResponse(BaseModel):
    ok: bool
    provider: str
    text: str
    emotion: str = "neutral"
    audioEvent: str | None = None
    language: str = "zh"
    latencyMs: int = 0
    error: str | None = None


# --- 4. Vision ---
class VisionAnalyzeRequest(BaseModel):
    imageDataUrl: str
    caption: str = ""
    provider: str = "local-heuristic"
    baseUrl: str | None = None
    apiKey: str | None = None
    model: str | None = None


class VisionAnalyzeResponse(BaseModel):
    ok: bool
    provider: str
    visualSummary: str
    latencyMs: int


# --- 5. Embedding ---
class EmbeddingRequest(BaseModel):
    texts: list[str]
    provider: str = "hybrid-cjk"
    dimensions: int = 128


class EmbeddingResponse(BaseModel):
    provider: str
    dimensions: int
    embeddings: list[list[float]]
