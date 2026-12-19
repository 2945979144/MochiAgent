import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Cpu,
  Crown,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  Music,
  PictureInPicture2,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wifi,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import { VoiceModelLabCard } from './VoiceModelLabCard';
import type {
  OverlayStateDto,
  PermissionsDto,
  PersonaDto,
  PersonaPresetDto,
  SettingsDto,
} from '../types';

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs?: number;
  message: string;
}

interface SettingsModalProps {
  open: boolean;
  settings: SettingsDto;
  persona: PersonaDto;
  personaPresets: PersonaPresetDto[];
  overlayState: OverlayStateDto;
  permissions: PermissionsDto;
  ambientPlaying: boolean;
  isNativeAndroid: boolean;
  devMode: boolean;
  honeyDrops?: number;
  isPlus?: boolean;
  connectionResult: ConnectionTestResult | null;
  testingConnection: boolean;
  onClose: () => void;
  onSave: (nextSettings: SettingsDto, nextPersona?: PersonaDto) => void;
  onToggleAmbient: () => void;
  onToggleOverlay: (enable: boolean) => void;
  onRequestOverlayPerm: () => void;
  onOpenPlus?: () => void;
  onToggleDevMode: (next?: boolean) => void;
  onOpenBrain: () => void;
  onLoadDemoArchive: () => void;
  onTestConnection: (draft: SettingsDto) => void;
  onResetDemoData: () => void;
}

const MODES: { id: SettingsDto['mode']; label: string; sub: string }[] = [
  { id: 'auto', label: '自动优选', sub: '智能协同路由' },
  { id: 'live', label: '云端直连', sub: '流式大模型推理' },
  { id: 'demo', label: '本地引擎', sub: '零延迟本地运行' },
];

