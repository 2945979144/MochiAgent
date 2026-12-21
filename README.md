# Mochi 麻薯 · Cognitive Companion Agent

> **On-Device & Cloud-Streaming Embodied Cognitive Companion Agent (Android Native Overlay + Kotlin Dual-Loop Agent Core + Unified Model Gateway + Three.js 3D Living Space)**

技术文档中心、**Docs-First（文档先行）研发规范**、3D 角色与空间选型复盘及下一代 **v4 原生 VRM 二次元架构路线图** 请参见：[docs/README.md](docs/README.md) 与 [docs/3D_CHARACTER_AND_SCENE_ROADMAP.md](docs/3D_CHARACTER_AND_SCENE_ROADMAP.md)。

---

## 核心特性

* **跨应用真机系统级悬浮桌宠（`PetOverlayService`）**：基于原生 `TYPE_APPLICATION_OVERLAY` + `ForegroundService(specialUse)`，支持在任意 App 上层悬浮拖拽、**贴边自动吸附切换侧边探头姿态**、单击唤起带软键盘焦点的底部微聊窗、双击摸头弹性反馈、长按快捷胶囊与常驻通知栏倒计时联动。
* **进程级单源认知内核（`AppRuntime` + `AgentEventBus`）**：Agent 运行时下沉至原生 Kotlin 进程级单例（而非 WebView JS），退回手机桌面或切换应用后依然独立存活；桌面悬浮窗与小屋主界面的对话、记忆、情绪、人设与装扮 100% 实时同步。
* **MemGPT 双层记忆架构（Pinned Core Memory + SQLite FTS4 Hybrid RAG）**：
  * **Tier 1 — 常驻自编辑核心画像（`CoreMemory` + `upsert_core_memory`）**：结构化维护用户长期身份、饮食禁忌与核心偏好三元组（如记住“花生严重过敏”后，跨轮询问“点宫保鸡丁”时零字面重合也能主动拦截预警）。
  * **Tier 2 — 混合四因子情节检索**：原生兼容全系 Android SQLite 的 FTS4 + 自定义 CJK Bigram 分词 + 余弦相似度，融合 `0.25·Recency(遗忘曲线强化) + 0.20·Importance + 0.45·Relevance + 0.10·Affect` 排序，并支持同主题偏好变更的 **`superseded` 冲突消解与版本血缘追踪**。
* **SQL 检索层隐私硬隔离**：「悄悄话树洞」存储于独立 `secrets` 表且不入公共 FTS 倒排索引，常规对话、桌宠气泡与主动关心在 SQL 查询层强制物理隔离。
* **双回路 ReAct 工具编排 + 双端 SSE 逐字流式推理**：
  * **System 1（快回路）**：感知 → 混合检索 → 分段 Token 预算组装 → 有界 ReAct 工具循环（10 个强类型客户端工具，支持参数异常自愈与云端故障无感回退）。
  * **System 2（慢回路）**：非阻塞后台异步记忆巩固 + 主动关心效用与指数退避门控（`TriggerScore = 0.40·Urgency + 0.30·ContextFit + 0.20·EmotionalNeed − 0.35·InterruptionCost`，支持免打扰时段、可选 `UsageStatsManager` 前台感知与 `ignored_streak` 退避）+ **AI Soul Re-Sync** 人设策略编译。
* **2.5D 活体化陪伴舞台与多模态商业闭环**：
  * **角色活体化与直觉物理交互**：三层 2.5D 空间视差、随呼吸反向缩放的椭圆接地阴影、随机自然眨眼、流式说话节律、**房间自主活动状态机**（溜达看窗外 / 玩复古掌机 / 打盹）以及**舞台直接拖拽食物到嘴边投喂**（喜欢前倾张嘴 / 苦瓜青汁侧身嫌弃躲闪）。
  * **Mochi Live 实时语音陪伴舱**：60fps `<canvas>` 多谐波流体灵犀光球 + 实时语音识别与人设调校 TTS 朗读。
  * **多模态聊天识图 & 实景相机合拍拍立得**：支持上传实拍照片进行端侧视觉特征提取与流式共情互动；支持调起真机前/后置摄像头或相册合成 `880×1140` 馆藏级实景合拍拍立得 PNG。
  * **心意琥珀经济闭环 & Mochi Plus 会员订阅 & 纯 WebAudio 合成环境声景**。
  * **Cognitive Engine 工作台**：Linear / Anthropic Workbench 风格暗色观测台，实时透视 `Trace` 瀑布流、`Memory` 核心画像与四因子打分、`Affect` 2D PAD 情感轨迹、`Proactive` 决策审计日志与 `Playbook` 场景验证台。

---

## 快速开始

### 1. Web 端开发与实时预览
```powershell
cd web
npm install
# 可选：在 web/.env.local 中配置 VITE_DEFAULT_DEEPSEEK_KEY=sk-xxx（已被 .gitignore 忽略）
npm run dev
```
也可直接在应用右上角 **⚙️ 设置** 中填入 DeepSeek API Key（兼容任意 OpenAI Chat Completions 接口），实时发起浏览器端 HTTPS SSE 流式对话与工具调用。

### 2. 一键构建 Android APK 与运行单元测试
在根目录 `local.properties`（已被 `.gitignore` 忽略）中指向本地 Android SDK（可选配置 `deepseek.apiKey=sk-xxx`）：
```properties
sdk.dir=D\:\\Android\\sdk
```
然后执行一键构建脚本：
```powershell
.\build.ps1
# 若已连接 Android 真机或启动模拟器，可附加 -Install 直接安装：
.\build.ps1 -Install
```

---

## 文档索引（Docs-First 研发规范）

> **研发约定**：凡涉及架构演进、技术选型、3D 角色/场景管线或跨端协议变更，**一律先更新 `docs/` 下对应技术文档对齐方案，再进入代码与资产开发**。

* 技术文档中心与研发规范：[docs/README.md](docs/README.md)
* **3D 角色与陪伴空间选型复盘 & v4 终极路线图**：[docs/3D_CHARACTER_AND_SCENE_ROADMAP.md](docs/3D_CHARACTER_AND_SCENE_ROADMAP.md)
* 统一多模态模型网关层（LLM / TTS / ASR）：[docs/MODEL_GATEWAY.md](docs/MODEL_GATEWAY.md)
* 系统认知架构与算法细节：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
* 原生桥接与具身空间事件契约：[docs/CONTRACT.md](docs/CONTRACT.md)
* 演示动线参考：[docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)
