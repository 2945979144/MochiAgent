"""
Provider 2B: Kokoro-82M v1.1-zh (True Open-Source Apache-2.0 Local Neural TTS via sherpa-onnx).
82M parameter high-expressiveness distilled model running 100% offline on CPU at 24kHz.
Includes 55 Chinese female speaker embeddings (`zf_001`..`zf_099`).
"""
from __future__ import annotations

import asyncio
import threading

import numpy as np
import sherpa_onnx

from ...config import CONFIG
from ...schemas import ModelProviderInfo, VoicePresetInfo
from .base import BaseTtsProvider, TtsAudioOutput, clean_text_for_tts, pcm_float_to_wav_bytes

# Curated Chinese female voices from Kokoro-82M-v1.1-zh speaker table (indices 3..57 are zf_*)
KOKORO_SPEAKER_INDEX: dict[str, int] = {
    "zf_001": 3,
    "zf_004": 6,
    "zf_018": 12,
    "zf_039": 25,
    "zf_070": 37,
}

KOKORO_VOICES: list[VoicePresetInfo] = [
    VoicePresetInfo(
        id="zf_001",
        name="Kokoro · 甜糯小熊 (zf_001)",
        personaFit="默认软糯治愈",
        description="Kokoro v1.1 中文代表女声，清亮温暖、咬字干净自然",
    ),
    VoicePresetInfo(
        id="zf_018",
        name="Kokoro · 轻柔晚风 (zf_018)",
        personaFit="深夜倾听 / 哄睡",
        description="柔和舒缓的陪伴声线，适合睡前聊天",
    ),
    VoicePresetInfo(
        id="zf_039",
        name="Kokoro · 俏皮少女 (zf_039)",
        personaFit="毒舌傲娇 / 灵动",
        description="语调鲜活有弹性，适合傲娇斗嘴",
    ),
    VoicePresetInfo(
        id="zf_070",
        name="Kokoro · 元气甜心 (zf_070)",
        personaFit="元气鬼马",
        description="明亮有朝气的少女音色",
    ),
]


class KokoroOnnxTtsProvider(BaseTtsProvider):
    provider_id = "kokoro-v1.1"

    def __init__(self) -> None:
        self._dir = CONFIG.models_dir / "kokoro-int8-multi-lang-v1_1"
        self._engine: sherpa_onnx.OfflineTts | None = None
        self._lock = threading.Lock()

    def is_ready(self) -> bool:
        return (self._dir / "model.int8.onnx").exists() and (self._dir / "voices.bin").exists()

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="tts",
            name="Kokoro-82M v1.1 中文女声 (真开源 · 推荐商用端侧)",
            engine="sherpa-onnx (Kokoro-82M-v1.1-zh int8)",
            isOpenSource=True,
            license="Apache-2.0 (可免费商用)",
            commercialReady=True,
            runsLocally=True,
            ready=self.is_ready(),
            sizeLabel="本地 140 MB (24kHz)",
            summary="82M 轻量开源语音标杆 v1.1 中文专版，完全离线运行、0 API 费用、Apache-2.0 可直接塞进商业 App。",
            voices=KOKORO_VOICES,
        )

    def _ensure_engine(self) -> sherpa_onnx.OfflineTts:
        if self._engine is not None:
            return self._engine
        with self._lock:
            if self._engine is not None:
                return self._engine
            if not self.is_ready():
                raise FileNotFoundError(f"Kokoro model missing at {self._dir}; run download_models.py")
            d = str(self._dir)
            dict_dir = str(self._dir / "dict") if (self._dir / "dict").exists() else ""
            kokoro_cfg = sherpa_onnx.OfflineTtsKokoroModelConfig(
                model=f"{d}/model.int8.onnx",
                voices=f"{d}/voices.bin",
                tokens=f"{d}/tokens.txt",
                lexicon=f"{d}/lexicon-zh.txt,{d}/lexicon-us-en.txt",
                data_dir=f"{d}/espeak-ng-data",
                dict_dir=dict_dir,
            )
            fsts = ",".join(
                str(self._dir / f)
                for f in ("phone-zh.fst", "date-zh.fst", "number-zh.fst")
                if (self._dir / f).exists()
            )
            cfg = sherpa_onnx.OfflineTtsConfig(
                model=sherpa_onnx.OfflineTtsModelConfig(
                    kokoro=kokoro_cfg,
                    num_threads=CONFIG.cpu_threads,
                    provider="cpu",
                ),
                rule_fsts=fsts,
                max_num_sentences=1,
            )
            self._engine = sherpa_onnx.OfflineTts(cfg)
            return self._engine

    def _run_sync(self, text: str, sid: int, speed: float) -> tuple[bytes, int, float]:
        tts = self._ensure_engine()
        cleaned = clean_text_for_tts(text) or "嗯嗯。"
        audio = tts.generate(cleaned, sid=sid, speed=max(0.7, min(1.4, speed)))
        wav_bytes, dur = pcm_float_to_wav_bytes(np.asarray(audio.samples, dtype=np.float32), audio.sample_rate)
        return wav_bytes, audio.sample_rate, dur

    async def synthesize(self, text: str, voice: str | None = None, speed: float = 1.0) -> TtsAudioOutput:
        chosen = voice if voice in KOKORO_SPEAKER_INDEX else "zf_001"
        sid = KOKORO_SPEAKER_INDEX[chosen]
        wav_bytes, sr, dur = await asyncio.to_thread(self._run_sync, text, sid, speed)
        return TtsAudioOutput(
            audio_bytes=wav_bytes,
            mime_type="audio/wav",
            sample_rate=sr,
            duration_sec=dur,
            provider_id=self.provider_id,
            voice_id=chosen,
        )
