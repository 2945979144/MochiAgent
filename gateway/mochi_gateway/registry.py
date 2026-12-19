"""
Central Model Registry for the Mochi Model Gateway.
Organizes all 5 model categories (LLM, TTS, ASR, Vision, Embedding), exposes health/catalog metadata,
and routes requests with graceful fallback.
"""
from __future__ import annotations

import base64
import time

from . import __version__
from .config import CONFIG
from .providers.asr.base import BaseAsrProvider
from .providers.asr.paraformer_zh import ParaformerZhAsrProvider
from .providers.asr.sense_voice import SenseVoiceAsrProvider
from .providers.embedding.base import BaseEmbeddingProvider
from .providers.embedding.hybrid_embed import HybridCjkEmbeddingProvider
from .providers.llm.base import BaseChatLlmProvider
from .providers.llm.openai_compat import OpenAiCompatChatProvider
from .providers.tts.base import BaseTtsProvider, TtsAudioOutput
from .providers.tts.edge_neural import EdgeNeuralTtsProvider
from .providers.tts.kokoro_onnx import KokoroOnnxTtsProvider
from .providers.tts.melo_onnx import MeloOnnxTtsProvider
from .providers.tts.vits_anime_onnx import VitsAnimeOnnxTtsProvider
from .providers.vision.base import BaseVisionProvider
from .providers.vision.vlm_compat import OpenAiCompatVisionProvider
from .schemas import GatewayCatalogResponse, ModelProviderInfo, TtsBenchmarkItem


class ModelGatewayRegistry:
    def __init__(self) -> None:
        self.llm: dict[str, BaseChatLlmProvider] = {
            "deepseek": OpenAiCompatChatProvider("deepseek", CONFIG.default_llm_base_url),
            "ollama-local": OpenAiCompatChatProvider("ollama-local", "http://127.0.0.1:11434/v1"),
        }
        self.tts: dict[str, BaseTtsProvider] = {
            "kokoro-v1.1": KokoroOnnxTtsProvider(),
            "vits-anime": VitsAnimeOnnxTtsProvider(),
            "melo-tts": MeloOnnxTtsProvider(),
            "edge-neural": EdgeNeuralTtsProvider(),
        }
        self.asr: dict[str, BaseAsrProvider] = {
            "sense-voice": SenseVoiceAsrProvider(),
            "paraformer-zh": ParaformerZhAsrProvider(),
        }
        self.vision: dict[str, BaseVisionProvider] = {
            "vlm-openai-compat": OpenAiCompatVisionProvider(),
        }
        self.embedding: dict[str, BaseEmbeddingProvider] = {
            "hybrid-cjk": HybridCjkEmbeddingProvider(),
        }

    def catalog(self) -> GatewayCatalogResponse:
        items: list[ModelProviderInfo] = []
        for group in (self.llm, self.tts, self.asr, self.vision, self.embedding):
            for p in group.values():
                items.append(p.info())
        return GatewayCatalogResponse(
            version=__version__,
            defaults={
                "llm": CONFIG.default_llm_provider,
                "tts": CONFIG.default_tts_provider,
                "ttsVoice": CONFIG.default_tts_voice,
                "asr": CONFIG.default_asr_provider,
                "vision": CONFIG.default_vision_provider,
                "embedding": CONFIG.default_embedding_provider,
            },
            providers=items,
        )

    async def synthesize_tts(
        self,
        text: str,
        provider_id: str | None = None,
        voice: str | None = None,
        speed: float = 1.0,
    ) -> TtsAudioOutput:
        pid = provider_id if provider_id in self.tts else CONFIG.default_tts_provider
        ordered = [pid] + [k for k in ("kokoro-v1.1", "edge-neural", "vits-anime", "melo-tts") if k != pid]
        last_err: Exception | None = None
        for cand in ordered:
            prov = self.tts.get(cand)
            if not prov or not prov.info().ready:
                continue
            try:
                return await prov.synthesize(text=text, voice=voice if cand == pid else None, speed=speed)
            except Exception as exc:
                last_err = exc
        raise RuntimeError(f"All TTS providers failed; last error: {last_err}")

    async def benchmark_all_tts(self, text: str, speed: float = 1.0) -> list[TtsBenchmarkItem]:
        """Synthesize the same line across all free TTS candidates for side-by-side human audition."""
        lineup = [
            ("kokoro-v1.1", "zf_001", "Kokoro-82M v1.1 · 甜糯小熊 (Apache-2.0 真开源)"),
            ("kokoro-v1.1", "zf_039", "Kokoro-82M v1.1 · 俏皮少女 (Apache-2.0 真开源)"),
            ("vits-anime", "theresa", "VITS 二次元 · 软糯团子 Theresa (本地离线)"),
            ("vits-anime", "keqing", "VITS 二次元 · 清亮傲娇 Keqing (本地离线)"),
            ("melo-tts", "melo_zh_en", "MeloTTS · 中英双语女声 (MIT 真开源)"),
            ("edge-neural", "zh-CN-XiaoyiNeural", "Edge Neural · 晓伊少女 (免费云端参照)"),
            ("edge-neural", "zh-CN-XiaoxiaoNeural", "Edge Neural · 晓晓温柔 (免费云端参照)"),
        ]
        results: list[TtsBenchmarkItem] = []
        for pid, vid, label in lineup:
            prov = self.tts[pid]
            meta = prov.info()
            t0 = time.perf_counter()
            if not meta.ready:
                results.append(
                    TtsBenchmarkItem(
                        provider=pid,
                        voice=vid,
                        label=label,
                        isOpenSource=meta.isOpenSource,
                        license=meta.license,
                        runsLocally=meta.runsLocally,
                        ok=False,
                        latencyMs=0,
                        error="模型文件未下载",
                    )
                )
                continue
            try:
                out = await prov.synthesize(text=text, voice=vid, speed=speed)
                ms = int((time.perf_counter() - t0) * 1000)
                results.append(
                    TtsBenchmarkItem(
                        provider=pid,
                        voice=out.voice_id,
                        label=label,
                        isOpenSource=meta.isOpenSource,
                        license=meta.license,
                        runsLocally=meta.runsLocally,
                        ok=True,
                        latencyMs=ms,
                        audioMime=out.mime_type,
                        audioBase64=base64.b64encode(out.audio_bytes).decode("ascii"),
                        sampleRate=out.sample_rate,
                        durationSec=out.duration_sec,
                    )
                )
            except Exception as exc:
                ms = int((time.perf_counter() - t0) * 1000)
                results.append(
                    TtsBenchmarkItem(
                        provider=pid,
                        voice=vid,
                        label=label,
                        isOpenSource=meta.isOpenSource,
                        license=meta.license,
                        runsLocally=meta.runsLocally,
                        ok=False,
                        latencyMs=ms,
                        error=str(exc)[:180],
                    )
                )
        return results


REGISTRY = ModelGatewayRegistry()
