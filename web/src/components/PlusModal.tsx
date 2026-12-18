import React, { useState } from 'react';
import {
  Brain,
  Check,
  Crown,
  HeartHandshake,
  Mic,
  Palette,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';

export interface PlusModalProps {
  open: boolean;
  honeyDrops: number;
  isPlus: boolean;
  checkedInToday: boolean;
  onCheckIn: () => void;
  onActivatePlus: (plan: 'monthly' | 'annual') => void;
  onClose: () => void;
}

const EARNING_PILLS = [
  { label: '完成专注', reward: '+25' },
  { label: '记录手账', reward: '+10' },
  { label: '深夜倾诉', reward: '+10' },
] as const;

const PLUS_FEATURES: {
  title: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    title: '她会记得你们的一整年',
    desc: '你说过的喜好、忌口和每一次小小变化，她都会一直替你收在手账里',
    icon: <HeartHandshake className="h-4 w-4" />,
  },
  {
    title: '专属声音，想听就打给她',
    desc: '随时拨通她的语音电话，困了累了都能听她轻声陪你说话',
    icon: <Mic className="h-4 w-4" />,
  },
  {
    title: '每个季节的限定衣橱',
    desc: '免费换上全部限定睡衣、季节房间与白噪音，每天签到双倍心意琥珀',
    icon: <Palette className="h-4 w-4" />,
  },
  {
    title: '更懂你的深夜长谈',
    desc: '在你纠结或睡不着的夜晚，给你更细腻、更有耐心的温柔回应',
    icon: <Sparkles className="h-4 w-4" />,
  },
];

