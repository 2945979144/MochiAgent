"""
Provider 2D: VITS Anime Girl Voices (`theresa` 软萌萝莉少女 / `keqing` 清亮傲娇少女 via sherpa-onnx).
Runs 100% locally offline with distinct ACG character timbre.
"""
from __future__ import annotations

import asyncio
import threading

import numpy as np
import sherpa_onnx

from ...config import CONFIG
from ...schemas import ModelProviderInfo, VoicePresetInfo
from .base import BaseTtsProvider, TtsAudioOutput, clean_text_for_tts, pcm_float_to_wav_bytes

ANIME_SPECS: dict[str, tuple[str, str]] = {
    "theresa": ("vits-zh-hf-theresa", "theresa.onnx"),
    "keqing": ("vits-zh-hf-keqing", "keqing.onnx"),
}

ANIME_VOICES: list[VoicePresetInfo] = [
    VoicePresetInfo(
        id="theresa",
        name="二次元萌音 · 软糯团子 (Theresa)",
        personaFit="软糯治愈 / 撒娇卖萌",
        description="典型二次元软萌幼态少女声线，奶呼呼的宠物陪伴感",
    ),
    VoicePresetInfo(
        id="keqing",
        name="二次元少女 · 清亮傲娇 (Keqing)",
        personaFit="毒舌傲娇 / 干练",
        description="清脆利落的傲娇少女音色，嘴硬心软人设绝配",
    ),
]


class VitsAnimeOnnxTtsProvider(BaseTtsProvider):
    provider_id = "vits-anime"

    def __init__(self) -> None:
        self._engines: dict[str, sherpa_onnx.OfflineTts] = {}
        self._lock = threading.Lock()

    def _voice_ready(self, voice_id: str) -> bool:
        folder, onnx_name = ANIME_SPECS[voice_id]
        d = CONFIG.models_dir / folder
        return (d / onnx_name).exists() and (d / "tokens.txt").exists()

    def is_ready(self) -> bool:
        return any(self._voice_ready(v) for v in ANIME_SPECS)

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="tts",
            name="VITS 二次元萌系少女声线 (本地离线)",
            engine="sherpa-onnx (VITS Character ONNX)",
            isOpenSource=True,
            license="VITS MIT Engine / 社区角色权重仅供试听研究（商用请换自有配音训练权重）",
            commercialReady=False,
            runsLocally=True,
            ready=self.is_ready(),
            sizeLabel="本地 115 MB × 2",
            summary="高辨识度二次元软萌/傲娇少女音色，用来测试角色化声线对陪伴沉浸感的加成。",
            voices=ANIME_VOICES,
        )

    def _ensure_engine(self, voice_id: str) -> sherpa_onnx.OfflineTts:
        if voice_id in self._engines:
            return self._engines[voice_id]
        with self._lock:
            if voice_id in self._engines:
                return self._engines[voice_id]
            folder, onnx_name = ANIME_SPECS[voice_id]
            model_dir = CONFIG.models_dir / folder
            if not self._voice_ready(voice_id):
                raise FileNotFoundError(f"Anime VITS model missing at {model_dir}")
            d = str(model_dir)
            vits_cfg = sherpa_onnx.OfflineTtsVitsModelConfig(
                model=f"{d}/{onnx_name}",
                lexicon=f"{d}/lexicon.txt",
                tokens=f"{d}/tokens.txt",
                dict_dir=f"{d}/dict" if (model_dir / "dict").exists() else "",
            )
            fsts = ",".join(
                str(model_dir / f)
                for f in ("phone.fst", "date.fst", "number.fst", "new_heteronym.fst")
                if (model_dir / f).exists()
            )
            cfg = sherpa_onnx.OfflineTtsConfig(
                model=sherpa_onnx.OfflineTtsModelConfig(
                    vits=vits_cfg,
                    num_threads=CONFIG.cpu_threads,
                    provider="cpu",
                ),
                rule_fsts=fsts,
                max_num_sentences=1,
            )
            self._engines[voice_id] = sherpa_onnx.OfflineTts(cfg)
            return self._engines[voice_id]

    def _run_sync(self, text: str, voice_id: str, speed: float) -> tuple[bytes, int, float]:
        tts = self._ensure_engine(voice_id)
        cleaned = clean_text_for_tts(text) or "嗯嗯。"
        audio = tts.generate(cleaned, sid=0, speed=max(0.7, min(1.4, speed)))
        wav_bytes, dur = pcm_float_to_wav_bytes(np.asarray(audio.samples, dtype=np.float32), audio.sample_rate)
        return wav_bytes, audio.sample_rate, dur

    async def synthesize(self, text: str, voice: str | None = None, speed: float = 1.0) -> TtsAudioOutput:
        chosen = voice if voice in ANIME_SPECS else "theresa"
        wav_bytes, sr, dur = await asyncio.to_thread(self._run_sync, text, chosen, speed)
        return TtsAudioOutput(
            audio_bytes=wav_bytes,
            mime_type="audio/wav",
            sample_rate=sr,
            duration_sec=dur,
            provider_id=self.provider_id,
            voice_id=chosen,
        )
