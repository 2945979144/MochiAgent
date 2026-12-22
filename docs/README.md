# MochiAgent 技术文档中心（Engineering Docs & ADR Hub）

本目录是 **MochiAgent（麻薯 · 具身情感陪伴 Agent 应用）** 的唯一技术架构、美术管线选型与跨端契约事实源（Single Source of Truth）。

---

## 📌 Docs-First 研发规范（文档先行宪章）

为保证产品审美、架构演进与工程实现始终高度一致，仓库严格执行 **Docs-First（文档先行）** 流程：

1. **先写文档，再动代码**：凡涉及核心技术选型变更、3D 角色与场景渲染管线升级、模型网关（LLM / TTS / ASR）协议调整、或跨端桥接契约修改，**必须先在 `docs/` 下新建或更新对应设计文档**，明确问题根因、备选方案对比与验收标准后再进入编码或资产制作。
2. **基线同步更新**：每次阶段性方案落地后，必须同步更新文档中的「当前实现基线（Current Baseline）」与演进记录，杜绝文档与代码脱节。
3. **诚实复盘原则**：对验证效果不达预期的技术尝试（如早期 AI 单图泥塑建模或程序化几何房间），必须在文档中保留客观根因复盘，避免团队重复踩坑。

---

## 📚 文档导航索引

| 文档 | 核心内容 | 状态 |
| :--- | :--- | :--- |
| **[3D_CHARACTER_AND_SCENE_ROADMAP.md](3D_CHARACTER_AND_SCENE_ROADMAP.md)** | **【核心选型与 v4+ 融合架构】** 3D 角色与陪伴空间 v1→v3 根因复盘、行业调研（米哈游 NPR / VRM 1.0 / Tripo 3D / 3A 漫游管线对比）、以及 **v4+ 原生 VRM 1.0 分件角色 + MToon/SDF + SpringBone 物理 + 16 段 VRMA 真人动捕 + CC0 超清材质提纯/物理规律精雕/离线光追 GI 丁达尔体积光卧室** 落地架构 | **v4+ 已全面落地运行** |
| **[ARCHITECTURE.md](ARCHITECTURE.md)** | 全栈认知与具身架构总览：Android Kotlin 双回路认知内核（System 1/2）、MemGPT 双层记忆与 FTS4 检索、PAD 情感稳态、统一模型网关与 v4+ VRM 具身空间运行时拓扑 | 已同步至 v4+ 基线 |
| **[MODEL_GATEWAY.md](MODEL_GATEWAY.md)** | 统一模型网关层（`gateway/` FastAPI + `web/src/gateway/` + Android `com.mochi.agent.gateway`）：LLM 流式路由、7 款免费高拟真神经少女音色 TTS 评测矩阵、本地离线 ASR 与实时口型音频包络协议 | 已落地运行 |
| **[CONTRACT.md](CONTRACT.md)** | Kotlin ↔ WebView 原生桥接协议、枚举契约与 `perform_room_action` / `embodied_action` v4+ VRM 具身空间事件规范 | 已同步至 v4+ 基线 |
| **[DEMO_SCRIPT.md](DEMO_SCRIPT.md)** | 核心认知能力（跨轮隐式记忆推理、偏好冲突覆盖、主动关心指数退避、隐私硬隔离）验证剧本 | 已落地运行 |
