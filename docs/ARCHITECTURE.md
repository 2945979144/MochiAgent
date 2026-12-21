# Mochi 麻薯 — Cognitive Companion Agent Architecture

> 为 AI Agent 工程岗位设计的端侧原生情感陪伴伴侣（Android APK + SQLite FTS4 + DeepSeek Tool Calling + 系统级悬浮桌宠）。

---

## 1. 为什么采用「原生 Kotlin 认知内核 + 跨界面事件总线」？

在 Android 情感陪伴场景下，最常见的原型陷阱是把 Agent 逻辑写在 WebView / 前端 JS 层，或做成单轮 `chat.completions` 文本包装。这会导致两个致命问题：

1. **进程/界面割裂**：用户切回桌面或刷小红书时，Activity 的 WebView 会被系统挂起甚至回收，悬浮桌宠无法继续记忆、调用工具或主动关心；
2. **缺乏真正的状态自治**：情绪、长期记忆、未闭环约定与主动触达都停留在假数据或硬编码定时器。

**MochiAgent 的架构选择**：

```text
┌────────────────────────────────────────────────────────────────────┐
│                       Presentation Surfaces                        │
│  ┌──────────────────────────────┐   ┌────────────────────────────┐ │
│  │  MainActivity (WebView)      │   │  PetOverlayService (FGS)   │ │
│  │  - Warm Room & Ambient FX    │   │  - TYPE_APPLICATION_OVERLAY│ │
│  │  - Chat Drawer / Hub / Vault │   │  - Drag + Edge-Snap Peek   │ │
│  │  - Brain Inspector (Obsidian)│   │  - Focusable Quick Chat    │ │
│  │  - MochiNative JS Bridge     │   │  - Bubble + Long-Press Pill│ │
│  └──────────────┬───────────────┘   └─────────────┬──────────────┘ │
└─────────────────┼─────────────────────────────────┼────────────────┘
                  │     AgentEventBus (Pub/Sub)     │
                  ▼                                 ▼
┌────────────────────────────────────────────────────────────────────┐
│           AppRuntime (Process-Wide Single Source of Truth)         │
│                                                                    │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │              CognitiveOrchestrator (Dual-Loop)               │  │
│  │  System 1 (Fast Reactive)      System 2 (Slow Autonomous)    │  │
│  │  • Perception (Time/App/Surf)  • Async Memory Consolidation  │  │
│  │  • Hybrid RAG (FTS4 + Cosine)  • Periodic Proactive Heartbeat│  │
│  │  • Token-Budgeted Assembler    • AI Soul Re-Sync Compiler    │  │
│  │  • Bounded ReAct Loop (≤4 hop)                               │  │
│  └──────────────┬───────────────────────────────────────────────┘  │
│                 │                                                  │
│  ┌──────────────▼───────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │    ToolRegistry      │  │ AffectEngine │  │ ProactiveEngine  │  │
│  │  9 Typed Tools +     │  │ 2D+1 PAD +   │  │ Utility vs Cost  │  │
│  │  Schema Validation   │  │ Homeostasis  │  │ + Exp Backoff    │  │
│  └──────────────┬───────┘  └──────────────┘  └──────────────────┘  │
│                 │                                                  │
│  ┌──────────────▼───────────────────────────────────────────────┐  │
│  │  LlmProvider Interface: DeepSeekProvider | ScriptedDemoPipe  │  │
│  │  (429/5xx Exp Backoff · reasoning_content · Graceful Fallback│  │
│  └──────────────────────────────────────────────────────────────┘  │
│                                                                    │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │           MemoryRepository (SQLite + FTS4 CJK Bigram)        │  │
│  │  messages | memories | memories_fts | secrets (hard isolated)│  │
│  │  journal  | traces   | proactive_evals | kv_store            │  │
│  └──────────────────────────────────────────────────────────────┘  │
└────────────────────────────────────────────────────────────────────┘
```

---

## 2. 六大核心 Agent 工程设计

### 2.1 双回路认知运行时（Dual-Loop Runtime）
- **System 1（快回路）**：用户输入或触控事件（摸头/投喂/送礼）进入后，依次执行 `Perception → Hybrid RAG → Token-Budgeted Context Assembly → Bounded ReAct Tool Loop (≤4 轮)`。工具参数经 JSON/Schema 校验，若模型传参不合法则将结构化错误回喂给 LLM 自愈；若线上 API 报错，自动记录 Error Span 并优雅回退至离线演示管道，绝不卡死桌宠界面。
- **System 2（慢回路）**：在不阻塞用户回复的前提下，异步协程通过低成本启发式门控筛选有长期价值的对话，调用记忆巩固器提取 `semantic` / `episodic` 记忆；同时后台心跳定期评估是否应主动发起轻触达。

### 2.2 混合四因子长期记忆检索（SQLite FTS4 + CJK Bigram + Cosine）
为什么选 **FTS4** 而不是 FTS5？部分国产 Android ROM 的系统内置 SQLite 未编译 FTS5 或 ICU 分词器，使用 FTS4 + Kotlin 端自定义 **CJK Unigram/Bigram + 同义词锚点（如 美式/拿铁→咖啡）** 零原生 `.so` 依赖、兼容 100% API 26–35 设备。

受 *Generative Agents (Park et al., 2023)* 启发，综合相关性排序公式为：

$$\text{Score}(m, q) = 0.25 \cdot \text{Recency}(m) + 0.20 \cdot \text{Importance}(m) + 0.45 \cdot \text{Relevance}(m, q) + 0.10 \cdot \text{AffectCongruence}(m)$$

