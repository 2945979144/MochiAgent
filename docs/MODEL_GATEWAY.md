# MochiAgent 统一模型网关层架构（Unified Model Gateway）

> **包路径**：`gateway/`（Python FastAPI 服务端，默认端口 `8787`） · `web/src/gateway/`（Web 端网关客户端） · `app/src/main/java/com/mochi/agent/gateway/`（Android 原生端网关客户端）  
> **状态**：已落地运行

---

## 1. 设计动机与职责边界

早期版本中，LLM 对话、浏览器系统级机器音 TTS 与语音识别分散在前端与原生零散逻辑中，存在**系统自带语音机械难听、模型配置耦合、无法统一横向评测多款免费/开源模型**的问题。

为此仓库设立独立的 **`gateway/` 统一模型网关包**，将所有 AI 模型能力按模态、按职责、按代码文件彻底解耦，向 Web 与 Android 双端暴露统一的 REST / SSE / 音频流契约：

```text
┌──────────────────────────────┐     ┌──────────────────────────────┐
│   Web App (web/src/gateway/) │     │ Android APK (agent.gateway.*)│
│  • llmGateway.ts             │     │  • GatewayConfig.kt          │
│  • ttsGateway.ts (WebAudio)  │     │  • TtsGatewayClient.kt       │
│  • asrGateway.ts             │     │  • AsrGatewayClient.kt       │
└──────────────┬───────────────┘     └──────────────┬───────────────┘
               └─────────────────┬──────────────────┘
                                 ▼  HTTP / Streaming Audio / JSON
┌───────────────────────────────────────────────────────────────────┐
│            Python Unified Model Gateway (gateway/, :8787)         │
│  • server.py           — FastAPI 路由、健康检查与跨域生命周期管理 │
│  • registry.py         — 全模态模型注册表（LLM / TTS / ASR 元数据）│
│  • providers/llm/      — OpenAI-Compatible / DeepSeek 流式推理网关│
│  • providers/tts/      — 7 款免费高拟真神经网络少女音色合成器     │
│  • providers/asr/      — 本地离线 Faster-Whisper / SenseVoice 识别│
└───────────────────────────────────────────────────────────────────┘
```

---

## 2. 三大模态分类与内置模型矩阵

### 2.1 神经语音合成网关（Neural TTS — 7 款免费声线内置核验）
彻底废除劣质浏览器机器音与生硬 `pitch` 变调，原生内置 7 款免费高自然度中文神经少女/陪伴声线（支持在设置面板一键试听与实时切换），并在 `web/src/gateway/ttsGateway.ts` 中通过 WebAudio `AnalyserNode` 实时计算音频振幅包络（`subscribeTtsSpeakingState`），60fps 驱动 3D 麻薯口型同步：
- 软萌元气少女声线（如 `zh-CN-XiaoyiNeural` 等多款细分情感声线）
- 温柔哄睡陪伴女声（如 `zh-CN-XiaoxiaoNeural` 及多地域甜美自然女声变体）
- 网关不可达时自动降级为动森风轻柔拟音反馈，**永久封杀刺耳系统机器音**。

### 2.2 语音识别网关（Local Neural ASR）
- 封装本地离线神经网络语音识别引擎，为原地空间语音通话舱（`InSceneVoiceDock.tsx`）提供低延迟中文语音转写，识别文本直接汇入具身对话管线。

### 2.3 大语言模型与具身工具路由（LLM Gateway）
- 统一管理 DeepSeek / OpenAI-Compatible Chat Completions 流式推理与 Tool Calling（含 `perform_room_action` 具身空间动作工具、`upsert_core_memory` 核心记忆写入等），与端侧离线回退管道共享一致协议。

---

## 3. 启动与本地联调

```powershell
cd d:\MochiAgent\gateway
.\.venv\Scripts\uvicorn.exe mochi_gateway.server:app --host 127.0.0.1 --port 8787
```

健康检查与模型清单查询端点：
- `GET http://127.0.0.1:8787/health` — 网关在线状态与可用模态探针
- `GET http://127.0.0.1:8787/v1/models` — 获取当前已注册的全部 LLM、TTS 免费声线列表与 ASR 引擎元数据
- `POST http://127.0.0.1:8787/v1/tts/synthesize` — 传入文本与 `voice_id` 返回高音质神经语音音频流
- `POST http://127.0.0.1:8787/v1/asr/transcribe` — 传入录音音频返回高精度中文转写结果
