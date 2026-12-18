import React, { useState } from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  Clock,
  Gamepad2,
  Gift,
  Moon,
  Pause,
  Play,
  Shirt,
  Square,
  Target,
  Tv,
  Utensils,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import { isItemUnlocked, ITEM_PRICES, type EconomyState } from '../economy';
import type { AppSnapshotDto, OutfitId, RoomTheme, TimerActivity } from '../types';
import { formatDuration, mediaUrl } from '../utils';

type InteractTab = 'companion' | 'feed' | 'gift' | 'dress';

export interface InteractSheetProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  economy?: EconomyState;
  unlockedGifts?: string[];
  onClose: () => void;
  onStartTimer: (activity: TimerActivity, minutes: number) => void;
  onTimerAction: (action: 'pause' | 'resume' | 'stop') => void;
  onFeed: (foodId: string) => void;
  onGift: (giftId: string) => void;
  onChangeOutfit: (outfit: OutfitId) => void;
  onChangeTheme: (theme: RoomTheme) => void;
  onUnlockItem?: (kind: 'outfit' | 'theme' | 'gift', id: string) => boolean;
  onOpenPolaroid?: () => void;
}

const ACTIVITIES: {
  id: TimerActivity;
  label: string;
  desc: string;
  icon: React.ReactNode;
  accent: string;
}[] = [
  {
    id: 'focus',
    label: '陪我专注',
    desc: '静音守候，一起冲刺',
    icon: <Target className="h-5 w-5" />,
    accent: 'from-amber-400/20 to-orange-400/10 text-amber-700 border-amber-300/70',
  },
  {
    id: 'watch_drama',
    label: '一起看剧',
    desc: '窝在暖灯下同步追剧',
    icon: <Tv className="h-5 w-5" />,
    accent: 'from-rose-400/20 to-pink-400/10 text-rose-700 border-rose-300/70',
  },
  {
    id: 'gaming',
    label: '陪你打游戏',
    desc: '在旁边为你疯狂打气',
    icon: <Gamepad2 className="h-5 w-5" />,
    accent: 'from-emerald-400/20 to-teal-400/10 text-emerald-700 border-emerald-300/70',
  },
  {
    id: 'sleep',
    label: '哄睡陪伴',
    desc: '柔光渐暗，安心入眠',
    icon: <Moon className="h-5 w-5" />,
    accent: 'from-indigo-400/20 to-violet-400/10 text-indigo-700 border-indigo-300/70',
  },
];

const DURATION_PRESETS = [5, 15, 25, 45];

