"""
Base interface & audio decoding utilities for Category 3: Automatic Speech Recognition (ASR).
"""
from __future__ import annotations

import io
import subprocess
import tempfile
from abc import ABC, abstractmethod
from pathlib import Path

import numpy as np
import soundfile as sf

from ...schemas import AsrTranscribeResponse, ModelProviderInfo


def decode_audio_bytes_to_16k_mono(raw_bytes: bytes, filename_hint: str = "audio.wav") -> np.ndarray:
    """
    Decode WAV / FLAC / OGG via `soundfile`, or WebM / MP4 / M4A (browser MediaRecorder)
    via ffmpeg if needed, returning 16kHz float32 mono samples in [-1, 1].
    """
    try:
        data, sr = sf.read(io.BytesIO(raw_bytes), dtype="float32", always_2d=True)
        mono = data.mean(axis=1)
        return _resample_linear(mono, sr, 16000)
    except Exception:
        pass

    # Browser MediaRecorder often emits audio/webm (Opus) or audio/mp4 -> decode via ffmpeg if present
    ffmpeg_candidates = [
        "ffmpeg",
        str(
            Path("C:/Users/Administrator/.gemini/antigravity/brain")
            / "af2a8f11-1db3-4684-92b5-7d5d099730e4/scratch/recorder/node_modules/ffmpeg-static/ffmpeg.exe"
        ),
    ]
    ffmpeg_bin = next((c for c in ffmpeg_candidates if Path(c).exists() or c == "ffmpeg"), None)
    suffix = Path(filename_hint).suffix or ".webm"
    with tempfile.TemporaryDirectory() as tmp:
        in_path = Path(tmp) / f"in{suffix}"
        out_path = Path(tmp) / "out16k.wav"
        in_path.write_bytes(raw_bytes)
        for cand in reversed(ffmpeg_candidates):
            try:
                subprocess.run(
                    [cand, "-y", "-i", str(in_path), "-ac", "1", "-ar", "16000", str(out_path)],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    timeout=15,
                )
                data, sr = sf.read(str(out_path), dtype="float32", always_2d=True)
                return _resample_linear(data.mean(axis=1), sr, 16000)
            except Exception:
                continue
    raise ValueError("Unsupported audio format; send 16kHz/48kHz WAV PCM or install ffmpeg for WebM.")


def _resample_linear(samples: np.ndarray, orig_sr: int, target_sr: int) -> np.ndarray:
    if orig_sr == target_sr or samples.size == 0:
        return samples.astype(np.float32)
    duration = samples.size / float(orig_sr)
    target_len = max(1, int(round(duration * target_sr)))
    x_old = np.linspace(0.0, 1.0, num=samples.size, endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
    return np.interp(x_new, x_old, samples).astype(np.float32)


class BaseAsrProvider(ABC):
    provider_id: str

    @abstractmethod
    def info(self) -> ModelProviderInfo:
        raise NotImplementedError

    @abstractmethod
    async def transcribe(self, audio_bytes: bytes, filename: str = "speech.wav") -> AsrTranscribeResponse:
        raise NotImplementedError
