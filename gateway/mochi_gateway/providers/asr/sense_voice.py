"""
Provider 3A: Alibaba Tongyi SenseVoiceSmall 2025 int8 (Apache-2.0 True Open-Source Local ASR).
Ultra-fast multilingual Mandarin/English speech recognition + vocal emotion & event detection
(e.g., happy, sad, angry, laughter, sigh), zero system beep, 100% offline.
"""
from __future__ import annotations

import asyncio
import re
import threading
import time

import sherpa_onnx

from ...config import CONFIG
from ...schemas import AsrTranscribeResponse, ModelProviderInfo
from .base import BaseAsrProvider, decode_audio_bytes_to_16k_mono


class SenseVoiceAsrProvider(BaseAsrProvider):
    provider_id = "sense-voice"

    def __init__(self) -> None:
        self._dir = CONFIG.models_dir / "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09"
        self._recognizer: sherpa_onnx.OfflineRecognizer | None = None
        self._lock = threading.Lock()

    def is_ready(self) -> bool:
        return (self._dir / "model.int8.onnx").exists() and (self._dir / "tokens.txt").exists()

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="asr",
            name="SenseVoiceSmall 语音+情绪识别 (真开源 · 首选)",
            engine="sherpa-onnx (Alibaba FunAudioLLM SenseVoice 2025 int8)",
            isOpenSource=True,
            license="Apache-2.0 (可免费商用)",
            commercialReady=True,
            runsLocally=True,
            ready=self.is_ready(),
            sizeLabel="本地 158 MB",
            summary="阿里通义开源多语种语音识别，不仅中文/中英混说极准、无系统提示音，还能听出用户的开心/低落/叹气情绪。",
        )

    def _ensure_recognizer(self) -> sherpa_onnx.OfflineRecognizer:
        if self._recognizer is not None:
            return self._recognizer
        with self._lock:
            if self._recognizer is not None:
                return self._recognizer
            if not self.is_ready():
                raise FileNotFoundError(f"SenseVoice model missing at {self._dir}")
            self._recognizer = sherpa_onnx.OfflineRecognizer.from_sense_voice(
                model=str(self._dir / "model.int8.onnx"),
                tokens=str(self._dir / "tokens.txt"),
                num_threads=CONFIG.cpu_threads,
                use_itn=True,
                language="auto",
                provider="cpu",
            )
            return self._recognizer

    def _run_sync(self, audio_bytes: bytes, filename: str) -> AsrTranscribeResponse:
        t0 = time.perf_counter()
        rec = self._ensure_recognizer()
        samples = decode_audio_bytes_to_16k_mono(audio_bytes, filename)
        stream = rec.create_stream()
        stream.accept_waveform(16000, samples)
        rec.decode_stream(stream)
        res = stream.result

        raw_text = (res.text or "").strip()
        emotion = (getattr(res, "emotion", "") or "").strip("<>| ").lower() or "neutral"
        event = (getattr(res, "event", "") or "").strip("<>| ").lower() or None
        lang = (getattr(res, "lang", "") or "").strip("<>| ").lower() or "zh"

        # Strip any residual <|...|> tokens if present
        clean_text = re.sub(r"<\|[^|>]+\|>", "", raw_text).strip()
        return AsrTranscribeResponse(
            ok=True,
            provider=self.provider_id,
            text=clean_text,
            emotion=emotion,
            audioEvent=None if event in ("", "speech", "bgm") else event,
            language=lang,
            latencyMs=int((time.perf_counter() - t0) * 1000),
        )

    async def transcribe(self, audio_bytes: bytes, filename: str = "speech.wav") -> AsrTranscribeResponse:
        return await asyncio.to_thread(self._run_sync, audio_bytes, filename)