const MODELS = ['deepseek-chat', 'deepseek-reasoner'];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  persona,
  personaPresets,
  overlayState,
  permissions,
  ambientPlaying,
  isNativeAndroid,
  devMode,
  honeyDrops = 120,
  isPlus = false,
  connectionResult,
  testingConnection,
  onClose,
  onSave,
  onToggleAmbient,
  onToggleOverlay,
  onRequestOverlayPerm,
  onOpenPlus,
  onToggleDevMode,
  onOpenBrain,
  onLoadDemoArchive,
  onTestConnection,
  onResetDemoData,
}) => {
  const [draft, setDraft] = useState<SettingsDto>(settings);
  const [personaDraft, setPersonaDraft] = useState<PersonaDto>(persona);
  const [showKey, setShowKey] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const versionTapCountRef = useRef(0);
  const versionTapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setPersonaDraft(persona);
      setConfirmReset(false);
      versionTapCountRef.current = 0;
    }
  }, [open, settings, persona]);

  useEffect(() => {
    return () => {
      if (versionTapTimerRef.current !== null) {
        window.clearTimeout(versionTapTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const topPad = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),28px)]' : 'pt-4';

  const handleVersionTap = () => {
    cozyAudio.playTap();
    versionTapCountRef.current += 1;
    if (versionTapTimerRef.current !== null) {
      window.clearTimeout(versionTapTimerRef.current);
    }
    if (versionTapCountRef.current >= 5) {
      versionTapCountRef.current = 0;
      cozyAudio.playChime('warm');
      onToggleDevMode();
      return;
    }
    versionTapTimerRef.current = window.setTimeout(() => {
      versionTapCountRef.current = 0;
    }, 1800);
  };

  const handleDevSwitch = (key: 'enableConsolidation' | 'enableReasoning' | 'enableUsageStats') => {
    cozyAudio.playTap();
    setDraft((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveAll = () => {
    cozyAudio.playChime('warm');
    const cleanPersona: PersonaDto = {
      ...personaDraft,
      name: personaDraft.name.trim() || '麻薯',
      userNickname: personaDraft.userNickname.trim() || '朋友',
    };
    const personaChanged =
      cleanPersona.name !== persona.name ||
      cleanPersona.userNickname !== persona.userNickname ||
      cleanPersona.presetKey !== persona.presetKey;
    onSave(draft, personaChanged ? cleanPersona : undefined);
  };

  return (
    <div className="animate-fade-in absolute inset-0 z-40 flex flex-col bg-[#3E261C]/35 backdrop-blur-sm">
      <div className={`cream-paper flex h-full w-full flex-col overflow-hidden ${topPad}`}>
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#EADACA] px-4 pb-3">
          <div>
            <h2 className="font-round text-[18px] font-bold text-[#3E261C]">陪伴偏好</h2>
            <p className="mt-0.5 text-[12px] text-[#7B5443]">名字 · 声音 · 安静时段 · 桌宠</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭设置"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-[#EADACA] bg-white/90 text-[#5D3C2E] transition hover:bg-white active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="hide-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-24 pt-4">
          {/* 1. 她的名字 & 我的称呼 */}
          <section className="space-y-3.5 rounded-[24px] border border-[#EFE0CE] bg-white/92 p-4 shadow-[0_6px_20px_rgba(62,38,28,0.04)]">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#ED8D2B]" />
              <h3 className="text-[15px] font-semibold text-[#3E261C]">称呼与性格</h3>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[12px] font-medium text-[#5D3C2E]">她的名字</label>
                <input
                  type="text"
                  maxLength={12}
                  value={personaDraft.name}
                  onChange={(e) => setPersonaDraft((p) => ({ ...p, name: e.target.value }))}
                  placeholder="麻薯"
                  className="mt-1.5 w-full rounded-xl border border-[#EAD8C5] bg-[#FFFDF9] px-3 py-2 text-[14px] text-[#3E261C] focus:border-[#ED8D2B] focus:outline-none"
                />
              </div>
              <div>
                <label className="text-[12px] font-medium text-[#5D3C2E]">我的称呼</label>
                <input
                  type="text"
                  maxLength={12}
                  value={personaDraft.userNickname}
                  onChange={(e) => setPersonaDraft((p) => ({ ...p, userNickname: e.target.value }))}
                  placeholder="怎么称呼你"
                  className="mt-1.5 w-full rounded-xl border border-[#EAD8C5] bg-[#FFFDF9] px-3 py-2 text-[14px] text-[#3E261C] focus:border-[#ED8D2B] focus:outline-none"
                />
              </div>
            </div>

            {personaPresets.length > 0 && (
              <div>
                <span className="text-[12px] font-medium text-[#5D3C2E]">相处小性格</span>
                <div className="mt-1.5 grid grid-cols-3 gap-2">
                  {personaPresets.map((preset) => {
                    const selected = personaDraft.presetKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => {
                          cozyAudio.playTap();
                          setPersonaDraft((prev) => ({
                            ...preset.persona,
                            name: prev.name || preset.persona.name,
                            userNickname: prev.userNickname || preset.persona.userNickname,
                          }));
                        }}
                        className={`rounded-2xl border px-2.5 py-2.5 text-center transition active:scale-95 ${
                          selected
                            ? 'border-[#F6A94B] bg-[#FFF6EA] text-[#3E261C] ring-1 ring-[#F6A94B]/60'
                            : 'border-[#EFE0CE] bg-[#FFFDF9] text-[#5D3C2E] hover:border-[#DEC5AC]'
                        }`}
                      >
                        <div className="text-[13px] font-semibold">{preset.label}</div>
                        <div className="mt-0.5 line-clamp-1 text-[11px] text-[#7B5443]/80">
                          {preset.key === 'tsundere'
                            ? '嘴硬心软'
                            : preset.key === 'genki'
                              ? '活力小太阳'
                              : '温柔粘人'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* 2. 声音 */}
          <section className="rounded-[24px] border border-[#EFE0CE] bg-white/92 p-4 shadow-[0_6px_20px_rgba(62,38,28,0.04)]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#FFF3E2] text-[#D67518]">
                  <Music className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-[#3E261C]">小屋环境声音</div>
                  <div className="mt-0.5 text-[12px] text-[#7B5443]">随房间变化的轻柔雨声与白噪音</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={ambientPlaying}
                onClick={onToggleAmbient}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                  ambientPlaying ? 'bg-[#ED8D2B]' : 'bg-[#DFD0C0]'
                }`}
              >
                <span
                  className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    ambientPlaying ? 'left-[24px]' : 'left-1'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* 2B. 声线与听觉模型对比试听台 */}
          <VoiceModelLabCard petName={personaDraft.name || '麻薯'} />

          {/* 3. 提醒时段 */}
          <section className="space-y-3 rounded-[24px] border border-[#EFE0CE] bg-white/92 p-4 shadow-[0_6px_20px_rgba(62,38,28,0.04)]">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#FFF3E2] text-[#D67518]">
                <Moon className="h-4 w-4" />
              </span>
              <div>
                <div className="text-[14.5px] font-semibold text-[#3E261C]">提醒时段</div>
                <div className="mt-0.5 text-[12px] text-[#7B5443]">夜晚安静休息时不发消息打扰你</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-[12px] text-[#5D3C2E]">安静开始时间</label>
                <select
                  value={draft.quietStartHour}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, quietStartHour: parseInt(e.target.value, 10) }))
                  }
                  className="mt-1 w-full rounded-xl border border-[#EAD8C5] bg-[#FFFDF9] px-3 py-2 text-[14px] text-[#3E261C] focus:border-[#ED8D2B] focus:outline-none"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-[12px] text-[#5D3C2E]">安静结束时间</label>
                <select
                  value={draft.quietEndHour}
                  onChange={(e) =>
                    setDraft((p) => ({ ...p, quietEndHour: parseInt(e.target.value, 10) }))
                  }
                  className="mt-1 w-full rounded-xl border border-[#EAD8C5] bg-[#FFFDF9] px-3 py-2 text-[14px] text-[#3E261C] focus:border-[#ED8D2B] focus:outline-none"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      次日 {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* 4. 桌宠 */}
          <section className="space-y-3 rounded-[24px] border border-[#EFE0CE] bg-white/92 p-4 shadow-[0_6px_20px_rgba(62,38,28,0.04)]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-[#FFF3E2] text-[#D67518]">
                  <PictureInPicture2 className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-[#3E261C]">桌面小桌宠</div>
                  <div className="mt-0.5 text-[12px] text-[#7B5443]">回到手机桌面时也在屏幕边陪着你</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={overlayState.running}
                onClick={() => onToggleOverlay(!overlayState.running)}
                className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${
                  overlayState.running ? 'bg-[#ED8D2B]' : 'bg-[#DFD0C0]'
                }`}
              >
                <span
                  className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                    overlayState.running ? 'left-[24px]' : 'left-1'
                  }`}
                />
              </button>
            </div>

            {isNativeAndroid && !permissions.overlay && (
              <div className="flex items-center justify-between rounded-xl border border-[#EFE0CE] bg-[#FFF8F0] px-3 py-2 text-[12px]">
                <span className="text-[#5D3C2E]">需要先开启悬浮窗显示权限</span>
                <button
                  type="button"
                  onClick={onRequestOverlayPerm}
                  className="rounded-full bg-[#ED8D2B] px-3 py-1 text-[12px] font-semibold text-white"
                >
                  去开启
                </button>
              </div>
            )}
          </section>

          {/* 5. 心意琥珀与长久陪伴会员入口 */}
          {onOpenPlus && (
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onClose();
                onOpenPlus();
              }}
              className="flex w-full items-center justify-between rounded-[24px] border border-[#F2D8B3] bg-gradient-to-r from-[#FFF9F0] to-[#FDECD2] p-4 text-left shadow-[0_6px_20px_rgba(180,120,40,0.06)] transition hover:brightness-[1.01] active:scale-[0.99]"
            >
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-white/90 text-[#D67518] shadow-sm">
                  <Crown className="h-4 w-4" />
                </span>
                <div>
                  <div className="text-[14.5px] font-semibold text-[#3E261C]">
                    {isPlus ? '长久陪伴会员已开启' : '每日签到与会员礼遇'}
                  </div>
                  <div className="mt-0.5 text-[12px] text-[#7B5443]">
                    当前心意琥珀 🍯 {honeyDrops}
                  </div>
                </div>
              </div>
              <span className="rounded-full bg-white/90 px-3 py-1 text-[12px] font-semibold text-[#D67518]">
                去看看
              </span>
            </button>
          )}

          {/* 6. 开发者模式专区 (Hidden Unless Unlocked via 5x Version Tap or 2s Greeting Long-Press) */}
          {devMode && (
            <section className="space-y-3.5 rounded-[24px] border-2 border-dashed border-[#D8B188] bg-[#FFF5E8]/90 p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-[#C47122]" />
                  <span className="text-[14.5px] font-bold text-[#3E261C]">开发者模式</span>
                </div>
                <button
                  type="button"
                  onClick={() => onToggleDevMode(false)}
                  className="rounded-full border border-[#D8B188] bg-white px-2.5 py-1 text-[11px] font-medium text-[#7B5443]"
                >
                  退出开发者模式
                </button>
              </div>

              {/* Interview Demo Quick Actions */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    onOpenBrain();
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[#3E261C] py-2.5 text-[12.5px] font-semibold text-[#FFF8F0] shadow-sm active:scale-95"
                >
                  <Cpu className="h-3.5 w-3.5 text-amber-300" />
                  <span>打开认知舱</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playChime('warm');
                    onLoadDemoArchive();
                  }}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-[#D8B188] bg-white py-2.5 text-[12.5px] font-semibold text-[#3E261C] shadow-sm active:scale-95"
                >
                  <Database className="h-3.5 w-3.5 text-[#D67518]" />
                  <span>载入演示存档</span>
                </button>
              </div>

              {/* Reset to First Meeting Ceremony */}
              {confirmReset ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5">
                  <span className="text-[12px] font-medium text-rose-800">
                    确认清空存档并回到「初次相遇」？
                  </span>
                  <div className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setConfirmReset(false)}
                      className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-[11px] text-[#5D3C2E]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmReset(false);
                        onResetDemoData();
                        onClose();
                      }}
                      className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                    >
                      确认清空
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white/80 py-2 text-[12px] font-medium text-rose-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>清空数据 · 重新体验初次相遇</span>
                </button>
              )}

              {/* Engine Routing */}
              <div className="space-y-2 rounded-2xl border border-[#EAD8C5] bg-white/90 p-3">
                <p className="text-[12.5px] font-semibold text-[#3E261C]">引擎路由</p>
                <div className="grid grid-cols-3 gap-1.5">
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
                        className={`rounded-xl border px-2 py-2 text-center transition ${
                          active
                            ? 'border-[#3E261C] bg-[#3E261C] text-[#FFF8F0]'
                            : 'border-[#EAD8C5] bg-[#FFFDF9] text-[#5D3C2E]'
                        }`}
                      >
                        <div className="text-[12px] font-semibold">{m.label}</div>
                        <div className={`mt-0.5 text-[11px] ${active ? 'text-[#FFF8F0]/80' : 'text-[#7B5443]/75'}`}>
                          {m.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cloud Credentials */}
              <div className="space-y-2.5 rounded-2xl border border-[#EAD8C5] bg-white/90 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[#3E261C]">云端模型凭据</span>
                  {settings.hasApiKey && !draft.apiKey && (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                      密钥已预置
                    </span>
                  )}
                </div>

                <div className="flex items-center rounded-xl border border-[#EAD8C5] bg-[#FFFDF9] px-3 py-2">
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
                    placeholder={settings.hasApiKey && !draft.apiKey ? '已预置密钥（输入可覆盖）' : '输入接口密钥'}
                    className="min-w-0 flex-1 bg-transparent text-[12.5px] text-[#3E261C] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((s) => !s)}
                    className="ml-2 text-[#7B5443]"
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                <input
                  type="text"
                  value={draft.baseUrl}
                  onChange={(e) => setDraft((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder="服务地址"
                  className="w-full rounded-xl border border-[#EAD8C5] bg-[#FFFDF9] px-3 py-2 font-mono text-[12px] text-[#3E261C] focus:outline-none"
                />

                <div className="flex flex-wrap gap-1.5">
                  {MODELS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDraft((p) => ({ ...p, model: m }))}
                      className={`rounded-full border px-3 py-1 font-mono text-[11.5px] ${
                        draft.model === m
                          ? 'border-[#3E261C] bg-[#3E261C] text-[#FFF8F0]'
                          : 'border-[#EAD8C5] bg-[#FFFDF9] text-[#5D3C2E]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => onTestConnection(draft)}
                  disabled={testingConnection}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5D4C0] bg-[#FAF4EC] py-2 text-[12px] font-semibold text-[#4A2F23] disabled:opacity-60"
                >
                  {testingConnection ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5" />}
                  <span>{testingConnection ? '正在测试连接…' : '测试云端连通性'}</span>
                </button>

                {connectionResult && (
                  <div
                    className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11.5px] ${
                      connectionResult.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {connectionResult.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600" />
                    )}
                    <p className="leading-snug">{connectionResult.message}</p>
                  </div>
                )}
              </div>

              {/* Cognitive Switches */}
              <div className="divide-y divide-[#F0E2D2] rounded-2xl border border-[#EAD8C5] bg-white/90 px-3">
                {[
                  { key: 'enableConsolidation' as const, title: '后台记忆自动整理' },
                  { key: 'enableReasoning' as const, title: '记录思考推理链路' },
                  { key: 'enableUsageStats' as const, title: '前台应用情境感知' },
                ].map((item) => {
                  const checked = draft[item.key];
                  return (
                    <div key={item.key} className="flex items-center justify-between py-2.5">
                      <span className="text-[12.5px] font-medium text-[#3E261C]">{item.title}</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        onClick={() => handleDevSwitch(item.key)}
                        className={`relative h-6 w-11 rounded-full transition-colors ${
                          checked ? 'bg-[#ED8D2B]' : 'bg-[#DFD0C0]'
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
              </div>
            </section>
          )}

          {/* Subtle Version Tap Target (Tap 5 times to enter Developer Mode) */}
          <div className="pb-6 pt-2 text-center">
            <button
              type="button"
              onClick={handleVersionTap}
              className="rounded-full px-3 py-1 text-[11.5px] text-[#7B5443]/60 transition active:text-[#5D3C2E]"
            >
              麻薯陪伴 · 版本 1.0{devMode ? '（开发者模式已开启）' : ''}
            </button>
          </div>
        </div>

        {/* Footer Save Button */}
        <div className="shrink-0 border-t border-[#EADACA] bg-[#FFF8F0]/95 px-4 pb-[max(env(safe-area-inset-bottom),14px)] pt-2.5">
          <button
            type="button"
            onClick={handleSaveAll}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] py-3.5 text-[15px] font-semibold text-white shadow-[0_8px_22px_rgba(237,141,43,0.30)] transition hover:brightness-105 active:scale-[0.99]"
          >
            <Check className="h-4 w-4 stroke-[2.5]" />
            <span>保存偏好</span>
          </button>
        </div>
      </div>
    </div>
  );
};
