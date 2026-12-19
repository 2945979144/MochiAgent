"""CLI verification & latency benchmark across all registered TTS and ASR models."""
from __future__ import annotations

import asyncio
import base64

from mochi_gateway.registry import REGISTRY


async def main() -> None:
    line = "今天也辛苦啦，不管多晚回来，麻薯都在这儿留着暖灯等你哦～"
    # Warm-up + cold/warm benchmark
    items = await REGISTRY.benchmark_all_tts(line)
    wav_sample: bytes | None = None
    print("=== TTS BENCHMARK (Cold + Model Init) ===")
    for it in items:
        status = "OK" if it.ok else (it.error or "FAIL")
        print(f"{it.provider:13s} | {it.voice:22s} | {it.latencyMs:5d} ms | dur={it.durationSec:4.2f}s | {status}")
        if it.ok and it.audioMime == "audio/wav" and wav_sample is None:
            wav_sample = base64.b64decode(it.audioBase64)

    items_warm = await REGISTRY.benchmark_all_tts(line)
    print("\n=== TTS BENCHMARK (Warm Inference) ===")
    for it in items_warm:
        status = "OK" if it.ok else (it.error or "FAIL")
        print(f"{it.provider:13s} | {it.voice:22s} | {it.latencyMs:5d} ms | dur={it.durationSec:4.2f}s | {status}")

    if wav_sample:
        print("\n=== ASR ROUNDTRIP BENCHMARK ===")
        for aid, aprov in REGISTRY.asr.items():
            _ = await aprov.transcribe(wav_sample, "warmup.wav")
            res = await aprov.transcribe(wav_sample, "test.wav")
            print(f"{aid:14s} | ok={res.ok} | {res.latencyMs:4d} ms | emotion={res.emotion:8s} | text={res.text}")


if __name__ == "__main__":
    asyncio.run(main())
