"""
Centralized configuration for the Mochi Model Gateway.
Reads optional defaults from environment variables or repo `web/.env.local`.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

GATEWAY_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = GATEWAY_ROOT.parent
MODELS_DIR = GATEWAY_ROOT / ".models"


def _read_web_env_default_key() -> str:
    env_file = REPO_ROOT / "web" / ".env.local"
    if not env_file.exists():
        return ""
    try:
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line.startswith("VITE_DEFAULT_DEEPSEEK_KEY="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        pass
    return ""


@dataclass
class GatewayConfig:
    host: str = os.getenv("MOCHI_GATEWAY_HOST", "127.0.0.1")
    port: int = int(os.getenv("MOCHI_GATEWAY_PORT", "8787"))
    models_dir: Path = MODELS_DIR
    cpu_threads: int = max(4, min(12, os.cpu_count() or 8))

    # Category 1: Chat & Reasoning LLM defaults
    default_llm_provider: str = os.getenv("MOCHI_LLM_PROVIDER", "deepseek")
    default_llm_base_url: str = os.getenv("MOCHI_LLM_BASE_URL", "https://api.deepseek.com/v1")
    default_llm_model: str = os.getenv("MOCHI_LLM_MODEL", "deepseek-chat")
    default_llm_api_key: str = os.getenv("DEEPSEEK_API_KEY", "") or _read_web_env_default_key()

    # Category 2: TTS defaults
    default_tts_provider: str = os.getenv("MOCHI_TTS_PROVIDER", "kokoro-v1.1")
    default_tts_voice: str = os.getenv("MOCHI_TTS_VOICE", "zf_001")

    # Category 3: ASR defaults
    default_asr_provider: str = os.getenv("MOCHI_ASR_PROVIDER", "sense-voice")

    # Category 4: Vision defaults
    default_vision_provider: str = os.getenv("MOCHI_VISION_PROVIDER", "vlm-openai-compat")

    # Category 5: Embedding defaults
    default_embedding_provider: str = os.getenv("MOCHI_EMBEDDING_PROVIDER", "hybrid-cjk")


CONFIG = GatewayConfig()
