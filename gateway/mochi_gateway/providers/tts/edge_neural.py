"""
Provider 2A: Edge Neural TTS (`edge-tts` open-source client -> Microsoft Edge Read-Aloud neural voices).
Zero cost, zero API key, ultra-natural prosody; best for dev/demo baseline comparison.
Note: Underlying cloud voice model is proprietary (not for commercial production resale).
"""
from __future__ import annotations

import io
import edge_tts

from ...schemas import ModelProviderInfo, VoicePresetInfo
from .base import BaseTtsProvider, TtsAudioOutput, clean_text_for_tts

EDGE_VOICES: list[VoicePresetInfo] = [
    VoicePresetInfo(
        id="zh-CN-XiaoyiNeural",
        name="晓伊 · 软萌元气少女",
        personaFit="默认软糯治愈 / 元气鬼马",
        description="清甜自然的年轻少女音，尾音灵动，最贴合麻薯小熊形象",
    ),
    VoicePresetInfo(
        id="zh-CN-XiaoxiaoNeural",
        name="晓晓 · 温柔深夜陪伴",
        personaFit="深夜哄睡 / 细腻倾听",
        description="温暖柔和的治愈女声，呼吸感与停顿非常自然",
    ),
    VoicePresetInfo(
        id="zh-CN-YunxiaNeural",
        name="云夏 · 俏皮灵动萌音",
        personaFit="毒舌傲娇 / 撒娇斗嘴",
        description="带一点稚气与俏皮感的小家伙声线",
    ),
]


class EdgeNeuralTtsProvider(BaseTtsProvider):
    provider_id = "edge-neural"

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="tts",
            name="Edge Neural 神经网络女声 (免费在线基准)",
            engine="edge-tts (Azure Neural Read-Aloud)",
            isOpenSource=False,
            license="Client GPL-3.0 / Cloud Model Proprietary (仅限开发与演示)",
            commercialReady=False,
            runsLocally=False,
            ready=True,
            sizeLabel="云端 0 MB",
            summary="微软神经网络在线少女声线（晓伊/晓晓），0 成本免 Key，自然度极高，作为本地开源模型的听感参照基准。",
            voices=EDGE_VOICES,
        )

    async def synthesize(self, text: str, voice: str | None = None, speed: float = 1.0) -> TtsAudioOutput:
        # Edge Neural handles `～` naturally with a soft inflection, only strip markdown/emoji
        cleaned = clean_text_for_tts(text)
        chosen = voice if any(v.id == voice for v in EDGE_VOICES) else "zh-CN-XiaoyiNeural"
        pct = int(round((max(0.7, min(1.4, speed)) - 1.0) * 100))
        rate_str = f"{pct:+d}%"

        comm = edge_tts.Communicate(cleaned, voice=chosen, rate=rate_str)
        buf = io.BytesIO()
        async for chunk in comm.stream():
            if chunk.get("type") == "audio":
                buf.write(chunk["data"])

        audio_bytes = buf.getvalue()
        if not audio_bytes:
            raise RuntimeError("Edge Neural TTS returned empty audio stream")
        # Estimate duration (~48kbps MP3 = 6000 bytes/sec)
        est_dur = round(max(0.5, len(audio_bytes) / 6000.0), 2)
        return TtsAudioOutput(
            audio_bytes=audio_bytes,
            mime_type="audio/mpeg",
            sample_rate=24000,
            duration_sec=est_dur,
            provider_id=self.provider_id,
            voice_id=chosen,
        )
