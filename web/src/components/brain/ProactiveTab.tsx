import React from 'react';
import {
  Activity,
  BellOff,
  BellRing,
  Check,
  Clock,
  Moon,
  RotateCcw,
  Shield,
  Smartphone,
  Zap,
} from 'lucide-react';
import type { SimulationRequest } from '../../bridge';
import type { PermissionsDto, ProactiveStatusDto, SettingsDto } from '../../types';
import { formatSigned, formatTime } from '../../utils';

interface ProactiveTabProps {
  status: ProactiveStatusDto;
  permissions: PermissionsDto;
  settings: SettingsDto;
  proactiveCountdown: number | null;
  onSimulate: (sim: SimulationRequest) => void;
  onSimulateIgnore: () => void;
  onResetStreak: () => void;
  onToggleUsageStats: (enable: boolean) => void;
  onRequestUsageStatsPerm: () => void;
}

export const ProactiveTab: React.FC<ProactiveTabProps> = ({
  status,
  permissions,
  settings,
  proactiveCountdown,
  onSimulate,
  onSimulateIgnore,
  onResetStreak,
  onToggleUsageStats,
  onRequestUsageStatsPerm,
}) => {
  return (
    <div className="space-y-4">
      {/* Formula Card */}
      <section className="rounded-2xl border border-amber-400/25 bg-amber-950/20 p-3.5">
        <div className="font-mono text-[9.5px] uppercase tracking-wider text-amber-300/85">
          Proactive Utility & Restraint Engine
        </div>
        <div className="mt-1 font-mono text-[10.5px] font-semibold leading-relaxed text-amber-100">
          Trigger = 0.40·Urgency + 0.30·ContextFit + 0.20·EmotionalNeed − 0.35·InterruptionCost
        </div>
        <p className="mt-1 text-[10px] text-slate-400">
          支持连续忽略指数退避、免打扰时段门控与 4 级递进送达（SUPPRESSED / PEEK_SILENT / BUBBLE_SOFT / NOTIF_CARD）。
        </p>
      </section>

      {/* Live Metrics */}
      <section className="grid grid-cols-2 gap-2.5">
        <div className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[9.5px] uppercase text-slate-400">ignored_streak</span>
            {status.ignoredStreak > 0 && (
              <button
                type="button"
                onClick={onResetStreak}
                className="inline-flex items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-cyan-300 hover:bg-white/20"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                重置
              </button>
            )}
          </div>
          <div className={`mt-1 font-mono text-[20px] font-bold ${status.ignoredStreak > 0 ? 'text-rose-300' : 'text-emerald-300'}`}>
            {status.ignoredStreak}
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3">
          <div className="font-mono text-[9.5px] uppercase text-slate-400">effectiveCooldown</div>
          <div className="mt-1 font-mono text-[20px] font-bold text-amber-300">
            {status.effectiveCooldownMin}
            <span className="ml-0.5 text-[11px] font-normal text-slate-400">min</span>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3">
          <div className="font-mono text-[9.5px] uppercase text-slate-400">threshold</div>
          <div className="mt-1 font-mono text-[16px] font-bold text-cyan-300">{status.threshold.toFixed(2)}</div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3">
          <div className="font-mono text-[9.5px] uppercase text-slate-400">lastForeground</div>
          <div className="mt-1 truncate text-[12.5px] font-semibold text-slate-100">
            {status.lastForegroundLabel || '未开启/桌面'}
          </div>
        </div>
      </section>

      {/* UsageStatsManager Optional Switch */}
      <section className="flex items-center justify-between gap-2.5 rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
            <Shield className="h-3.5 w-3.5 text-cyan-400" />
            <span>UsageStatsManager 前台感知</span>
          </div>
          <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
            <span className={`h-1.5 w-1.5 rounded-full ${permissions.usageStats ? 'bg-emerald-400' : 'bg-amber-400'}`} />
            <span>{permissions.usageStats ? '已授权 · 仅本地计算' : '未授权 · 可选能力'}</span>
            {!permissions.usageStats && (
              <button
                type="button"
                onClick={onRequestUsageStatsPerm}
                className="ml-1 rounded bg-amber-500/20 px-1.5 py-[1px] font-semibold text-amber-300 hover:bg-amber-500/30"
              >
                授权
              </button>
            )}
            {permissions.usageStats && <Check className="h-3 w-3 text-emerald-400" />}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enableUsageStats}
          onClick={() => onToggleUsageStats(!settings.enableUsageStats)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
            settings.enableUsageStats ? 'bg-cyan-500' : 'bg-slate-700'
          }`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
              settings.enableUsageStats ? 'left-[22px]' : 'left-0.5'
            }`}
          />
        </button>
      </section>

      {/* One-Click Simulation Triggers */}
      <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
        <div className="mb-2.5 flex items-center justify-between">
          <h3 className="text-[12px] font-semibold text-slate-100">一键情境模拟触发</h3>
          {proactiveCountdown !== null && proactiveCountdown > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
              <Clock className="h-3 w-3 animate-pulse" />
              {proactiveCountdown}s 后触发
            </span>
          )}
        </div>

        <div className="space-y-2">
          <button
            type="button"
            onClick={() =>
              onSimulate({ ignoreCooldown: true, ignoreQuietHours: true, label: '立即评估心跳' })
            }
            className="flex w-full items-center gap-2 rounded-xl border border-cyan-400/25 bg-cyan-500/10 px-3 py-2 text-left text-[11.5px] font-medium text-cyan-100 transition hover:bg-cyan-500/20 active:scale-[0.99]"
          >
            <Zap className="h-3.5 w-3.5 shrink-0 text-cyan-300" />
            <span>立即评估心跳</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSimulate({
                simulatedApp: 'com.xingin.xhs',
                simulatedAppMinutes: 22,
                ignoreCooldown: true,
                ignoreQuietHours: true,
                label: '模拟刷小红书 22m',
              })
            }
            className="flex w-full items-center gap-2 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-left text-[11.5px] font-medium text-rose-100 transition hover:bg-rose-500/20 active:scale-[0.99]"
          >
            <Smartphone className="h-3.5 w-3.5 shrink-0 text-rose-300" />
            <span>模拟刷小红书 22m</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSimulate({
                overrideHour: 0,
                overrideMinute: 35,
                ignoreCooldown: true,
                ignoreQuietHours: true,
                label: '模拟深夜 00:35',
              })
            }
            className="flex w-full items-center gap-2 rounded-xl border border-indigo-400/25 bg-indigo-500/10 px-3 py-2 text-left text-[11.5px] font-medium text-indigo-100 transition hover:bg-indigo-500/20 active:scale-[0.99]"
          >
            <Moon className="h-3.5 w-3.5 shrink-0 text-indigo-300" />
            <span>模拟深夜 00:35</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSimulate({
                delaySeconds: 10,
                ignoreCooldown: true,
                ignoreQuietHours: true,
                label: '10秒后桌宠主动提醒',
              })
            }
            className="flex w-full items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/15 px-3 py-2.5 text-left text-[11.5px] font-semibold text-amber-100 transition hover:bg-amber-500/25 active:scale-[0.99]"
          >
            <BellRing className="h-3.5 w-3.5 shrink-0 text-amber-300" />
            <span>10秒后桌宠主动提醒 (可先切回桌面!)</span>
          </button>

          <button
            type="button"
            onClick={onSimulateIgnore}
            className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-left text-[11.5px] font-medium text-slate-200 transition hover:bg-white/[0.08] active:scale-[0.99]"
          >
            <BellOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>模拟连续忽略 +1 测试指数退避</span>
          </button>
        </div>
      </section>

      {/* Heartbeat Audit Log */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>Heartbeat Audit Log</span>
          </h3>
          <span className="font-mono text-[10px] text-slate-400">{status.recentEvals.length} records</span>
        </div>

        {status.recentEvals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/10 py-8 text-center text-[11.5px] text-slate-400">
            尚无心跳审计记录
          </div>
        ) : (
          status.recentEvals.map((ev) => (
            <div
              key={ev.id}
              className={`rounded-2xl border p-3.5 ${
                ev.triggered
                  ? 'border-emerald-400/35 bg-emerald-950/20'
                  : 'border-white/10 bg-[#111827]/70'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${
                      ev.triggered
                        ? 'bg-emerald-500/25 text-emerald-300'
                        : 'bg-slate-700/80 text-slate-300'
                    }`}
                  >
                    {ev.triggered ? `TRIGGERED · ${ev.deliveryMode}` : 'SUPPRESSED'}
                  </span>
                  {ev.simulatedContext && (
                    <span className="text-[10px] text-slate-400">{ev.simulatedContext}</span>
                  )}
                </div>
                <span className="font-mono text-[9.5px] text-slate-400">{formatTime(ev.timestamp)}</span>
              </div>

              <div className="mt-2 flex items-baseline justify-between font-mono text-[11px]">
                <span className="text-slate-300">
                  Utility Score:{' '}
                  <strong className={ev.triggered ? 'text-emerald-300' : 'text-slate-200'}>
                    {ev.score.toFixed(3)}
                  </strong>
                </span>
                <span className="text-[10px] text-slate-400">threshold {ev.threshold.toFixed(2)}</span>
              </div>

              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">{ev.reason}</p>

              {ev.generatedText && (
                <div className="mt-2 rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-100">
                  “{ev.generatedText}”
                </div>
              )}

              {ev.factors.length > 0 && (
                <div className="mt-2.5 space-y-1.5 font-mono text-[9.5px]">
                  {ev.factors.map((f) => {
                    const isNeg = f.contribution < 0;
                    const width = Math.min(100, Math.max(4, Math.abs(f.contribution) * 200));
                    return (
                      <div key={f.name}>
                        <div className="flex items-center justify-between text-slate-300">
                          <span className="truncate">
                            {f.name} <span className="text-slate-500">({formatSigned(f.weight, 2)} × {f.rawValue.toFixed(2)})</span>
                          </span>
                          <span className={`shrink-0 font-semibold ${isNeg ? 'text-rose-300' : 'text-emerald-300'}`}>
                            {formatSigned(f.contribution, 3)}
                          </span>
                        </div>
                        <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className={`h-full rounded-full ${isNeg ? 'bg-rose-400' : 'bg-emerald-400'}`}
                            style={{ width: `${width}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ))
        )}
      </section>
    </div>
  );
};
