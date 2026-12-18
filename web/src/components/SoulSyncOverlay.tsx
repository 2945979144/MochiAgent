import React from 'react';
import { Check, Cpu, Loader2, Sparkles } from 'lucide-react';

export interface SoulSyncState {
  visible: boolean;
  step: number;
  label: string;
  done: boolean;
}

interface SoulSyncOverlayProps {
  state: SoulSyncState;
}

const STEPS = [
  { id: 1, title: '解析性格与经历', sub: 'Extracting persona traits, boundaries & tone anchors' },
  { id: 2, title: '编译语感与行为策略', sub: 'Synthesizing compiledPolicy & affect damping rules' },
  { id: 3, title: '同步至记忆与桌面悬浮窗', sub: 'Broadcasting live state to Room & PetOverlayService' },
];

export const SoulSyncOverlay: React.FC<SoulSyncOverlayProps> = ({ state }) => {
  if (!state.visible) return null;

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex items-center justify-center bg-[#060912]/85 px-6 backdrop-blur-2xl">
      <div className="relative w-full max-w-[330px] overflow-hidden rounded-[28px] border border-cyan-400/25 bg-[#0d1424]/95 p-6 text-slate-100 shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
        {/* Ambient Glow */}
        <div
          className="pointer-events-none absolute -top-20 left-1/2 h-44 w-44 -translate-x-1/2 rounded-full opacity-45 blur-3xl"
          style={{ background: state.done ? 'radial-gradient(circle, #34d399, transparent 70%)' : 'radial-gradient(circle, #22d3ee, #8b5cf6 55%, transparent 75%)' }}
        />

        <div className="relative flex flex-col items-center text-center">
          <div className="relative mb-4 flex h-14 w-14 items-center justify-center">
            {!state.done && (
              <span className="animate-aura-orbit absolute inset-0 rounded-full border-2 border-transparent border-t-cyan-400 border-r-violet-400" />
            )}
            <div
              className={`flex h-11 w-11 items-center justify-center rounded-full border transition-colors ${
                state.done
                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
                  : 'border-cyan-400/35 bg-cyan-500/15 text-cyan-300'
              }`}
            >
              {state.done ? <Sparkles className="h-5 w-5" /> : <Cpu className="h-5 w-5" />}
            </div>
          </div>

          <p className="font-mono text-[10px] font-semibold tracking-[0.26em] text-cyan-300/90 uppercase">
            AI Soul Re-Sync
          </p>
          <h3 className="mt-1 text-[17px] font-semibold tracking-tight text-white">
            {state.done ? '灵魂策略同步完成' : '正在重构伴侣内核…'}
          </h3>
        </div>

        <div className="relative mt-6 space-y-3">
          {STEPS.map((s) => {
            const isCompleted = state.done || state.step > s.id;
            const isCurrent = !state.done && state.step === s.id;
            return (
              <div
                key={s.id}
                className={`flex items-start gap-3 rounded-2xl border px-3.5 py-2.5 transition-all duration-300 ${
                  isCompleted
                    ? 'border-emerald-400/30 bg-emerald-500/10'
                    : isCurrent
                      ? 'border-cyan-400/40 bg-cyan-500/10 shadow-[0_0_20px_rgba(34,211,238,0.12)]'
                      : 'border-white/5 bg-white/[0.02] opacity-45'
                }`}
              >
                <div
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                    isCompleted
                      ? 'bg-emerald-400 text-slate-950'
                      : isCurrent
                        ? 'bg-cyan-400/20 text-cyan-300'
                        : 'bg-white/10 text-slate-400'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="h-3 w-3 stroke-[3]" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    s.id
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-slate-100">{s.title}</div>
                  <div className="mt-0.5 truncate font-mono text-[9.5px] text-slate-400">{s.sub}</div>
                </div>
              </div>
            );
          })}
        </div>

        {state.label && (
          <p className="mt-4 text-center font-mono text-[10.5px] text-slate-400">
            {state.label}
          </p>
        )}
      </div>
    </div>
  );
};
