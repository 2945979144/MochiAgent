import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RotateCcw,
  Save,
  ShieldAlert,
  Wifi,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import type { SettingsDto } from '../types';

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs?: number;
  message: string;
}

interface SettingsModalProps {
  open: boolean;
  settings: SettingsDto;
  isNativeAndroid: boolean;
  connectionResult: ConnectionTestResult | null;
  testingConnection: boolean;
  onClose: () => void;
  onSave: (next: SettingsDto) => void;
  onTestConnection: (draft: SettingsDto) => void;
  onResetDemoData: () => void;
}

const MODES: { id: SettingsDto['mode']; label: string; sub: string }[] = [
  { id: 'auto', label: '自动优选', sub: '智能协同路由' },
  { id: 'live', label: 'DeepSeek 云端直连', sub: '流式大模型推理' },
  { id: 'demo', label: '端侧本地引擎', sub: '零延迟本地运行时' },
];

const MODELS = ['deepseek-chat', 'deepseek-reasoner'];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  isNativeAndroid,
  connectionResult,
  testingConnection,
  onClose,
  onSave,
  onTestConnection,
  onResetDemoData,
}) => {
  const [draft, setDraft] = useState<SettingsDto>(settings);
  const [showKey, setShowKey] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setConfirmReset(false);
    }
  }, [open, settings]);

  if (!open) return null;

  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';

  const handleToggle = (key: 'enableConsolidation' | 'enableReasoning' | 'enableUsageStats') => {
    cozyAudio.playTap();
    setDraft((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="animate-fade-in absolute inset-0 z-40 flex flex-col bg-[#1b110c]/55 backdrop-blur-sm">
      <div className={`flex h-full w-full flex-col overflow-hidden bg-[#FCF9F4]/95 backdrop-blur-2xl ${topPad}`}>
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#EADFD4]/85 px-4 pb-3">
          <div>
            <h2 className="text-[17.5px] font-semibold tracking-[-0.015em] text-[#2B1A12]">
              智能引擎与陪伴偏好
            </h2>
            <p className="mt-0.5 text-[11px] text-[#7B5443]/80">
              模型路由 · 云端凭据 · 主动关怀边界
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#EADFD4] bg-white/85 text-[#5D3C2E] transition hover:bg-white active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="hide-scrollbar flex-1 space-y-4 overflow-y-auto px-4 py-4">
          {/* Intelligent Engine Routing */}
          <section className="rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-semibold text-[#2B1A12]">智能引擎路由</p>
              <span className="font-mono text-[10px] text-[#7B5443]/65">Neural Router</span>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-1.5">
              {MODES.map((m) => {
                const active = draft.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      setDraft((p) => ({ ...p, mode: m.id }));
                    }}
                    className={`flex flex-col justify-center rounded-xl border px-2 py-2.5 text-center transition ${
                      active
                        ? 'border-[#382218] bg-[#382218] text-[#FFFBF7] shadow-[0_4px_12px_rgba(56,34,24,0.18)]'
                        : 'border-[#EADFD4] bg-[#FCF9F4] text-[#5D3C2E] hover:border-[#D7C3AF]'
                    }`}
                  >
                    <div className="text-[11.5px] font-semibold leading-tight">{m.label}</div>
                    <div className={`mt-0.5 text-[9.5px] ${active ? 'text-[#FFFBF7]/75' : 'text-[#7B5443]/70'}`}>
                      {m.sub}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="mt-2.5 text-[10.5px] leading-relaxed text-[#7B5443]/80">
              端侧本地引擎完整运行本地混合记忆检索、工具编排、情绪环模型与认知链路追踪，无需网络即可提供即时陪伴。
            </p>
          </section>

          {/* API Key & Model Configuration */}
          <section className="space-y-3 rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
            <div className="flex items-center justify-between">
              <span className="text-[12.5px] font-semibold text-[#2B1A12]">云端模型凭据</span>
              <span className="font-mono text-[10px] text-[#7B5443]/65">OpenAI-Compatible</span>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11.5px] font-medium text-[#5D3C2E]">API Key</label>
                {settings.hasApiKey && !draft.apiKey ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300/80 bg-emerald-50 px-2.5 py-0.5 text-[9.5px] font-semibold text-emerald-700">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>● 云端 DeepSeek 密钥已安全预置</span>
                  </span>
                ) : draft.hasApiKey ? (
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9.5px] font-semibold text-emerald-700">
                    已就绪
                  </span>
                ) : null}
              </div>
              <div
                className={`mt-1.5 flex items-center rounded-xl border px-3 py-2 focus-within:border-amber-400 ${
                  settings.hasApiKey && !draft.apiKey
                    ? 'border-emerald-300/80 bg-emerald-50/40'
                    : 'border-[#E6D8C9] bg-[#FCF9F4]'
                }`}
              >
                <input
                  type={showKey ? 'text' : 'password'}
                  value={draft.apiKey}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      apiKey: e.target.value,
                      hasApiKey: e.target.value.trim().length > 0 || settings.hasApiKey,
                    }))
                  }
                  placeholder={
                    settings.hasApiKey && !draft.apiKey
                      ? '● 云端 DeepSeek 密钥已安全预置（可输入新密钥覆盖）'
                      : 'sk-••••••••••••••••'
                  }
                  className={`min-w-0 flex-1 bg-transparent text-[12px] text-[#2B1A12] focus:outline-none ${
                    settings.hasApiKey && !draft.apiKey
                      ? 'font-sans placeholder:font-medium placeholder:text-emerald-700/85'
                      : 'font-mono placeholder:text-[#7B5443]/40'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                  className="ml-2 text-[#7B5443]/70 hover:text-[#2B1A12]"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="text-[11.5px] font-medium text-[#5D3C2E]">服务端点 (Base URL)</label>
              <input
                type="text"
                value={draft.baseUrl}
                onChange={(e) => setDraft((p) => ({ ...p, baseUrl: e.target.value }))}
                placeholder="https://api.deepseek.com/v1"
                className="mt-1.5 w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 font-mono text-[12px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
              />
            </div>

            <div>
              <label className="text-[11.5px] font-medium text-[#5D3C2E]">推理模型</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {MODELS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      setDraft((p) => ({ ...p, model: m }));
                    }}
                    className={`rounded-full border px-3 py-1 font-mono text-[11px] font-medium transition ${
                      draft.model === m
                        ? 'border-[#382218] bg-[#382218] text-[#FFFBF7]'
                        : 'border-[#E6D8C9] bg-[#FCF9F4] text-[#5D3C2E] hover:border-[#D3BEAA]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={draft.model}
                onChange={(e) => setDraft((p) => ({ ...p, model: e.target.value }))}
                placeholder="或输入自定义模型标识"
                className="mt-2 w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-2 font-mono text-[12px] text-[#2B1A12] placeholder:text-[#7B5443]/40 focus:border-amber-400 focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => onTestConnection(draft)}
              disabled={testingConnection}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5D4C0] bg-[#FAF4EC] py-2 text-[12px] font-semibold text-[#4A2F23] transition hover:bg-[#F4EAE0] active:scale-[0.99] disabled:opacity-60"
            >
              {testingConnection ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
              <span>{testingConnection ? '正在验证云端连通性…' : '验证服务连通性'}</span>
            </button>

            {connectionResult && (
              <div
                className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                  connectionResult.ok
                    ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                    : 'border-rose-200 bg-rose-50/90 text-rose-800'
                }`}
              >
                {connectionResult.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                )}
                <div className="min-w-0">
                  <p className="leading-snug">{connectionResult.message}</p>
                  {typeof connectionResult.latencyMs === 'number' && (
                    <p className="mt-0.5 font-mono text-[10px] opacity-80">RTT · {connectionResult.latencyMs} ms</p>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Cognitive Engine Feature Switches */}
          <section className="divide-y divide-[#F0E6DC] rounded-2xl border border-[#EADFD4] bg-white/95 px-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
            {[
              {
                key: 'enableConsolidation' as const,
                title: '后台记忆整合 (System 2)',
                desc: '对话结束后自动提炼长期偏好并消解前后矛盾',
              },
              {
                key: 'enableReasoning' as const,
                title: '深度思考链追踪',
                desc: '在 Cognitive Engine 中记录并展示模型内部推理过程',
              },
              {
                key: 'enableUsageStats' as const,
                title: '前台应用情境感知',
                desc: '仅在端侧评估打扰时机，应用使用状态绝不离机',
              },
            ].map((item) => {
              const checked = draft[item.key];
              return (
                <div key={item.key} className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[#2B1A12]">{item.title}</div>
                    <div className="mt-0.5 text-[10.5px] text-[#7B5443]/75">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={checked}
                    onClick={() => handleToggle(item.key)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                      checked ? 'bg-[#4A2F23]' : 'bg-[#D8CCC0]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        checked ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </section>

          {/* Proactive Care Preferences */}
          <section className="space-y-3 rounded-2xl border border-[#EADFD4] bg-white/95 p-3.5 shadow-[0_4px_16px_rgba(40,22,12,0.04)]">
            <div className="flex items-center justify-between">
              <p className="text-[12.5px] font-semibold text-[#2B1A12]">主动关怀偏好</p>
              <span className="font-mono text-[10px] text-[#7B5443]/65">Restraint Policy</span>
            </div>

            <div>
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[#5D3C2E]">关怀触发效用阈值</span>
                <span className="font-mono font-semibold text-[#4A2F23]">{draft.proactiveThreshold.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.95}
                step={0.02}
                value={draft.proactiveThreshold}
                onChange={(e) => setDraft((p) => ({ ...p, proactiveThreshold: parseFloat(e.target.value) }))}
                className="mt-1 w-full accent-[#4A2F23]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[11.5px]">
                <span className="text-[#5D3C2E]">最小关怀间隔</span>
                <span className="font-mono font-semibold text-[#4A2F23]">{draft.proactiveCooldownMin} 分钟</span>
              </div>
              <input
                type="range"
                min={5}
                max={120}
                step={5}
                value={draft.proactiveCooldownMin}
                onChange={(e) => setDraft((p) => ({ ...p, proactiveCooldownMin: parseInt(e.target.value, 10) }))}
                className="mt-1 w-full accent-[#4A2F23]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-[11px] text-[#7B5443]">夜间免打扰开始 (时)</label>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={draft.quietStartHour}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      quietStartHour: Math.max(0, Math.min(23, parseInt(e.target.value, 10) || 0)),
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-1.5 font-mono text-[12px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[11px] text-[#7B5443]">夜间免打扰结束 (时)</label>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={draft.quietEndHour}
                  onChange={(e) =>
                    setDraft((p) => ({
                      ...p,
                      quietEndHour: Math.max(0, Math.min(23, parseInt(e.target.value, 10) || 0)),
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-[#E6D8C9] bg-[#FCF9F4] px-3 py-1.5 font-mono text-[12px] text-[#2B1A12] focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Factory Memory Reset (Retaining API Key) */}
          <div className="pt-1">
            {confirmReset ? (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5">
                <span className="text-[11.5px] font-medium text-rose-800">
                  确认恢复出厂初始记忆？（API Key 将保留）
                </span>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="rounded-lg border border-rose-200/70 bg-white px-2.5 py-1 text-[11px] font-medium text-[#5D3C2E]"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmReset(false);
                      onResetDemoData();
                    }}
                    className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    确认恢复
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-rose-200/80 bg-rose-50/45 py-2.5 text-[12px] font-medium text-rose-700 transition hover:bg-rose-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>恢复出厂初始记忆（保留 API Key）</span>
              </button>
            )}
          </div>
        </div>

        {/* Footer Save Button */}
        <div className="shrink-0 border-t border-[#EADFD4]/85 bg-[#FCF9F4]/95 px-4 pb-[max(env(safe-area-inset-bottom),14px)] pt-2.5">
          <button
            type="button"
            onClick={() => onSave(draft)}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#4A2F23] to-[#2F1B12] py-3.5 text-[14px] font-semibold text-[#FFFBF7] shadow-[0_10px_24px_rgba(56,34,24,0.22)] transition hover:brightness-110 active:scale-[0.99]"
          >
            <Save className="h-4 w-4 text-amber-300" />
            <span>保存设置</span>
          </button>
        </div>
      </div>
    </div>
  );
};
