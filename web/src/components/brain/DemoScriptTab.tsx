import React from 'react';
import { ArrowUpRight, Layers, Play } from 'lucide-react';

export type DemoScenarioId =
  | 'tsundere'
  | 'memory_loops'
  | 'conflict_override'
  | 'multi_tool'
  | 'proactive_backoff'
  | 'privacy_isolation';

interface DemoScriptTabProps {
  onRunScenario: (id: DemoScenarioId) => void;
}

const SCENARIOS: {
  id: DemoScenarioId;
  num: string;
  title: string;
  desc: string;
  cta: string;
  tag: string;
  accent: string;
}[] = [
  {
    id: 'tsundere',
    num: '01',
    title: '灵魂策略约束与情绪环跃迁',
    desc: '切换至「毒舌傲娇」人格内核并注入调侃语句，实时观测 Soul Policy 边界约束下的语感一致性与 PAD Arousal 向量跃升。',
    cta: '注入情境',
    tag: 'Persona · PAD',
    accent: 'text-fuchsia-300 border-fuchsia-400/25 bg-fuchsia-500/10',
  },
  {
    id: 'memory_loops',
    num: '02',
    title: '隐式意图抽取与开放闭环追踪',
    desc: '注入包含周末心愿与次日日程的自然对话，观测 ReAct 引擎并行触发 track_open_loop 并将牵挂事项结构化落库。',
    cta: '运行验证',
    tag: 'Open Loops',
    accent: 'text-amber-200 border-amber-400/25 bg-amber-500/10',
  },
  {
    id: 'conflict_override',
    num: '03',
    title: '记忆冲突消解与版本谱系追踪',
    desc: '注入「戒掉美式、改喝无糖燕麦拿铁」的新近偏好，验证旧「冰美式」记忆自动转入 superseded 状态并完整保留演进谱系。',
    cta: '运行验证',
    tag: 'Conflict Lineage',
    accent: 'text-cyan-200 border-cyan-400/25 bg-cyan-500/10',
  },
  {
    id: 'multi_tool',
    num: '04',
    title: '单回合多工具协同空间编排',
    desc: '注入疲惫夜归情境，观测单次 ReAct 推理同步编排空间场景切换（雨夜暖灯）、陪伴计时器启动与情绪状态迁移。',
    cta: '运行验证',
    tag: 'Multi-Tool ReAct',
    accent: 'text-emerald-300 border-emerald-400/25 bg-emerald-500/10',
  },
  {
    id: 'proactive_backoff',
    num: '05',
    title: '主动关怀效用门控与指数退避',
    desc: '预约 10 秒后跨表面桌面关怀评估，可切回系统桌面观测悬浮气泡，并通过连续忽略验证 ignored_streak 指数退避冷却。',
    cta: '预约评估',
    tag: 'Utility Gate',
    accent: 'text-orange-200 border-orange-400/25 bg-orange-500/10',
  },
  {
    id: 'privacy_isolation',
    num: '06',
    title: '私密树洞检索层 SQL 物理隔离',
    desc: '前往「悄悄话」树洞（初始保护码 0000）封存私密心事，随后在 Memory 检索台验证 excludedSecretsCount 与零数据泄露。',
    cta: '前往验证',
    tag: 'SQL Isolation',
    accent: 'text-violet-300 border-violet-400/25 bg-violet-500/10',
  },
];

export const DemoScriptTab: React.FC<DemoScriptTabProps> = ({ onRunScenario }) => {
  return (
    <div className="space-y-4">
      {/* Playbook Hero Header Card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1017] p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.14em] text-slate-400">
            Validation Suite · 6 Scenarios
          </span>
          <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 font-mono text-[9.5px] text-slate-300">
            <ArrowUpRight className="h-2.5 w-2.5 text-slate-400" />
            Live Telemetry
          </span>
        </div>
        <h3 className="mt-1.5 text-[14.5px] font-semibold tracking-[-0.01em] text-white">
          Scenario Playbook · 核心认知能力验证台
        </h3>
        <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">
          一键注入真实多模态情境，实时观测记忆冲突消解、多工具编排与主动克制引擎
        </p>
      </section>

      {/* Neural Runtime Topology */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1017] p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-200">
            <Layers className="h-3.5 w-3.5 text-slate-400" />
            <span>Mochi Neural Runtime Topology</span>
          </div>
          <span className="font-mono text-[9.5px] text-slate-500">E2E PIPELINE</span>
        </div>
        <pre className="obsidian-scroll overflow-x-auto rounded-xl border border-white/[0.07] bg-[#07090E] p-3 font-mono text-[9.5px] leading-[1.6] text-slate-300">
{`┌────────────── Surfaces (Unified Event Bus) ──────────────┐
│  Room Stage 2.5D  │  System Overlay Pet  │  Proactive BG │
└────────────────────────────┬─────────────────────────────┘
                             ▼
┌──────────────── Mochi Neural Orchestrator ───────────────┐
│ 1. Perception   -> Temporal, Surface & UsageStats Signal │
│ 2. Hybrid RAG   -> FTS4 + Cosine (SQL Secret Isolation)  │
│ 3. ReAct Loop   -> DeepSeek / On-Device + 9 Typed Tools  │
│ 4. Affect PAD   -> V×A Circumplex + Homeostasis Decay    │
│ 5. System-2     -> Async Consolidation & Conflict Graph  │
└────────────────────────────┬─────────────────────────────┘
                             ▼
┌────────────── SQLite Store + Utility Gate ───────────────┐
│ memories │ open_loops │ secrets (guarded) │ trace_spans  │
└──────────────────────────────────────────────────────────┘`}
        </pre>
      </section>

      {/* Linear-Style Validation Scenario Cards */}
      <section className="space-y-2.5">
        {SCENARIOS.map((s) => (
          <div
            key={s.id}
            className="group rounded-2xl border border-white/[0.08] bg-[#0D1017] p-3.5 transition-all duration-150 hover:border-white/[0.16] hover:bg-[#111520]"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex h-5 items-center rounded-md border border-white/[0.08] bg-white/[0.03] px-1.5 font-mono text-[10px] font-semibold text-slate-400">
                  {s.num}
                </span>
                <h4 className="truncate text-[13px] font-semibold tracking-[-0.01em] text-slate-100">
                  {s.title}
                </h4>
              </div>
              <span className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[9px] font-medium ${s.accent}`}>
                {s.tag}
              </span>
            </div>

            <p className="mt-2 text-[11.5px] leading-relaxed text-slate-400">
              {s.desc}
            </p>

            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => onRunScenario(s.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.06] px-3 py-1.5 text-[11px] font-medium text-slate-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition hover:border-white/[0.22] hover:bg-white/[0.11] active:scale-95"
              >
                <Play className="h-2.5 w-2.5 fill-current text-slate-300" />
                <span>{s.cta}</span>
              </button>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
};
