"""
Provider 2C: MeloTTS zh-en (True Open-Source MIT Local Neural TTS by MyShell via sherpa-onnx).
Handles mixed Mandarin + English vocabulary smoothly offline.
"""
from __future__ import annotations

import asyncio
import threading

import numpy as np
import sherpa_onnx

from ...config import CONFIG
from ...schemas import ModelProviderInfo, VoicePresetInfo
from .base import BaseTtsProvider, TtsAudioOutput, clean_text_for_tts, pcm_float_to_wav_bytes

MELO_VOICES: list[VoicePresetInfo] = [
    VoicePresetInfo(
        id="melo_zh_en",
        name="MeloTTS · 清爽双语女声",
        personaFit="日常聊天 / 中英混说",
        description="MyShell MIT 开源双语模型，夹杂英文单词也能自然连读",
    ),
]


class MeloOnnxTtsProvider(BaseTtsProvider):
    provider_id = "melo-tts"

    def __init__(self) -> None:
        self._dir = CONFIG.models_dir / "vits-melo-tts-zh_en"
        self._engine: sherpa_onnx.OfflineTts | None = None
        self._lock = threading.Lock()

    def is_ready(self) -> bool:
        m = self._dir / "model.onnx"
        return m.exists() and m.stat().st_size > 20_000_000 and (self._dir / "tokens.txt").exists()

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="tts",
            name="MeloTTS 中英双语女声 (真开源 MIT)",
            engine="sherpa-onnx (MyShell MeloTTS zh_en)",
            isOpenSource=True,
            license="MIT (可免费商用)",
            commercialReady=True,
            runsLocally=True,
            ready=self.is_ready(),
            sizeLabel="本地 162 MB",
            summary="MyShell 团队 MIT 协议开源的中英混说 VITS2 模型，咬字清晰稳健，完全离线可商用。",
            voices=MELO_VOICES,
        )

    def _ensure_engine(self) -> sherpa_onnx.OfflineTts:
        if self._engine is not None:
            return self._engine
        with self._lock:
            if self._engine is not None:
                return self._engine
            if not self.is_ready():
                raise FileNotFoundError(f"MeloTTS model missing at {self._dir}; run download_models.py")
            d = str(self._dir)
            vits_cfg = sherpa_onnx.OfflineTtsVitsModelConfig(
                model=f"{d}/model.onnx",
                lexicon=f"{d}/lexicon.txt",
                tokens=f"{d}/tokens.txt",
                dict_dir=f"{d}/dict" if (self._dir / "dict").exists() else "",
            )
            fsts = ",".join(
                str(self._dir / f)
                for f in ("phone.fst", "date.fst", "number.fst", "new_heteronym.fst")
                if (self._dir / f).exists()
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
            self._engine = sherpa_onnx.OfflineTts(cfg)
            return self._engine

    def _run_sync(self, text: str, speed: float) -> tuple[bytes, int, float]:
        tts = self._ensure_engine()
        cleaned = clean_text_for_tts(text) or "嗯嗯。"
        audio = tts.generate(cleaned, sid=0, speed=max(0.7, min(1.4, speed)))
        wav_bytes, dur = pcm_float_to_wav_bytes(np.asarray(audio.samples, dtype=np.float32), audio.sample_rate)
        return wav_bytes, audio.sample_rate, dur

    async def synthesize(self, text: str, voice: str | None = None, speed: float = 1.0) -> TtsAudioOutput:
        wav_bytes, sr, dur = await asyncio.to_thread(self._run_sync, text, speed)
        return TtsAudioOutput(
            audio_bytes=wav_bytes,
            mime_type="audio/wav",
            sample_rate=sr,
            duration_sec=dur,
            provider_id=self.provider_id,
            voice_id="melo_zh_en",
        )
