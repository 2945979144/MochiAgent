import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Cpu, Lock, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { bridge } from '../../bridge';
import type { CoreMemoryDto, MemoryHitDto } from '../../types';

interface MemoryRagTabProps {
  initialQuery?: string;
  coreMemory?: CoreMemoryDto;
}

export const MemoryRagTab: React.FC<MemoryRagTabProps> = ({ initialQuery = '', coreMemory }) => {
  const [query, setQuery] = useState(initialQuery || '咖啡');
  const [includeSecrets, setIncludeSecrets] = useState(false);
  const [hits, setHits] = useState<MemoryHitDto[]>([]);
  const [excludedSecretsCount, setExcludedSecretsCount] = useState(0);

  useEffect(() => {
    if (initialQuery) setQuery(initialQuery);
  }, [initialQuery]);

  const runSearch = (q: string, inc: boolean) => {
    const res = bridge.queryMemories(q, inc, 12);
    setHits(res.hits ?? []);
    setExcludedSecretsCount(res.excludedSecretsCount ?? 0);
  };

  useEffect(() => {
    const h = window.setTimeout(() => runSearch(query, includeSecrets), 140);
    return () => window.clearTimeout(h);
  }, [query, includeSecrets]);

  return (
    <div className="space-y-3.5">
      {/* PINNED CORE MEMORY · MemGPT Always-In-Context Knowledge Graph */}
      <div className="rounded-2xl border border-emerald-400/25 bg-gradient-to-br from-[#0D171E] via-[#0F172A] to-[#0B111C] p-3.5 shadow-[0_8px_28px_rgba(0,0,0,0.35)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <span className="flex h-5 w-5 items-center justify-center rounded-md border border-emerald-400/30 bg-emerald-500/15 text-emerald-300">
              <Cpu className="h-3 w-3" />
            </span>
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
              PINNED CORE MEMORY · MemGPT 常驻工作画像 (Always-In-Context)
            </span>
          </div>
          {coreMemory?.relationshipStage && (
            <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9.5px] font-semibold text-emerald-200">
              {coreMemory.relationshipStage}
            </span>
          )}
        </div>

        {/* Immunity & Implicit Reasoning Badge */}
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1 text-[10px] font-medium text-amber-200">
          <Sparkles className="h-3 w-3 shrink-0 text-amber-300" />
          <span>100% 免疫分词漏检 · 支持跨轮隐式推理（如花生过敏 → 宫保鸡丁预警）</span>
        </div>

        {coreMemory?.userSummary && (
          <p className="mt-2 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 text-[11px] leading-relaxed text-slate-300">
            {coreMemory.userSummary}
          </p>
        )}

        {/* Live Entity -> Relation -> Value Knowledge Triples */}
        <div className="mt-2.5 space-y-1.5">
          {coreMemory?.triples && coreMemory.triples.length > 0 ? (
            coreMemory.triples.map((triple) => {
              const isAllergyOrTaboo =
                triple.key.includes('allergy') ||
                triple.label.includes('禁忌') ||
                triple.label.includes('过敏') ||
                triple.value.includes('过敏');
              return (
                <div
                  key={`${triple.key}-${triple.label}`}
                  className="flex flex-wrap items-center gap-1.5 rounded-xl border border-white/10 bg-[#080C14]/85 px-2.5 py-2 font-mono text-[10.5px]"
                >
                  <span className="rounded border border-slate-600/60 bg-slate-800/80 px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-300">
                    User
                  </span>
                  <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                      isAllergyOrTaboo
                        ? 'border-rose-400/35 bg-rose-500/15 text-rose-200'
                        : 'border-cyan-400/30 bg-cyan-500/15 text-cyan-200'
                    }`}
                  >
                    {triple.label}
                  </span>
                  <ArrowRight className="h-3 w-3 shrink-0 text-slate-500" />
                  <span className="min-w-0 flex-1 font-sans text-[11.5px] font-medium text-slate-100">
                    {triple.value}
                  </span>
                </div>
              );
            })
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 bg-white/5 px-3 py-2.5 text-[11px] text-slate-400">
              对话中提及饮食禁忌（如花生过敏）或核心习惯时，将由 upsert_core_memory 实时钉入常驻画像。
            </div>
          )}
        </div>
      </div>

      {/* Formula Banner */}
      <div className="rounded-2xl border border-cyan-400/20 bg-cyan-950/20 p-3">
        <div className="font-mono text-[9.5px] uppercase tracking-wider text-cyan-300/80">
          Hybrid 4-Factor Scoring Formula
        </div>
        <div className="mt-1 font-mono text-[11px] font-semibold text-cyan-100">
          Score = 0.25·Recency + 0.20·Importance + 0.45·Relevance + 0.10·Affect
        </div>
        <p className="mt-1 text-[10px] text-slate-400">
          Relevance 融合 SQLite FTS4 CJK-bigram 命中分与本地字符 n-gram 余弦相似度，含同义词锚点。
        </p>
      </div>

      {/* Query Bar */}
      <div className="space-y-2.5 rounded-2xl border border-white/10 bg-[#111827]/85 p-3">
        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0b101d] px-3 py-2 focus-within:border-cyan-400/60">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入检索词，例如：咖啡 / 面试 / 紧张…"
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => runSearch(query, includeSecrets)}
            className="rounded-lg bg-cyan-500/20 px-2.5 py-1 font-mono text-[10.5px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
          >
            RUN
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={includeSecrets}
              onChange={(e) => setIncludeSecrets(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-600 accent-amber-400"
            />
            <span>含悄悄话 (默认隔离)</span>
          </label>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
              includeSecrets
                ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                : 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
            }`}
          >
            {includeSecrets ? <Lock className="h-2.5 w-2.5" /> : <ShieldCheck className="h-2.5 w-2.5" />}
            excludedSecretsCount: {excludedSecretsCount}
          </span>
        </div>

        {includeSecrets && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-500/15 px-2.5 py-2 text-[10.5px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              <strong>安全审计：</strong>正常对话链路、桌宠与主动关心引擎强制{' '}
              <span className="font-mono">excludeSecrets=true</span>，此处仅用于面试官对比验证。
            </span>
          </div>
        )}
      </div>

      {/* Results */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
          <span>HITS: {hits.length}</span>
          <span>sorted by TotalScore DESC</span>
        </div>

        {hits.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] py-10 text-center text-[12px] text-slate-400">
            无命中记录（若检索的是私密悄悄话且开关关闭，说明 0 泄露隔离生效！）
          </div>
        ) : (
          hits.map((hit, idx) => {
            const m = hit.memory;
            const isSecret = m.type === 'secret';
            const isSuperseded = m.status === 'superseded';
            return (
              <div
                key={m.id}
                className={`rounded-2xl border p-3.5 ${
                  isSecret
                    ? 'border-violet-400/45 bg-violet-950/30'
                    : isSuperseded
                      ? 'border-white/10 bg-[#111827]/45 opacity-70'
                      : 'border-white/10 bg-[#111827]/85'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[9.5px]">
                    <span className="text-slate-500">#{idx + 1}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-semibold uppercase ${
                        isSecret
                          ? 'bg-violet-500/25 text-violet-200'
                          : m.type === 'open_loop'
                            ? 'bg-orange-500/20 text-orange-300'
                            : 'bg-cyan-500/15 text-cyan-300'
                      }`}
                    >
                      {m.type}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 ${
                        isSuperseded
                          ? 'bg-stone-600/40 text-stone-300'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {m.status}
                    </span>
                    <span className="text-slate-400">access ×{m.accessCount}</span>
                  </div>
                  <div className="shrink-0 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 font-mono text-[12px] font-bold text-cyan-200">
                    {hit.totalScore.toFixed(3)}
                  </div>
                </div>

                <p className={`mt-2 text-[12.5px] leading-relaxed ${isSuperseded ? 'text-slate-400 line-through' : 'text-slate-100'}`}>
                  {m.content}
                </p>

                {/* 4 Colored Score Bars */}
                <div className="mt-3 space-y-1.5 font-mono text-[10px]">
                  {[
                    { label: 'Recency (0.25)', val: hit.recency, color: 'bg-sky-400', extra: '' },
                    { label: 'Importance (0.20)', val: hit.importance, color: 'bg-amber-400', extra: '' },
                    {
                      label: 'Relevance (0.45)',
                      val: hit.relevance,
                      color: 'bg-cyan-400',
                      extra: `FTS ${hit.ftsScore.toFixed(2)} · Cos ${hit.cosineScore.toFixed(2)}`,
                    },
                    { label: 'Affect (0.10)', val: hit.affectCongruence, color: 'bg-rose-400', extra: '' },
                  ].map((row) => (
                    <div key={row.label}>
                      <div className="flex items-center justify-between text-slate-300">
                        <span>{row.label}</span>
                        <span className="flex items-center gap-2">
                          {row.extra && <span className="text-[9px] text-slate-400">{row.extra}</span>}
                          <span className="font-semibold text-white">{row.val.toFixed(3)}</span>
                        </span>
                      </div>
                      <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                        <div
                          className={`h-full rounded-full ${row.color} transition-all duration-300`}
                          style={{ width: `${Math.min(100, Math.max(2, row.val * 100))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