export const PlusModal: React.FC<PlusModalProps> = ({
  open,
  honeyDrops,
  isPlus,
  checkedInToday,
  onCheckIn,
  onActivatePlus,
  onClose,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'annual'>('annual');

  if (!open) return null;

  const checkInAmount = isPlus ? 50 : 25;

  const handleCheckInClick = () => {
    if (checkedInToday) return;
    cozyAudio.playChime('warm');
    onCheckIn();
  };

  const handleActivateClick = () => {
    cozyAudio.playChime('sparkle');
    onActivatePlus(selectedPlan);
  };

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex flex-col justify-end bg-[#170e09]/60 backdrop-blur-[4px]">
      <button
        type="button"
        aria-label="关闭会员与心意琥珀面板"
        onClick={() => {
          cozyAudio.playTap();
          onClose();
        }}
        className="flex-1"
      />

      <section className="animate-sheet-up relative flex max-h-[91%] w-full flex-col overflow-hidden rounded-t-[32px] border-t border-white/95 bg-gradient-to-b from-[#FFFDF9] via-[#FCF6EC] to-[#F5EADC] text-[#2A1810] shadow-[0_-22px_60px_rgba(22,12,6,0.42)]">
        {/* Soft Champagne Radial Ambient Glow */}
        <div
          className="pointer-events-none absolute -top-24 left-1/2 h-52 w-80 -translate-x-1/2 rounded-full blur-3xl"
          style={{
            background:
              'radial-gradient(circle, rgba(245, 189, 103, 0.28) 0%, rgba(245, 189, 103, 0) 72%)',
          }}
        />

        {/* Drag Handle + Header */}
        <div className="relative z-10 shrink-0 px-5 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#2A1810]/15" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full border border-amber-300/70 bg-gradient-to-br from-amber-100 to-amber-200/80 text-amber-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                <Crown className="h-3.5 w-3.5" />
              </span>
              <div>
                <h2 className="text-[16px] font-semibold tracking-tight text-[#2A1810]">
                  心意琥珀与长久陪伴
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onClose();
              }}
              aria-label="关闭"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#2A1810]/10 bg-white/80 text-[#5D3C2E] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] transition hover:bg-white active:scale-90"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Editorial Body */}
        <div className="hide-scrollbar relative z-10 flex-1 space-y-4 overflow-y-auto px-5 pb-[max(env(safe-area-inset-bottom),22px)] pt-0.5">
          {/* Section 1: Honey Drops Balance & Daily Ritual Card */}
          <div className="relative overflow-hidden rounded-[24px] border border-white/95 bg-gradient-to-br from-[#FFFBF4] via-[#FDF3E3] to-[#F7E6CE] p-4 shadow-[0_10px_28px_rgba(120,76,36,0.08),inset_0_1px_0_rgba(255,255,255,0.95)]">
            <div
              className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full blur-2xl"
              style={{
                background: 'radial-gradient(circle, rgba(251,191,36,0.32) 0%, transparent 70%)',
              }}
            />

            <div className="relative flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[12px] font-semibold tracking-wide text-[#7B5443]">
                  <span>心意琥珀</span>
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-[22px] leading-none drop-shadow-[0_2px_8px_rgba(245,158,11,0.35)]">
                    🍯
                  </span>
                  <span className="font-mono text-[28px] font-bold leading-none tracking-tight text-[#2A1810] tabular-nums">
                    {honeyDrops}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={checkedInToday}
                onClick={handleCheckInClick}
                className={`shrink-0 rounded-full px-4 py-2.5 text-[12.5px] font-semibold transition active:scale-95 ${
                  checkedInToday
                    ? 'border border-amber-900/15 bg-white/70 text-[#7B5443] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]'
                    : 'border border-amber-300/80 bg-gradient-to-b from-[#FFE3A8] via-[#F7C66E] to-[#E6AA48] text-[#2A1810] shadow-[0_6px_18px_rgba(217,146,42,0.28),inset_0_1px_0_rgba(255,255,255,0.85)] hover:brightness-105'
                }`}
              >
                {checkedInToday ? '今日已签到 ✓' : `今日签到 +${checkInAmount} 🍯`}
              </button>
            </div>

            {/* 3-Pill Earning Guide */}
            <div className="mt-3.5 grid grid-cols-3 gap-1.5">
              {EARNING_PILLS.map((pill) => (
                <div
                  key={pill.label}
                  className="flex items-center justify-center gap-1 rounded-xl border border-amber-900/10 bg-white/75 px-2 py-1.5 text-[11px] shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]"
                >
                  <span className="font-medium text-[#5D3C2E]">{pill.label}</span>
                  <span className="font-mono font-semibold text-amber-700">{pill.reward}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Section 2: Mochi Plus · 灵魂伴侣计划 */}
          <div className="rounded-[26px] border border-white/95 bg-white/85 p-4 shadow-[0_12px_32px_rgba(42,24,16,0.06),inset_0_1px_0_rgba(255,255,255,0.98)]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-[16px] font-semibold tracking-tight text-[#2A1810]">
                    麻薯长久陪伴计划
                  </span>
                </div>
                <p className="mt-0.5 text-[12px] text-[#7B5443]">
                  让每一句细微情绪，都被长久、郑重地温柔记住
                </p>
              </div>
              <span className="rounded-full border border-amber-300/70 bg-gradient-to-r from-amber-50 to-orange-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                会员
              </span>
            </div>

            {/* Active Banner OR 2-Plan Selector Cards */}
            {isPlus ? (
              <div className="mt-3.5 rounded-2xl border border-amber-300/80 bg-gradient-to-r from-[#FFF7E6] via-[#FDF0D5] to-[#FAE6C0] p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.92)]">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-[#2A1810]">
                  <span className="text-amber-600">✦</span>
                  <span>长久陪伴会员已开启 · 全部衣橱与陪伴权益已点亮</span>
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-[#6E4938]">
                  谢谢你和麻薯一直走下去。每日签到已升级为双倍心意琥珀，所有季节衣橱与语音陪伴都为你敞开啦。
                </p>
              </div>
            ) : (
              <div className="mt-3.5 grid grid-cols-2 gap-2.5">
                {/* Annual Plan Card */}
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    setSelectedPlan('annual');
                  }}
                  className={`relative flex flex-col items-start rounded-2xl border p-3.5 pt-4 text-left transition active:scale-[0.98] ${
                    selectedPlan === 'annual'
                      ? 'border-[#C89246] bg-gradient-to-b from-[#FFFDF8] to-[#FBF0DC] ring-2 ring-[#DFB06B]/45 shadow-[0_8px_22px_rgba(180,124,52,0.14)]'
                      : 'border-[#2A1810]/10 bg-[#FFFDFB] hover:border-[#C89246]/50'
                  }`}
                >
                  <span className="inline-flex items-center rounded-full bg-[#2A1810] px-2 py-0.5 text-[9.5px] font-semibold text-[#FDE8C4]">
                    省 41% + 赠 300 🍯
                  </span>
                  <div className="mt-2 text-[13px] font-semibold text-[#2A1810]">年度伴侣</div>
                  <div className="mt-1 flex items-baseline gap-1">
                    <span className="font-mono text-[19px] font-bold tracking-tight text-[#2A1810]">
                      ¥128
                    </span>
                    <span className="text-[11px] text-[#7B5443]">/ 年</span>
                  </div>
                  <div className="mt-0.5 text-[10.5px] font-medium text-amber-800/90">
                    折合 ¥10.6/月
                  </div>

                  {selectedPlan === 'annual' && (
                    <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#2A1810] text-amber-200">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                  )}
                </button>

                {/* Monthly Plan Card */}
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    setSelectedPlan('monthly');
                  }}
                  className={`relative flex flex-col items-start rounded-2xl border p-3.5 pt-4 text-left transition active:scale-[0.98] ${
                    selectedPlan === 'monthly'
                      ? 'border-[#C89246] bg-gradient-to-b from-[#FFFDF8] to-[#FBF0DC] ring-2 ring-[#DFB06B]/45 shadow-[0_8px_22px_rgba(180,124,52,0.14)]'
                      : 'border-[#2A1810]/10 bg-[#FFFDFB] hover:border-[#C89246]/50'
                  }`}
                >
                  <span className="inline-flex items-center rounded-full border border-amber-300/70 bg-amber-50 px-2 py-0.5 text-[9.5px] font-semibold text-amber-800">
                    赠 120 🍯
                  </span>
                  <div className="mt-2 text-[13px] font-semibold text-[#2A1810]">月度伴侣</div>
                  <div className="mt-1 flex items-baseline gap-1">
                    <span className="font-mono text-[19px] font-bold tracking-tight text-[#2A1810]">
                      ¥18
                    </span>
                    <span className="text-[11px] text-[#7B5443]">/ 月</span>
                  </div>
                  <div className="mt-0.5 text-[10.5px] text-[#7B5443]">按月自在续订</div>

                  {selectedPlan === 'monthly' && (
                    <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#2A1810] text-amber-200">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                  )}
                </button>
              </div>
            )}

            {/* 5-Row Editorial Feature List */}
            <div className="mt-4 divide-y divide-[#2A1810]/[0.06] rounded-2xl border border-[#2A1810]/[0.08] bg-[#FFFDF9] px-3.5">
              {PLUS_FEATURES.map((feat) => (
                <div key={feat.title} className="flex items-start gap-2.5 py-2.5">
                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-100/80 text-amber-800">
                    {feat.icon}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[12.5px] font-semibold text-[#2A1810]">{feat.title}</div>
                    <div className="mt-0.5 text-[10.5px] leading-snug text-[#7B5443]">
                      {feat.desc}
                    </div>
                  </div>
                  <span className="mt-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700">
                    <Check className="h-2.5 w-2.5 stroke-[2.8]" />
                  </span>
                </div>
              ))}
            </div>

            {/* CTA & Honest Privacy Caption */}
            <div className="mt-4">
              {!isPlus ? (
                <button
                  type="button"
                  onClick={handleActivateClick}
                  className="w-full rounded-2xl border border-[#4D3022] bg-gradient-to-r from-[#2A1810] via-[#3E2418] to-[#2A1810] py-3.5 text-[13.5px] font-semibold text-[#FDF3E1] shadow-[0_10px_26px_rgba(42,24,16,0.26),inset_0_1px_0_rgba(255,235,200,0.22)] transition hover:brightness-110 active:scale-[0.98]"
                >
                  开启 7 天免费体验（立得心意琥珀）
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    onClose();
                  }}
                  className="w-full rounded-2xl border border-amber-900/15 bg-[#FAF2E6] py-3 text-[13px] font-semibold text-[#3E261C] transition hover:bg-[#F5E8D6] active:scale-[0.98]"
                >
                  回到温暖小屋
                </button>
              )}

              <p className="mt-2.5 flex items-center justify-center gap-1 text-center text-[10.5px] text-[#7B5443]/85">
                <ShieldCheck className="h-3.5 w-3.5 text-amber-700/80" />
                <span>随时可以取消订阅 · 安静守护你的每一次心事</span>
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
