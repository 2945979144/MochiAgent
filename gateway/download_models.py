"""
Idempotent downloader & extractor for all free open-source TTS and ASR models
used by the Mochi Model Gateway.

Models are stored under `gateway/.models/` (gitignored).
"""
from __future__ import annotations

import shutil
import sys
import tarfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parent / ".models"

MODEL_SPECS: list[dict[str, str]] = [
    # --- Open-Source Local TTS Models ---
    {
        "id": "kokoro-v1.1-zh",
        "category": "tts",
        "folder": "kokoro-int8-multi-lang-v1_1",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2",
        "marker": "model.int8.onnx",
    },
    {
        "id": "melo-tts-zh-en",
        "category": "tts",
        "folder": "vits-melo-tts-zh_en",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-melo-tts-zh_en.tar.bz2",
        "marker": "model.onnx",
    },
    {
        "id": "vits-anime-theresa",
        "category": "tts",
        "folder": "vits-zh-hf-theresa",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-zh-hf-theresa.tar.bz2",
        "marker": "theresa.onnx",
    },
    {
        "id": "vits-anime-keqing",
        "category": "tts",
        "folder": "vits-zh-hf-keqing",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-zh-hf-keqing.tar.bz2",
        "marker": "keqing.onnx",
    },
    # --- Open-Source Local ASR Models ---
    {
        "id": "sense-voice-2025",
        "category": "asr",
        "folder": "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2025-09-09.tar.bz2",
        "marker": "model.int8.onnx",
    },
    {
        "id": "paraformer-zh-small",
        "category": "asr",
        "folder": "sherpa-onnx-paraformer-zh-small-2024-03-09",
        "url": "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-paraformer-zh-small-2024-03-09.tar.bz2",
        "marker": "model.int8.onnx",
    },
]


def download_and_extract(spec: dict[str, str]) -> str:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    target_dir = MODELS_DIR / spec["folder"]
    marker_file = target_dir / spec["marker"]
    tokens_file = target_dir / "tokens.txt"
    if target_dir.exists() and marker_file.exists() and tokens_file.exists() and marker_file.stat().st_size > 20_000_000:
        return f"[SKIP] {spec['id']} already ready at {target_dir.name}"
    if target_dir.exists():
        shutil.rmtree(target_dir, ignore_errors=True)

    archive_path = MODELS_DIR / f"{spec['folder']}.tar.bz2"
    t0 = time.time()
    print(f"[DOWN] Starting {spec['id']} <- {spec['url']}", flush=True)
    req = urllib.request.Request(spec["url"], headers={"User-Agent": "MochiModelGateway/0.1"})
    with urllib.request.urlopen(req, timeout=180) as resp, open(archive_path, "wb") as out:
        shutil.copyfileobj(resp, out, length=1024 * 1024)

    mb = archive_path.stat().st_size / (1024 * 1024)
    print(f"[EXTR] Downloaded {spec['id']} ({mb:.1f} MB in {time.time() - t0:.1f}s), extracting...", flush=True)
    with tarfile.open(archive_path, "r:bz2") as tar:
        tar.extractall(path=MODELS_DIR, filter="data")
    try:
        archive_path.unlink()
    except OSError:
        pass
    return f"[DONE] {spec['id']} ready ({mb:.1f} MB, total {time.time() - t0:.1f}s)"


def main() -> int:
    only = set(sys.argv[1:]) if len(sys.argv) > 1 else None
    specs = [s for s in MODEL_SPECS if not only or s["id"] in only]
    print(f"Ensuring {len(specs)} open-source speech models in {MODELS_DIR} ...", flush=True)
    failures = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(download_and_extract, s): s for s in specs}
        for fut in as_completed(futures):
            s = futures[fut]
            try:
                print(fut.result(), flush=True)
            except Exception as exc:
                failures += 1
                print(f"[FAIL] {s['id']}: {exc}", flush=True)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
