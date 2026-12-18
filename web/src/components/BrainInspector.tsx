import React, { useEffect, useState } from 'react';
import {
  Activity,
  BellRing,
  Compass,
  Cpu,
  Database,
  Download,
  Terminal,
  X,
} from 'lucide-react';
import type { SimulationRequest } from '../bridge';
import type { AppSnapshotDto } from '../types';
import { AffectPadTab } from './brain/AffectPadTab';
import { DemoScriptTab, type DemoScenarioId } from './brain/DemoScriptTab';
import { MemoryRagTab } from './brain/MemoryRagTab';
import { ProactiveTab } from './brain/ProactiveTab';
import { TraceTab } from './brain/TraceTab';

export type BrainTab = 'trace' | 'rag' | 'pad' | 'proactive' | 'demo';

interface BrainInspectorProps {
  open: boolean;
  initialTab?: BrainTab;
  initialTraceId?: string | null;
  initialRagQuery?: string;
  snapshot: AppSnapshotDto;
  proactiveCountdown: number | null;
  onClose: () => void;
  onExportTraces: () => void;
  onSimulateProactive: (sim: SimulationRequest) => void;
  onSimulateIgnore: () => void;
  onResetStreak: () => void;
  onToggleUsageStats: (enable: boolean) => void;
  onRequestUsageStatsPerm: () => void;
  onRunScenario: (id: DemoScenarioId) => void;
}

const TABS: { id: BrainTab; label: string; icon: React.ReactNode }[] = [
  { id: 'trace', label: 'Trace', icon: <Activity className="h-3 w-3" /> },
  { id: 'rag', label: 'Memory', icon: <Database className="h-3 w-3" /> },
  { id: 'pad', label: 'Affect', icon: <Compass className="h-3 w-3" /> },
  { id: 'proactive', label: 'Proactive', icon: <BellRing className="h-3 w-3" /> },
  { id: 'demo', label: 'Playbook', icon: <Terminal className="h-3 w-3" /> },
];

export const BrainInspector: React.FC<BrainInspectorProps> = ({
  open,
  initialTab = 'trace',
  initialTraceId = null,
  initialRagQuery = '',
  snapshot,
  proactiveCountdown,
  onClose,
  onExportTraces,
  onSimulateProactive,
  onSimulateIgnore,
  onResetStreak,
  onToggleUsageStats,
  onRequestUsageStatsPerm,
  onRunScenario,
}) => {
  const [tab, setTab] = useState<BrainTab>(initialTab);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(initialTraceId);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      if (initialTraceId) {
        setSelectedTraceId(initialTraceId);
        setTab('trace');
      }
    }
  }, [open, initialTab, initialTraceId]);

  if (!open) return null;

  const { settings, isNativeAndroid, traces, affect, proactiveStatus, permissions } = snapshot;
  const isLive = settings.mode !== 'demo' && settings.hasApiKey;
  const activeModel = settings.model || 'deepseek-chat';
  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';

  return (
    <div
      className={`animate-fade-in absolute inset-0 z-40 flex h-full w-full flex-col overflow-hidden bg-[#090B10] text-slate-100 ${topPad}`}
    >
      {/* Subtle Top Studio Ambient Sheen */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-36"
        style={{
          background: 'radial-gradient(ellipse at 50% -10%, rgba(148,163,184,0.09) 0%, rgba(9,11,16,0) 70%)',
        }}
      />

      {/* Workbench Header */}
      <header className="relative shrink-0 border-b border-white/[0.08] px-4 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/[0.1] bg-white/[0.04] text-slate-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
                <Cpu className="h-3.5 w-3.5" />
              </span>
              <h2 className="shrink-0 text-[15px] font-semibold tracking-[-0.015em] text-white">
                Cognitive Engine
              </h2>
              <span
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[9px] font-medium tracking-tight ${
                  isLive
                    ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-400/30 bg-amber-500/10 text-amber-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isLive
                      ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                      : 'bg-amber-300 shadow-[0_0_6px_rgba(252,211,77,0.85)]'
                  }`}
                />
                {isLive ? 'DeepSeek Live' : 'On-Device'}
              </span>
            </div>
            <p className="mt-1 truncate font-mono text-[10px] text-slate-400">
              Mochi Neural Runtime · {activeModel} · {traces.length} traces
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onExportTraces}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 text-[10.5px] font-medium text-slate-200 transition hover:border-white/[0.16] hover:bg-white/[0.07] active:scale-95"
            >
              <Download className="h-3 w-3 text-slate-400" />
              <span>Export</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭 Cognitive Engine"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-slate-300 transition hover:border-white/[0.16] hover:bg-white/[0.08] active:scale-90"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Linear-Style Segmented 5-Tab Bar */}
        <div className="mt-3 grid grid-cols-5 gap-0.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-1">
          {TABS.map((t) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[10.5px] font-medium tracking-tight transition-all ${
                  active
                    ? 'bg-white/[0.1] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_2px_8px_rgba(0,0,0,0.4)]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* Studio Viewport Content */}
      <div className="obsidian-scroll relative flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-3.5">
        {tab === 'trace' && (
          <TraceTab
            traces={traces}
            selectedTraceId={selectedTraceId}
            onSelectTrace={setSelectedTraceId}
          />
        )}
        {tab === 'rag' && (
          <MemoryRagTab initialQuery={initialRagQuery} coreMemory={snapshot.coreMemory} />
        )}
        {tab === 'pad' && <AffectPadTab affect={affect} />}
        {tab === 'proactive' && (
          <ProactiveTab
            status={proactiveStatus}
            permissions={permissions}
            settings={settings}
            proactiveCountdown={proactiveCountdown}
            onSimulate={onSimulateProactive}
            onSimulateIgnore={onSimulateIgnore}
            onResetStreak={onResetStreak}
            onToggleUsageStats={onToggleUsageStats}
            onRequestUsageStatsPerm={onRequestUsageStatsPerm}
          />
        )}
        {tab === 'demo' && <DemoScriptTab onRunScenario={onRunScenario} />}
      </div>
    </div>
  );
};