export const InteractSheet: React.FC<InteractSheetProps> = ({
  open,
  snapshot,
  economy,
  unlockedGifts = [],
  onClose,
  onStartTimer,
  onTimerAction,
  onFeed,
  onGift,
  onChangeOutfit,
  onChangeTheme,
  onUnlockItem,
  onOpenPolaroid,
}) => {
  const [tab, setTab] = useState<InteractTab>('companion');
  const [activity, setActivity] = useState<TimerActivity>('focus');
  const [minutes, setMinutes] = useState<number>(25);
  const [customMin, setCustomMin] = useState<string>('');
  const [lastFedId, setLastFedId] = useState<string | null>(null);

  if (!open) return null;

  const { room, affect, foods, gifts, outfits, themes } = snapshot;
  const effectiveMinutes = customMin.trim()
    ? Math.max(1, Math.min(180, parseInt(customMin, 10) || 25))
    : minutes;

  const handleClose = () => {
    cozyAudio.playTap();
    onClose();
  };

  const handleFeed = (foodId: string) => {
    cozyAudio.playChime('warm');
    setLastFedId(foodId);
    onFeed(foodId);
    window.setTimeout(() => setLastFedId((prev) => (prev === foodId ? null : prev)), 700);
  };

  const handleTriggerPolaroid = () => {
    if (!onOpenPolaroid) return;
    cozyAudio.playTap();
    onClose();
    onOpenPolaroid();
  };

  const tabs: { id: InteractTab; label: string; icon: React.ReactNode }[] = [
    { id: 'companion', label: '陪伴', icon: <Clock className="h-3.5 w-3.5" /> },
    { id: 'feed', label: '投喂', icon: <Utensils className="h-3.5 w-3.5" /> },
    { id: 'gift', label: '送礼', icon: <Gift className="h-3.5 w-3.5" /> },
    { id: 'dress', label: '装扮', icon: <Shirt className="h-3.5 w-3.5" /> },
  ];

  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭互动面板"
        onClick={handleClose}
        className="animate-fade-in flex-1 bg-[#1b0f0a]/45 backdrop-blur-[2px]"
      />

      <section className="animate-sheet-up flex max-h-[80%] w-full flex-col overflow-hidden rounded-t-[30px] border-t border-white/95 bg-gradient-to-b from-[#FFFDF9]/95 via-[#FFF9F1]/95 to-[#F8EFE2]/95 shadow-[0_-20px_54px_rgba(24,13,8,0.36),inset_0_1px_0_rgba(255,255,255,0.96)] backdrop-blur-2xl">
        {/* Header */}
        <div className="shrink-0 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-cocoa-700/15" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="text-[16px] font-semibold tracking-tight text-cocoa-800">小屋互动</h2>
              {economy && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300/75 bg-amber-50/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 shadow-sm">
                  <span>🍯</span>
                  <span className="font-mono">{economy.honeyDrops}</span>
                  {economy.isPlus && (
                    <span className="ml-0.5 rounded bg-amber-400/35 px-1 text-[9.5px] font-bold text-cocoa-900">
                      Plus
                    </span>
                  )}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {onOpenPolaroid && (
                <button
                  type="button"
                  onClick={handleTriggerPolaroid}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-amber-300/70 bg-gradient-to-b from-[#FFFBF2] to-[#F9EAD2] px-3 text-[11.5px] font-semibold text-cocoa-800 shadow-[0_3px_10px_rgba(180,120,40,0.12),inset_0_1px_0_rgba(255,255,255,0.95)] transition hover:brightness-105 active:scale-95"
                >
                  <Camera className="h-3.5 w-3.5 text-amber-700" />
                  <span>拍立得</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleClose}
                aria-label="关闭互动面板"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-amber-900/10 bg-white/80 text-cocoa-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] transition hover:bg-white active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 4-Tab Segmented Switch */}
          <div className="mt-3 grid grid-cols-4 gap-1 rounded-2xl border border-amber-900/[0.08] bg-[#F2E6D6]/75 p-1 shadow-[inset_0_1px_2px_rgba(62,38,28,0.05)]">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    setTab(t.id);
                  }}
                  className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[12px] font-semibold transition ${
                    active
                      ? 'border border-white/95 bg-white text-cocoa-800 shadow-[0_2px_8px_rgba(62,38,28,0.09),inset_0_1px_0_rgba(255,255,255,1)]'
                      : 'text-cocoa-600/80 hover:text-cocoa-800'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="hide-scrollbar flex-1 overflow-y-auto px-4 pb-[max(env(safe-area-inset-bottom),20px)] pt-1">
          {tab === 'companion' && (
            <div className="space-y-4">
              {room.timer.active && (
                <div className="rounded-2xl border border-amber-300/75 bg-gradient-to-r from-amber-50/95 to-orange-50/90 p-3.5 shadow-[0_6px_18px_rgba(245,158,11,0.10),inset_0_1px_0_rgba(255,255,255,0.9)]">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11px] font-medium text-amber-700">进行中的陪伴</p>
                      <p className="mt-0.5 text-[15px] font-semibold text-cocoa-800">
                        {room.timer.label}{' '}
                        <span className="font-mono text-amber-700 tabular-nums">
                          {formatDuration(room.timer.remainingSeconds)}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          cozyAudio.playTap();
                          onTimerAction(room.timer.paused ? 'resume' : 'pause');
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500 text-white shadow-sm active:scale-90"
                      >
                        {room.timer.paused ? (
                          <Play className="h-4 w-4 fill-current" />
                        ) : (
                          <Pause className="h-4 w-4 fill-current" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          cozyAudio.playTap();
                          onTimerAction('stop');
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-100 text-rose-600 active:scale-90"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-amber-200/70">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-500 transition-all duration-500"
                      style={{
                        width: `${Math.max(
                          2,
                          Math.min(
                            100,
                            (1 -
                              room.timer.remainingSeconds /
                                Math.max(1, room.timer.totalSeconds)) *
                              100,
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                {ACTIVITIES.map((a) => {
                  const selected = activity === a.id;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        cozyAudio.playTap();
                        setActivity(a.id);
                      }}
                      className={`flex flex-col items-start rounded-2xl border p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] transition active:scale-[0.98] ${
                        selected
                          ? `bg-gradient-to-br ${a.accent} ring-2 ring-amber-400/50 shadow-sm`
                          : 'border-amber-900/10 bg-white/90 text-cocoa-700 hover:bg-white'
                      }`}
                    >
                      <div className="mb-2">{a.icon}</div>
                      <div className="text-[13.5px] font-semibold text-cocoa-800">{a.label}</div>
                      <div className="mt-0.5 text-[11px] text-cocoa-600/75">{a.desc}</div>
                    </button>
                  );
                })}
              </div>

              <div>
                <p className="mb-2 text-[12px] font-semibold text-cocoa-700">陪伴时长</p>
                <div className="flex flex-wrap items-center gap-2">
                  {DURATION_PRESETS.map((m) => {
                    const active = !customMin.trim() && minutes === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          cozyAudio.playTap();
                          setMinutes(m);
                          setCustomMin('');
                        }}
                        className={`rounded-full border px-3.5 py-1.5 font-mono text-[12px] font-semibold transition active:scale-95 ${
                          active
                            ? 'border-cocoa-800 bg-cocoa-800 text-cream-50 shadow-sm'
                            : 'border-amber-900/15 bg-white text-cocoa-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)] hover:border-amber-400'
                        }`}
                      >
                        {m}m
                      </button>
                    );
                  })}
                  <div className="flex items-center rounded-full border border-amber-900/15 bg-white px-3 py-1 shadow-[inset_0_1px_2px_rgba(62,38,28,0.04)]">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={180}
                      value={customMin}
                      onChange={(e) => setCustomMin(e.target.value)}
                      placeholder="自定义"
                      className="no-spinner w-14 bg-transparent text-center font-mono text-[12px] text-cocoa-800 placeholder:text-cocoa-600/50 focus:outline-none"
                    />
                    <span className="text-[11px] text-cocoa-600/65">分</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  cozyAudio.playChime('warm');
                  onStartTimer(activity, effectiveMinutes);
                  onClose();
                }}
                className="w-full rounded-2xl border border-amber-400/50 bg-gradient-to-r from-amber-500 to-orange-500 py-3.5 text-[14px] font-semibold text-white shadow-[0_8px_22px_rgba(245,158,11,0.34),inset_0_1px_0_rgba(255,255,255,0.35)] transition hover:brightness-105 active:scale-[0.98]"
              >
                开始 {ACTIVITIES.find((a) => a.id === activity)?.label} · {effectiveMinutes} 分钟
              </button>
            </div>
          )}

          {tab === 'feed' && (
            <div className="space-y-3.5">
              {/* Compact Hunger / Energy strip */}
              <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-white/95 bg-white/85 p-3 shadow-[0_4px_14px_rgba(62,38,28,0.04),inset_0_1px_0_rgba(255,255,255,0.95)]">
                <div>
                  <div className="flex justify-between text-[11px] font-medium text-cocoa-600">
                    <span>饱腹度</span>
                    <span className="font-mono font-semibold text-amber-700">
                      {Math.round(affect.hunger)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-amber-100">
                    <div
                      className="h-full rounded-full bg-amber-400 transition-all"
                      style={{ width: `${Math.min(100, affect.hunger)}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between text-[11px] font-medium text-cocoa-600">
                    <span>活力值</span>
                    <span className="font-mono font-semibold text-emerald-700">
                      {Math.round(affect.energy)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-emerald-100">
                    <div
                      className="h-full rounded-full bg-emerald-400 transition-all"
                      style={{ width: `${Math.min(100, affect.energy)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {foods.map((food) => {
                  const isDisliked = food.tag.includes('讨厌');
                  const isFav = food.tag.includes('最爱') || food.tag.includes('超喜欢');
                  const popping = lastFedId === food.id;
                  return (
                    <button
                      key={food.id}
                      type="button"
                      onClick={() => handleFeed(food.id)}
                      className={`group relative flex flex-col items-start rounded-2xl border border-amber-900/10 bg-white/90 p-3.5 text-left shadow-[0_4px_14px_rgba(62,38,28,0.04),inset_0_1px_0_rgba(255,255,255,0.96)] transition hover:border-amber-300 active:scale-95 ${
                        popping ? 'ring-2 ring-amber-400' : ''
                      }`}
                    >
                      <div className="flex w-full items-start justify-between">
                        <span
                          className={`text-[30px] leading-none transition-transform group-hover:scale-110 ${
                            popping ? 'scale-125' : ''
                          }`}
                        >
                          {food.emoji}
                        </span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isDisliked
                              ? 'bg-rose-100 text-rose-700'
                              : isFav
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {food.tag}
                        </span>
                      </div>
                      <div className="mt-2.5 text-[13.5px] font-semibold text-cocoa-800">
                        {food.name}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-cocoa-600/75">
                        <span>饱腹 +{food.hungerGain}</span>
                        <span>·</span>
                        <span>{food.affinityHint}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'gift' && (
            <div className="grid grid-cols-2 gap-2.5">
              {gifts.map((g) => {
                const placed = room.placedGifts.includes(g.id);
                const price = ITEM_PRICES[g.id] ?? 0;
                const isLocked =
                  Boolean(economy) &&
                  !economy!.isPlus &&
                  !placed &&
                  !isItemUnlocked(economy!, g.id, unlockedGifts);

                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      if (isLocked) {
                        const unlocked = onUnlockItem?.('gift', g.id);
                        if (unlocked) {
                          cozyAudio.playChime('sparkle');
                          onGift(g.id);
                          onClose();
                        } else {
                          cozyAudio.playTap();
                        }
                        return;
                      }
                      if (placed) {
                        cozyAudio.playTap();
                      } else {
                        cozyAudio.playChime('sparkle');
                      }
                      onGift(g.id);
                      if (!placed) onClose();
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-2xl border p-3 text-left shadow-[0_4px_14px_rgba(62,38,28,0.05),inset_0_1px_0_rgba(255,255,255,0.96)] transition active:scale-95 ${
                      placed
                        ? 'border-amber-300/85 bg-gradient-to-b from-amber-50/90 to-[#FDF2DF]/90'
                        : isLocked
                          ? 'border-amber-300/60 bg-white/90 hover:border-amber-400'
                          : 'border-amber-900/10 bg-white/90 hover:border-amber-300'
                    }`}
                  >
                    {placed ? (
                      <span className="absolute right-2 top-2 z-10 inline-flex items-center gap-0.5 rounded-full bg-amber-500 px-2 py-0.5 text-[9.5px] font-semibold text-white shadow-sm">
                        <Check className="h-2.5 w-2.5 stroke-[3]" />
                        已摆进小屋
                      </span>
                    ) : isLocked ? (
                      <span className="absolute right-2 top-2 z-10 inline-flex items-center gap-0.5 rounded-full border border-amber-300/90 bg-gradient-to-r from-[#FFF7E6] to-[#F7DFB0] px-2 py-0.5 text-[9.5px] font-bold text-amber-950 shadow-sm">
                        🔒 {price} 🍯 解锁
                      </span>
                    ) : null}
                    <div className="relative flex h-[86px] w-full items-center justify-center rounded-xl border border-white/80 bg-gradient-to-b from-[#FFFBF5] to-[#F6E9D7] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                      {/* Soft Elliptical Ground Contact Shadow */}
                      <span className="pointer-events-none absolute bottom-2 h-2.5 w-14 rounded-full bg-[#2a1810]/20 blur-[3px] transition-transform duration-300 group-hover:scale-110" />
                      <img
                        src={mediaUrl(g.image)}
                        alt={g.name}
                        className="gift-shadow relative z-[1] h-16 w-16 object-contain transition-transform duration-300 group-hover:-translate-y-0.5"
                      />
                    </div>
                    <div className="mt-2.5 text-[13px] font-semibold text-cocoa-800">{g.name}</div>
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-cocoa-600/75">
                      {g.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {tab === 'dress' && (
            <div className="space-y-4">
              {onOpenPolaroid && (
                <button
                  type="button"
                  onClick={handleTriggerPolaroid}
                  className="group relative flex w-full items-center justify-between overflow-hidden rounded-2xl border border-amber-300/80 bg-gradient-to-r from-[#FFF9EE] via-[#FDF0D8] to-[#F9E3BE] p-3.5 text-left shadow-[0_8px_22px_rgba(180,120,40,0.12),inset_0_1px_0_rgba(255,255,255,0.96)] transition hover:brightness-[1.02] active:scale-[0.985]"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/90 bg-white/85 text-[18px] shadow-sm transition-transform duration-300 group-hover:-rotate-6 group-hover:scale-105">
                      📸
                    </span>
                    <div>
                      <div className="text-[13.5px] font-semibold text-cocoa-900">
                        📸 拍一张今日拍立得纪念卡
                      </div>
                      <div className="mt-0.5 text-[11px] text-cocoa-700/80">
                        定格当前穿搭与小屋画室 · 支持真机实景合拍
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-amber-800/70 transition-transform group-hover:translate-x-0.5" />
                </button>
              )}

              <div>
                <p className="mb-2 text-[12px] font-semibold text-cocoa-700">角色服装</p>
                <div className="grid grid-cols-3 gap-2">
                  {outfits.map((o) => {
                    const active = room.outfit === o.id;
                    const price = ITEM_PRICES[o.id] ?? 0;
                    const isLocked =
                      Boolean(economy) &&
                      !economy!.isPlus &&
                      !active &&
                      !isItemUnlocked(economy!, o.id, unlockedGifts);

                    return (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          if (isLocked) {
                            const unlocked = onUnlockItem?.('outfit', o.id);
                            if (unlocked) {
                              cozyAudio.playChime('sparkle');
                              onChangeOutfit(o.id as OutfitId);
                            } else {
                              cozyAudio.playTap();
                            }
                            return;
                          }
                          cozyAudio.playChime('warm');
                          onChangeOutfit(o.id as OutfitId);
                        }}
                        className={`group relative flex flex-col items-center rounded-2xl border p-2.5 text-center shadow-[0_4px_12px_rgba(62,38,28,0.04),inset_0_1px_0_rgba(255,255,255,0.96)] transition active:scale-95 ${
                          active
                            ? 'border-amber-400 bg-gradient-to-b from-amber-50/95 to-[#FBF0DC]/95 ring-2 ring-amber-300/60'
                            : isLocked
                              ? 'border-amber-300/60 bg-white/90 hover:border-amber-400'
                              : 'border-amber-900/10 bg-white/90 hover:border-amber-300'
                        }`}
                      >
                        {active ? (
                          <span className="absolute right-1.5 top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-white shadow-sm">
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>
                        ) : isLocked ? (
                          <span className="absolute inset-x-1 top-1.5 z-10 flex justify-center">
                            <span className="whitespace-nowrap rounded-full border border-amber-300/90 bg-gradient-to-r from-[#FFF7E6] to-[#F7DFB0] px-1.5 py-0.5 text-[9px] font-bold text-amber-950 shadow-sm">
                              🔒 {price} 🍯 解锁
                            </span>
                          </span>
                        ) : null}
                        <div className="relative flex h-[84px] w-full items-center justify-center overflow-hidden rounded-xl border border-white/80 bg-gradient-to-b from-[#FFFBF5] to-[#F6E9D7] shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]">
                          {/* Ground Contact Shadow under Outfit Sprite */}
                          <span className="pointer-events-none absolute bottom-1.5 h-2 w-12 rounded-full bg-[#2a1810]/20 blur-[2.5px] transition-transform duration-300 group-hover:scale-110" />
                          <img
                            src={mediaUrl(o.image)}
                            alt={o.name}
                            className="relative z-[1] h-[72px] w-[72px] object-contain transition-transform duration-300 group-hover:-translate-y-0.5"
                          />
                        </div>
                        <span className="mt-2 line-clamp-1 text-[11px] font-semibold text-cocoa-800">
                          {o.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-2 text-[12px] font-semibold text-cocoa-700">小屋氛围</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {themes.map((t) => {
                    const active = room.theme === t.id;
                    const price = ITEM_PRICES[t.id] ?? 0;
                    const isLocked =
                      Boolean(economy) &&
                      !economy!.isPlus &&
                      !active &&
                      !isItemUnlocked(economy!, t.id, unlockedGifts);

                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          if (isLocked) {
                            const unlocked = onUnlockItem?.('theme', t.id);
                            if (unlocked) {
                              cozyAudio.playChime('sparkle');
                              onChangeTheme(t.id as RoomTheme);
                            } else {
                              cozyAudio.playTap();
                            }
                            return;
                          }
                          cozyAudio.playChime('warm');
                          onChangeTheme(t.id as RoomTheme);
                        }}
                        className={`group relative h-24 overflow-hidden rounded-2xl border text-left shadow-sm transition active:scale-95 ${
                          active
                            ? 'border-amber-400 ring-2 ring-amber-400/60'
                            : isLocked
                              ? 'border-amber-300/70'
                              : 'border-amber-900/10'
                        }`}
                      >
                        <img
                          src={mediaUrl(t.image)}
                          alt={t.name}
                          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent" />
                        <div className="pointer-events-none absolute inset-0 rounded-2xl shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" />
                        {active ? (
                          <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-full bg-amber-400 px-2 py-0.5 text-[9.5px] font-bold text-cocoa-900 shadow-sm">
                            <Check className="h-2.5 w-2.5 stroke-[3]" /> 使用中
                          </span>
                        ) : isLocked ? (
                          <span className="absolute right-2 top-2 inline-flex items-center gap-0.5 rounded-full border border-amber-300/90 bg-gradient-to-r from-[#FFF7E6] to-[#F7DFB0] px-2 py-0.5 text-[9.5px] font-bold text-amber-950 shadow-sm">
                            🔒 {price} 🍯 解锁
                          </span>
                        ) : null}
                        <div className="absolute inset-x-2.5 bottom-2">
                          <div className="text-[12.5px] font-semibold text-white">{t.name}</div>
                          <div className="truncate text-[10px] text-white/80">{t.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
