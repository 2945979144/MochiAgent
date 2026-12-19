import React, { useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Gamepad2,
  Gift,
  Lock,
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
import { bridge } from '../bridge';
import { isItemUnlocked, ITEM_PRICES, type EconomyState } from '../economy';
import type { AppSnapshotDto, TimerActivity } from '../types';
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
  onGift: (giftId: string) => void;
  onOpenFeedingTray: () => void;
  onOpenDressingRoom: () => void;
  onUnlockItem?: (kind: 'outfit' | 'theme' | 'gift' | 'accessory', id: string) => boolean;
  onOpenPolaroid?: () => void;
  onOpenPlus?: () => void;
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
    desc: '安静守在桌边陪你忙',
    icon: <Target className="h-5 w-5" />,
    accent: 'from-amber-400/20 to-orange-400/10 text-amber-800 border-amber-300/80',
  },
  {
    id: 'watch_drama',
    label: '一起看剧',
    desc: '窝在暖灯下同步追剧',
    icon: <Tv className="h-5 w-5" />,
    accent: 'from-rose-400/20 to-pink-400/10 text-rose-700 border-rose-300/80',
  },
  {
    id: 'gaming',
    label: '陪你打游戏',
    desc: '在旁边为你加油打气',
    icon: <Gamepad2 className="h-5 w-5" />,
    accent: 'from-emerald-400/20 to-teal-400/10 text-emerald-700 border-emerald-300/80',
  },
  {
    id: 'sleep',
    label: '哄睡陪伴',
    desc: '柔光渐暗，安心入眠',
    icon: <Moon className="h-5 w-5" />,
    accent: 'from-indigo-400/20 to-violet-400/10 text-indigo-700 border-indigo-300/80',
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
  onGift,
  onOpenFeedingTray,
  onOpenDressingRoom,
  onUnlockItem,
  onOpenPolaroid,
  onOpenPlus,
}) => {
  const [tab, setTab] = useState<'companion' | 'gift'>('companion');
  const [activity, setActivity] = useState<TimerActivity>('focus');
  const [minutes, setMinutes] = useState<number>(25);
  const [customMin, setCustomMin] = useState<string>('');

  if (!open) return null;

  const { room, gifts } = snapshot;
  const effectiveMinutes = customMin.trim()
    ? Math.max(1, Math.min(180, parseInt(customMin, 10) || 25))
    : minutes;

  const handleClose = () => {
    cozyAudio.playTap();
    onClose();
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

  const handleSelectTab = (next: InteractTab) => {
    cozyAudio.playTap();
    if (next === 'feed') {
      onClose();
      onOpenFeedingTray();
      return;
    }
    if (next === 'dress') {
      onClose();
      onOpenDressingRoom();
      return;
    }
    setTab(next);
  };

  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-end">
      <button
        type="button"
        aria-label="关闭互动面板"
        onClick={handleClose}
        className="animate-fade-in flex-1 bg-[#3E261C]/25 backdrop-blur-[2px]"
      />

      <section className="animate-sheet-up flex max-h-[78%] w-full flex-col overflow-hidden rounded-t-[30px] border-t border-white/95 bg-[#FFF8F0]/97 shadow-[0_-18px_48px_rgba(44,24,12,0.20)] backdrop-blur-2xl">
        {/* Header */}
        <div className="shrink-0 px-4 pb-3 pt-2.5">
          <div className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-[#7B5443]/20" />
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h2 className="font-round text-[17px] font-bold text-[#3E261C]">小屋互动</h2>
              {economy && (
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    onClose();
                    onOpenPlus?.();
                  }}
                  title="每日签到与陪伴礼遇"
                  aria-label={`心意琥珀 ${economy.honeyDrops}，点此打开签到与会员礼遇`}
                  className="inline-flex items-center gap-1 rounded-full border border-[#F0D3AE] bg-[#FFF4E4] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#6B431B] shadow-sm transition hover:border-[#F6A94B] hover:bg-[#FFEFD6] active:scale-95"
                >
                  <span>🍯</span>
                  <span>{economy.honeyDrops}</span>
                  {economy.isPlus && (
                    <span className="ml-0.5 rounded bg-[#F6A94B]/30 px-1.5 text-[11px] font-bold text-[#3E261C]">
                      会员
                    </span>
                  )}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {onOpenPolaroid && (
                <button
                  type="button"
                  onClick={handleTriggerPolaroid}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#EAD5BC] bg-white px-3 text-[12px] font-semibold text-[#4A2F23] shadow-sm transition hover:bg-[#FFFDF9] active:scale-95"
                >
                  <Camera className="h-3.5 w-3.5 text-[#D67518]" />
                  <span>拍立得</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleClose}
                aria-label="关闭互动面板"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#EADACA] bg-white text-[#5D3C2E] transition hover:bg-[#FFFDF9] active:scale-90"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* 4-Tab Segmented Switch */}
          <div className="mt-3 grid grid-cols-4 gap-1 rounded-2xl border border-[#EADACA] bg-[#F5E9DA]/80 p-1">
            {tabs.map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTab(t.id)}
                  className={`flex items-center justify-center gap-1 rounded-xl py-2 text-[12.5px] font-semibold transition ${
                    active
                      ? 'bg-white text-[#3E261C] shadow-[0_2px_8px_rgba(62,38,28,0.08)]'
                      : 'text-[#6B4B3A] hover:text-[#3E261C]'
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
                <div className="rounded-2xl border border-[#F2D3A8] bg-[#FFF4E4] p-3.5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-[11.5px] font-medium text-[#B86314]">进行中的陪伴</p>
                      <p className="mt-0.5 text-[15px] font-semibold text-[#3E261C]">
                        {room.timer.label}{' '}
                        <span className="font-semibold text-[#D67518] tabular-nums">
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
                        className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ED8D2B] text-white shadow-sm active:scale-90"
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
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#F5DEC0]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] transition-all duration-500"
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
                      className={`flex flex-col items-start rounded-2xl border p-3.5 text-left transition active:scale-[0.98] ${
                        selected
                          ? `bg-gradient-to-br ${a.accent} ring-2 ring-[#F6A94B]/45 shadow-sm`
                          : 'border-[#EADACA] bg-white/95 text-[#5D3C2E] hover:bg-white'
                      }`}
                    >
                      <div className="mb-2">{a.icon}</div>
                      <div className="text-[14px] font-semibold text-[#3E261C]">{a.label}</div>
                      <div className="mt-0.5 text-[11.5px] text-[#7B5443]">{a.desc}</div>
                    </button>
                  );
                })}
              </div>

              <div>
                <p className="mb-2 text-[12.5px] font-semibold text-[#5D3C2E]">陪伴时长</p>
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
                        className={`rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold transition active:scale-95 ${
                          active
                            ? 'border-[#ED8D2B] bg-[#FFF2DF] text-[#3E261C] shadow-sm'
                            : 'border-[#EADACA] bg-white text-[#5D3C2E] hover:border-[#F6A94B]'
                        }`}
                      >
                        {m} 分钟
                      </button>
                    );
                  })}
                  <div className="flex items-center rounded-full border border-[#EADACA] bg-white px-3 py-1">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={180}
                      value={customMin}
                      onChange={(e) => setCustomMin(e.target.value)}
                      placeholder="自定义"
                      className="no-spinner w-14 bg-transparent text-center text-[12.5px] text-[#3E261C] placeholder:text-[#7B5443]/50 focus:outline-none"
                    />
                    <span className="text-[11.5px] text-[#7B5443]">分</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  cozyAudio.playChime('warm');
                  bridge.hapticTick('soft');
                  onStartTimer(activity, effectiveMinutes);
                  onClose();
                }}
                className="w-full rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] py-3.5 text-[14.5px] font-semibold text-white shadow-[0_8px_22px_rgba(237,141,43,0.30)] transition hover:brightness-105 active:scale-[0.98]"
              >
                开始 {ACTIVITIES.find((a) => a.id === activity)?.label} · {effectiveMinutes} 分钟
              </button>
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
                          bridge.hapticTick('unlock');
                          cozyAudio.playChime('sparkle');
                          onGift(g.id);
                          onClose();
                        } else {
                          cozyAudio.playTap();
                        }
                        return;
                      }
                      bridge.hapticTick('soft');
                      if (placed) {
                        cozyAudio.playTap();
                      } else {
                        cozyAudio.playChime('sparkle');
                      }
                      onGift(g.id);
                      if (!placed) onClose();
                    }}
                    className={`group relative flex flex-col overflow-hidden rounded-2xl border p-3 text-left transition active:scale-95 ${
                      placed
                        ? 'border-[#F6A94B] bg-[#FFF6E8]'
                        : 'border-[#EADACA] bg-white/95 hover:border-[#F6A94B]'
                    }`}
                  >
                    <div className="relative flex h-[86px] w-full items-center justify-center rounded-xl bg-gradient-to-b from-[#FFFDF9] to-[#F6E9D7]">
                      <span className="pointer-events-none absolute bottom-2 h-2.5 w-14 rounded-full bg-[#2a1810]/20 blur-[3px]" />
                      <img
                        src={mediaUrl(g.image)}
                        alt={g.name}
                        className="gift-shadow relative z-[1] h-16 w-16 object-contain transition-transform duration-300 group-hover:-translate-y-0.5"
                      />
                      {placed ? (
                        <span className="absolute right-2 top-2 z-10 inline-flex items-center gap-0.5 rounded-full bg-[#ED8D2B] px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm">
                          <Check className="h-2.5 w-2.5 stroke-[3]" />
                          <span>已摆好</span>
                        </span>
                      ) : isLocked ? (
                        <span className="absolute right-2 top-2 z-10 inline-flex items-center gap-0.5 rounded-full border border-[#F0D2A8] bg-[#FFF8EB] px-2 py-0.5 text-[11px] font-semibold text-[#8A4F12] shadow-sm">
                          <Lock className="h-2.5 w-2.5" />
                          <span>🍯 {price}</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-2.5 text-[13.5px] font-semibold text-[#3E261C]">{g.name}</div>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-[#7B5443]">
                      {g.desc}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
