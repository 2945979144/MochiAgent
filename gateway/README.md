# Mochi Unified Model Gateway (`gateway/`)

MochiAgent 的统一**模型网关层**，将陪伴 Agent 所需的五大模型能力按职责拆包、统一接口与容灾回退，并与三端网关包（`gateway/mochi_gateway`、`com.mochi.agent.gateway`、`web/src/gateway`）一一对齐：

| 模型分类 | 目录 | 已接入 Provider | 开源协议 / 商用属性 |
|---|---|---|---|
| **1. 对话与推理 (`llm`)** | `providers/llm/` | `deepseek` (`deepseek-chat` / `deepseek-reasoner`), `ollama-local` | OpenAI Chat Completions 兼容 |
| **2. 语音合成 (`tts`)** | `providers/tts/` | `kokoro-v1.1` (Kokoro-82M v1.1 中文女声), `melo-tts` (MyShell 中英女声), `vits-anime` (德丽莎/刻晴二次元少女音), `edge-neural` (晓伊/晓晓免费神经网络参照) | Kokoro `Apache-2.0` / Melo `MIT` 可商用；VITS 社区角色与 Edge 仅供试听参照 |
| **3. 语音与情绪识别 (`asr`)** | `providers/asr/` | `sense-voice` (阿里 SenseVoiceSmall 2025 int8 语音+情绪识别), `paraformer-zh` (FunASR 中文轻量识别) | 均为 `Apache-2.0` 真开源可商用 |
| **4. 多模态视觉 (`vision`)** | `providers/vision/` | `vlm-openai-compat` (Qwen-VL / GPT-4o-mini / Ollama VLM + 本地启发式回退) | OpenAI Vision 兼容 |
| **5. 记忆向量嵌入 (`embedding`)** | `providers/embedding/` | `hybrid-cjk` (本地 CJK 字词混合哈希向量，可平滑切换 BGE-zh) | `MIT` |

## 快速启动

```powershell
cd gateway
uv sync --python 3.12
uv run python download_models.py
uv run uvicorn mochi_gateway.server:app --host 127.0.0.1 --port 8787
```
