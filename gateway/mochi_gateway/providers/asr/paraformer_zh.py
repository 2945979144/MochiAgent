"""
Provider 3B: Alibaba FunASR Paraformer-zh-small (Apache-2.0 True Open-Source Local ASR).
Ultra-compact 74MB Mandarin speech recognizer optimized for fast mobile/desktop CPU transcription.
"""
from __future__ import annotations

import asyncio
import threading
import time

import sherpa_onnx

from ...config import CONFIG
from ...schemas import AsrTranscribeResponse, ModelProviderInfo
from .base import BaseAsrProvider, decode_audio_bytes_to_16k_mono


class ParaformerZhAsrProvider(BaseAsrProvider):
    provider_id = "paraformer-zh"

    def __init__(self) -> None:
        self._dir = CONFIG.models_dir / "sherpa-onnx-paraformer-zh-small-2024-03-09"
        self._recognizer: sherpa_onnx.OfflineRecognizer | None = None
        self._lock = threading.Lock()

    def is_ready(self) -> bool:
        return (self._dir / "model.int8.onnx").exists() and (self._dir / "tokens.txt").exists()

    def info(self) -> ModelProviderInfo:
        return ModelProviderInfo(
            id=self.provider_id,
            category="asr",
            name="Paraformer-zh 轻量中文识别 (真开源 74MB)",
            engine="sherpa-onnx (FunASR Paraformer-zh-small int8)",
            isOpenSource=True,
            license="Apache-2.0 (可免费商用)",
            commercialReady=True,
            runsLocally=True,
            ready=self.is_ready(),
            sizeLabel="本地 74 MB",
            summary="达摩院 FunASR 轻量中文识别模型，仅 74MB 极低内存占用，适合打包进 Android APK 离线端侧运行。",
        )

    def _ensure_recognizer(self) -> sherpa_onnx.OfflineRecognizer:
        if self._recognizer is not None:
            return self._recognizer
        with self._lock:
            if self._recognizer is not None:
                return self._recognizer
            if not self.is_ready():
                raise FileNotFoundError(f"Paraformer model missing at {self._dir}")
            self._recognizer = sherpa_onnx.OfflineRecognizer.from_paraformer(
                paraformer=str(self._dir / "model.int8.onnx"),
                tokens=str(self._dir / "tokens.txt"),
                num_threads=CONFIG.cpu_threads,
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
        clean_text = (stream.result.text or "").strip()
        return AsrTranscribeResponse(
            ok=True,
            provider=self.provider_id,
            text=clean_text,
            emotion="neutral",
            audioEvent=None,
            language="zh",
            latencyMs=int((time.perf_counter() - t0) * 1000),
        )

    async def transcribe(self, audio_bytes: bytes, filename: str = "speech.wav") -> AsrTranscribeResponse:
        return await asyncio.to_thread(self._run_sync, audio_bytes, filename)
