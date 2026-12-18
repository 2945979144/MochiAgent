import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  Database,
  FileCode2,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type { TraceDto } from '../../types';
import {
  formatSigned,
  formatTime,
  getSpanStyle,
  prettyJson,
} from '../../utils';

interface TraceTabProps {
  traces: TraceDto[];
  selectedTraceId: string | null;
  onSelectTrace: (id: string) => void;
}

const SECTION_COLORS = [
  'bg-violet-400',
  'bg-cyan-400',
  'bg-emerald-400',
  'bg-amber-400',
  'bg-rose-400',
  'bg-sky-400',
];

export const TraceTab: React.FC<TraceTabProps> = ({
  traces,
  selectedTraceId,
  onSelectTrace,
}) => {
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [showPromptSnapshot, setShowPromptSnapshot] = useState(false);

  const trace = useMemo(() => {
    if (traces.length === 0) return null;
    if (selectedTraceId) {
      const found = traces.find((t) => t.id === selectedTraceId);
      if (found) return found;
    }
    return traces[0];
  }, [traces, selectedTraceId]);

  if (!trace) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-12 text-center text-[12.5px] text-slate-400">
        暂无 Trace 记录，发送一条对话或触发主动心跳后即可查看完整认知链路。
      </div>
    );
  }

  const maxSpanEnd = Math.max(
    trace.durationMs || 1,
    ...trace.spans.map((s) => s.startOffsetMs + Math.max(1, s.durationMs)),
  );
  const totalSectionTokens = trace.promptSections.reduce((acc, s) => acc + s.approxTokens, 0) || 1;
  const totalBudget = trace.promptSections.reduce((acc, s) => acc + s.budgetTokens, 0) || 2400;

  return (
    <div className="space-y-4">
      {/* Trace Selector */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[10.5px] text-slate-400">
          <span className="font-mono uppercase tracking-wider">Recent Traces ({traces.length})</span>
          <span className="font-mono text-slate-500">newest first</span>
        </div>
        <div className="hide-scrollbar flex gap-2 overflow-x-auto pb-1">
          {traces.map((t) => {
            const active = t.id === trace.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTrace(t.id)}
                className={`w-[200px] shrink-0 rounded-xl border p-2.5 text-left transition ${
                  active
                    ? 'border-cyan-400/60 bg-cyan-500/15 shadow-[0_0_20px_rgba(34,211,238,0.12)]'
                    : 'border-white/10 bg-[#111827]/70 hover:border-white/20'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase ${
                      t.kind === 'proactive'
                        ? 'bg-orange-500/20 text-orange-300'
                        : t.kind === 'turn'
                          ? 'bg-violet-500/20 text-violet-300'
                          : 'bg-slate-600/30 text-slate-300'
                    }`}
                  >
                    {t.kind}
                  </span>
                  <span className="font-mono text-[9.5px] text-slate-400">{formatTime(t.startedAt)}</span>
                </div>
                <p className="mt-1.5 truncate text-[11.5px] font-medium text-slate-100">
                  {t.userInput || '(无输入)'}
                </p>
                <div className="mt-1.5 flex items-center gap-2 font-mono text-[9.5px] text-slate-400">
                  <span>{t.durationMs}ms</span>
                  <span>·</span>
                  <span>{t.promptTokens + t.completionTokens} tok</span>
                  <span>·</span>
                  <span className={t.toolCalls.length > 0 ? 'text-amber-300' : ''}>{t.toolCalls.length} tools</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Trace Summary Header */}
      <div className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[10.5px] text-cyan-300">{trace.id}</span>
            <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[9.5px] text-slate-300">
              src:{trace.source}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-[10.5px]">
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Clock className="h-3 w-3" />
              {trace.durationMs}ms
            </span>
            <span className="text-slate-500">|</span>
            <span className="text-violet-300">
              {trace.promptTokens}↑ / {trace.completionTokens}↓
            </span>
          </div>
        </div>
        <div className="mt-2.5 space-y-1.5 text-[11.5px]">
          <div className="rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-slate-200">
            <span className="mr-1.5 font-mono text-[9.5px] font-semibold text-sky-300">IN</span>
            {trace.userInput}
          </div>
          <div className="rounded-lg bg-cyan-500/[0.06] px-2.5 py-1.5 text-slate-200">
            <span className="mr-1.5 font-mono text-[9.5px] font-semibold text-emerald-300">OUT</span>
            <span className="line-clamp-3">{trace.assistantOutput}</span>
          </div>
        </div>
        {trace.error && (
          <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 font-mono text-[10.5px] text-rose-200">
            ERROR: {trace.error}
          </div>
        )}
      </div>

      {/* Waterfall Timeline */}
      {trace.spans.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
          <div className="mb-2.5 flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
              <Activity className="h-3.5 w-3.5 text-cyan-400" />
              <span>Waterfall Timeline</span>
            </h3>
            <span className="font-mono text-[10px] text-slate-400">total {maxSpanEnd} ms</span>
          </div>
          <div className="space-y-2">
            {trace.spans.map((span, idx) => {
              const style = getSpanStyle(span.kind);
              const leftPct = Math.min(96, (span.startOffsetMs / maxSpanEnd) * 100);
              const widthPct = Math.max(2.5, Math.min(100 - leftPct, (Math.max(1, span.durationMs) / maxSpanEnd) * 100));
              return (
                <div key={idx} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={`shrink-0 rounded px-1 py-[1px] font-mono text-[8.5px] font-semibold ${style.bg} ${style.text}`}>
                        {style.label}
                      </span>
                      <span className="truncate font-medium text-slate-200">{span.name}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[9.5px] text-slate-400">
                      {span.durationMs}ms
                    </span>
                  </div>
                  <div className="relative h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className={`absolute top-0 h-full rounded-full ${style.bar} ${
                        span.status === 'skipped' ? 'opacity-40' : span.status === 'error' ? 'bg-rose-500' : 'opacity-95'
                      }`}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    />
                  </div>
                  {span.detail && (
                    <p className="truncate font-mono text-[9.5px] text-slate-400/85">{span.detail}</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Tool Calls */}
      {trace.toolCalls.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
          <h3 className="mb-2.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
            <Wrench className="h-3.5 w-3.5 text-amber-400" />
            <span>Tool Calls ({trace.toolCalls.length})</span>
          </h3>
          <div className="space-y-2">
            {trace.toolCalls.map((tc) => {
              const isOpen = Boolean(expandedTools[tc.id]);
              return (
                <div key={tc.id} className="overflow-hidden rounded-xl border border-white/10 bg-[#0b101d]">
                  <button
                    type="button"
                    onClick={() => setExpandedTools((p) => ({ ...p, [tc.id]: !isOpen }))}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${tc.ok ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                      <span className="truncate font-mono text-[11px] font-semibold text-amber-200">{tc.name}</span>
                      {tc.healed && (
                        <span className="shrink-0 rounded bg-emerald-500/20 px-1.5 py-[1px] font-mono text-[8.5px] font-bold text-emerald-300 ring-1 ring-emerald-400/40">
                          HEALED
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-[9.5px] text-slate-400">
                      <span>{tc.durationMs}ms</span>
                      {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </div>
                  </button>
                  {isOpen && (
                    <div className="space-y-2 border-t border-white/10 p-3 font-mono text-[10px]">
                      <div>
                        <div className="mb-1 text-[9px] uppercase tracking-wider text-slate-400">Arguments</div>
                        <pre className="obsidian-scroll overflow-x-auto rounded-lg bg-black/40 p-2 text-cyan-200">
                          {prettyJson(tc.argumentsJson)}
                        </pre>
                      </div>
                      <div>
                        <div className="mb-1 text-[9px] uppercase tracking-wider text-slate-400">Result</div>
                        <pre className="obsidian-scroll overflow-x-auto rounded-lg bg-black/40 p-2 text-emerald-200">
                          {prettyJson(tc.resultJson)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* DeepSeek Reasoning */}
      {trace.reasoningContent && (
        <section className="rounded-2xl border border-violet-400/25 bg-violet-950/25 p-3.5">
          <h3 className="mb-2 inline-flex items-center gap-1.5 text-[12px] font-semibold text-violet-200">
            <Cpu className="h-3.5 w-3.5 text-violet-400" />
            <span>Reasoning Content</span>
          </h3>
          <p className="whitespace-pre-wrap font-mono text-[10.5px] leading-relaxed text-violet-100/85">
            {trace.reasoningContent}
          </p>
        </section>
      )}

      {/* Affect Delta */}
      {trace.affectDelta && (
        <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
              <Sparkles className="h-3.5 w-3.5 text-rose-400" />
              <span>Affect Delta (PAD)</span>
            </h3>
            <span className="font-mono text-[10px] text-rose-300">
              {trace.affectDelta.fromMood} → {trace.affectDelta.toMood}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
            {[
              { k: 'ΔV', v: trace.affectDelta.valenceDelta },
              { k: 'ΔA', v: trace.affectDelta.arousalDelta },
              { k: 'ΔAff', v: trace.affectDelta.affinityDelta },
              { k: 'ΔE', v: trace.affectDelta.energyDelta },
              { k: 'ΔH', v: trace.affectDelta.hungerDelta },
            ].map((item) => (
              <span
                key={item.k}
                className={`rounded-full border px-2 py-0.5 ${
                  item.v > 0
                    ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                    : item.v < 0
                      ? 'border-rose-400/30 bg-rose-500/15 text-rose-300'
                      : 'border-white/10 bg-white/5 text-slate-400'
                }`}
              >
                {item.k} {formatSigned(item.v, 2)}
              </span>
            ))}
          </div>
          {trace.affectDelta.reason && (
            <p className="mt-1.5 text-[10.5px] text-slate-400">{trace.affectDelta.reason}</p>
          )}
        </section>
      )}

      {/* Retrieved Memories */}
      {trace.retrievedMemories.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
          <h3 className="mb-2.5 inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
            <Database className="h-3.5 w-3.5 text-cyan-400" />
            <span>Retrieved Memories ({trace.retrievedMemories.length})</span>
          </h3>
          <div className="space-y-2.5">
            {trace.retrievedMemories.map((hit) => (
              <div key={hit.memory.id} className="rounded-xl border border-white/10 bg-[#0b101d] p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11.5px] leading-snug text-slate-200">{hit.memory.content}</p>
                  <span className="shrink-0 rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-300">
                    {hit.totalScore.toFixed(2)}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1.5 font-mono text-[9px] text-slate-400">
                  {[
                    { l: 'REC', v: hit.recency, c: 'bg-sky-400' },
                    { l: 'IMP', v: hit.importance, c: 'bg-amber-400' },
                    { l: 'REL', v: hit.relevance, c: 'bg-cyan-400' },
                    { l: 'AFF', v: hit.affectCongruence, c: 'bg-rose-400' },
                  ].map((f) => (
                    <div key={f.l}>
                      <div className="flex justify-between">
                        <span>{f.l}</span>
                        <span>{f.v.toFixed(2)}</span>
                      </div>
                      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-white/10">
                        <div className={`h-full rounded-full ${f.c}`} style={{ width: `${Math.min(100, f.v * 100)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Token-Budgeted Prompt Sections */}
      {trace.promptSections.length > 0 && (
        <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
              <FileCode2 className="h-3.5 w-3.5 text-emerald-400" />
              <span>Token-Budgeted Prompt</span>
            </h3>
            <span className="font-mono text-[10px] text-slate-400">
              {totalSectionTokens} / {totalBudget} tok
            </span>
          </div>

          {/* Stacked Bar */}
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/10">
            {trace.promptSections.map((sec, i) => (
              <div
                key={sec.name}
                title={`${sec.name}: ${sec.approxTokens} tok`}
                className={`${SECTION_COLORS[i % SECTION_COLORS.length]} h-full border-r border-[#0b0f19] last:border-r-0`}
                style={{ width: `${Math.max(3, (sec.approxTokens / totalBudget) * 100)}%` }}
              />
            ))}
          </div>

          <div className="mt-2.5 space-y-1.5">
            {trace.promptSections.map((sec, i) => (
              <div key={sec.name} className="flex items-center justify-between text-[10.5px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className={`h-2 w-2 shrink-0 rounded-sm ${SECTION_COLORS[i % SECTION_COLORS.length]}`} />
                  <span className="truncate text-slate-300">{sec.name}</span>
                </div>
                <span className="shrink-0 font-mono text-[9.5px] text-slate-400">
                  {sec.approxTokens} / {sec.budgetTokens}
                </span>
              </div>
            ))}
          </div>

          {trace.promptSnapshot && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => setShowPromptSnapshot((v) => !v)}
                className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-[#0b101d] px-3 py-2 font-mono text-[10.5px] text-cyan-300"
              >
                <span>{showPromptSnapshot ? '收起完整 Prompt Snapshot' : '展开完整 Prompt Snapshot'}</span>
                {showPromptSnapshot ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
              {showPromptSnapshot && (
                <pre className="obsidian-scroll mt-2 max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-white/10 bg-black/50 p-3 font-mono text-[10px] leading-relaxed text-slate-300">
                  {trace.promptSnapshot}
                </pre>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
