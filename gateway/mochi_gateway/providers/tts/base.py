"""
Base interface & text normalization utilities for Category 2: Text-to-Speech (TTS) Providers.
"""
from __future__ import annotations

import io
import re
from abc import ABC, abstractmethod
from dataclasses import dataclass

import numpy as np
import soundfile as sf

from ...schemas import ModelProviderInfo


@dataclass
class TtsAudioOutput:
    audio_bytes: bytes
    mime_type: str
    sample_rate: int
    duration_sec: float
    provider_id: str
    voice_id: str


def clean_text_for_tts(raw: str) -> str:
    """Strip markdown, emoji blocks, and awkward punctuation that make TTS engines stutter."""
    text = re.sub(r"[*_`#<>]", "", raw)
    # Remove common unicode emoji ranges while preserving Chinese/Latin/punctuation
    text = re.sub(
        r"[\U0001F300-\U0001FAFF\U00002600-\U000027BF\U0001F1E6-\U0001F1FF]",
        "",
        text,
    )
    # Replace decorative tildes with gentle comma/period pause so local VITS/Kokoro don't spell '波浪号'
    text = re.sub(r"[～~]+", "。", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def pcm_float_to_wav_bytes(samples: np.ndarray, sample_rate: int) -> tuple[bytes, float]:
    arr = np.asarray(samples, dtype=np.float32).reshape(-1)
    if arr.size == 0:
        arr = np.zeros(int(sample_rate * 0.1), dtype=np.float32)
    # Soft peak normalization so different engines play at comfortable, consistent loudness
    peak = float(np.max(np.abs(arr)))
    if peak > 0.01:
        arr = np.clip(arr * (0.88 / peak), -0.98, 0.98)
    duration = float(arr.size) / float(max(1, sample_rate))
    buf = io.BytesIO()
    sf.write(buf, arr, sample_rate, format="WAV", subtype="PCM_16")
    return buf.getvalue(), round(duration, 2)


class BaseTtsProvider(ABC):
    provider_id: str

    @abstractmethod
    def info(self) -> ModelProviderInfo:
        raise NotImplementedError

    @abstractmethod
    async def synthesize(self, text: str, voice: str | None = None, speed: float = 1.0) -> TtsAudioOutput:
        raise NotImplementedError