- **Recency（遗忘曲线强化）**：$\exp(-\frac{0.0145}{1 + 0.45 \ln(\text{accessCount}+1)} \cdot \Delta t_{\text{hours}})$，被反复回忆的记忆衰减更慢。
- **去重与冲突消解**：写入 `semantic` 记忆前按余弦相似度与 `topicKey`（如 `drink_preference`）检测冲突。例如用户说“戒掉美式改喝燕麦拿铁”，系统自动将旧记忆标记为 `status = 'superseded'` 并保留血缘指针 `supersededBy`，在手账与检索透视中完整可追溯。

### 2.3 隐私边界：检索层与存储层硬隔离（非 Prompt 约束）
- 「悄悄话树洞」单独存储于 `secrets` 表，**严禁写入公共 `memories_fts` 倒排索引**。
- `MemoryRepository.searchMemories(..., includeSecrets = false)` 在 SQL 层硬过滤；正常聊天、桌宠、主动关心与 `recall_memories` 工具均无法读取。
- 在 **Brain Inspector → Memory RAG** 中可直观看到 `excludedSecretsCount` 审计计数。

### 2.4 主动关心效用与克制决策器（Proactive Utility & Restraint）
摒弃“定时弹窗轰炸”，每次心跳通过显式效用函数评估并落盘审计日志（包括 **SUPPRESSED** 未打扰的决策）：

$$\text{TriggerScore} = 0.40 \cdot \text{Urgency} + 0.30 \cdot \text{ContextFit} + 0.20 \cdot \text{EmotionalNeed} - 0.35 \cdot \text{InterruptionCost}$$

- **情境感知**：结合距离上次互动时长、时段（夜间放松 vs 免打扰）、以及**可选的、用户显式授权的 `UsageStatsManager` 前台应用感知**（刷休闲 App 低打扰成本 vs 钉钉/飞书工作专注保护）。
- **指数退避防骚扰**：若用户多次关闭主动关心气泡而不回复，`ignored_streak` 递增，有效冷却按 $\text{base} \times 1.65^{\text{streak}}$ 指数拉长，并叠加 `InterruptionCost` 惩罚。
- **分级触达**：`SUPPRESSED`（静默跳过）/ `PEEK_SILENT`（贴边探头+微光提示点）/ `BUBBLE_SOFT`（轻气泡主动开口）。

### 2.5 连续 PAD 情感状态机 + 稳态回归
- 维护 `Valence [-1, 1]`（愉悦度）、`Arousal [-1, 1]`（唤醒度）、`Affinity [0, 100]`、`Energy`、`Hunger` 与最近 18 个历史轨迹点。
- 单轮情绪偏移受动量与边界裁剪（防瞬移崩坏），并随空闲时间按人设基线做**指数稳态回归（Homeostasis）**。

### 2.6 跨界面单源同步与 AI Soul Re-Sync
- **AI Soul Re-Sync**：修改人设后将自由文本性格编译为可执行的行为策略（Live 模式下由 DeepSeek 编译），同步下发至小屋与悬浮窗。
- **可切换 Provider（共享同一条 Agent 管道）**：离线 Demo 模式并非写死假页面，而是作为 `LlmProvider` 的一个实现输出真实 `LlmToolCall`，完整经过 ReAct、ToolRegistry、SQLite、AffectEngine 与 TraceLogger；填入 DeepSeek API Key 后无缝切换至 `DeepSeekProvider`。

---

## 3. 统一多模态模型网关与 3D 具身陪伴空间扩展

随着产品从早期 2.5D 舞台升级为全三维具身陪伴应用，架构新增两大核心子系统（遵循 [docs/README.md](README.md) 的 **Docs-First 文档先行规范** 持续演进）：

### 3.1 统一多模态模型网关层（`gateway/`）
- 详见专项文档：**[docs/MODEL_GATEWAY.md](MODEL_GATEWAY.md)**。
- 独立封装 LLM 流式工具路由、7 款免费高自然度中文神经少女 TTS 声线与本地离线神经网络 ASR，配合前端 WebAudio `AnalyserNode` 输出实时语音振幅包络驱动 3D 角色口型同步。

### 3.2 3D 具身生活空间与下一代 v4 VRM 二次元渲染路线
- 详见专项架构决策与路线图文档：**[docs/3D_CHARACTER_AND_SCENE_ROADMAP.md](3D_CHARACTER_AND_SCENE_ROADMAP.md)**。
- **已落地具身编排基线（v3.1）**：四面墙自动切墙封闭小屋、窗外四层真 3D 昼夜视差世界、掀被/盖被双态床铺、电脑电竞桌与耳机道具、无弹窗原地空间语音通话舱（`InSceneVoiceDock.tsx`）、基于 Utility AI 的自治日程大脑（`DailyRoutineBrain.ts`）以及 `perform_room_action` 自然语言具身走位交互。
- **已拍板下一代换代方向（v4）**：由 AI 单网格泥塑角色与几何体房间全面升级为 **原生 VRM 1.0 模块化分件角色（`3.5～4.5` 头身灵动比例 + `@pixiv/three-vrm` MToon/SDF 赛璐璐渲染 + `SpringBone` 发丝耳朵物理引擎 + `.vrma` 真人少女光学动捕） + Blender Cycles 全局光烘焙二次元卧室（配合 Tripo 3D 高精家具软装与 `EffectComposer` Bloom 电影感后期）**。
