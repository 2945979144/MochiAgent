import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Crown,
  HeartHandshake,
  MessageCircleHeart,
  Shirt,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import type { OutfitId } from '../types';
import { getMochiSprite, mediaUrl } from '../utils';
import { MochiAccessoryLayer } from './MochiAccessoryLayer';

export interface PlusModalProps {
  open: boolean;
  honeyDrops: number;
  isPlus: boolean;
  checkedInToday: boolean;
  petName?: string;
  onCheckIn: () => void;
  onActivatePlus: (plan: 'monthly' | 'annual') => void;
  onOpenDressingRoom?: () => void;
  onClose: () => void;
}

type PreviewKey = 'memory' | 'voice' | 'wardrobe' | 'nightchat' | null;

const EARNING_PILLS = [
  { label: '完成陪伴', reward: '+10' },
  { label: '投喂点心', reward: '+5' },
  { label: '写下手账', reward: '+10' },
] as const;

export const PlusModal: React.FC<PlusModalProps> = ({
  open,
  honeyDrops,
  isPlus,
  checkedInToday,
  petName = '麻薯',
  onCheckIn,
  onActivatePlus,
  onOpenDressingRoom,
  onClose,
}) => {
  const [selectedPlan, setSelectedPlan] = useState<'monthly' | 'annual'>('annual');
  const [heroOutfit, setHeroOutfit] = useState<OutfitId>('lavender_night');
  const [heroTwirlKey, setHeroTwirlKey] = useState(0);
  const [heroBubble, setHeroBubble] = useState('这套星夜限定睡衣软乎乎的，好看吗～');
  const [activePreview, setActivePreview] = useState<PreviewKey>(null);
  const [voicePlaying, setVoicePlaying] = useState(false);

  useEffect(() => {
    if (!open) {
      setActivePreview(null);
      setVoicePlaying(false);
      if (bridge.isNative()) bridge.stopNativeTts();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    }
  }, [open]);

  if (!open) return null;

  const checkInAmount = isPlus ? 50 : 25;

  const handleCheckInClick = () => {
    if (checkedInToday) return;
    cozyAudio.playChime('warm');
    bridge.hapticTick('soft');
    onCheckIn();
  };

  const handleActivateClick = () => {
    cozyAudio.playChime('sparkle');
    bridge.hapticTick('unlock');
    onActivatePlus(selectedPlan);
  };

  const handlePreviewVoice = () => {
    cozyAudio.playChime('warm');
    bridge.hapticTick('soft');
    setActivePreview('voice');
    const sampleLine = `今天也辛苦啦，不管多晚回来，${petName}都在这儿留着暖灯等你哦～`;
    setHeroBubble('「想听我的声音时，随时打给我呀～」');
    setVoicePlaying(true);

    if (bridge.isNative() && bridge.speakNativeTts(sampleLine, 1.12, 0.96)) {
      window.setTimeout(() => setVoicePlaying(false), 4500);
      return;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(sampleLine);
        u.lang = 'zh-CN';
        u.pitch = 1.14;
        u.rate = 0.96;
        u.onend = () => setVoicePlaying(false);
        u.onerror = () => setVoicePlaying(false);
        window.speechSynthesis.speak(u);
        window.setTimeout(() => setVoicePlaying(false), 4800);
        return;
      } catch {
        // fallback timer below
      }
    }
    window.setTimeout(() => setVoicePlaying(false), 3600);
  };

  const handlePreviewWardrobe = () => {
    cozyAudio.playChime('sparkle');
    bridge.hapticTick('soft');
    setActivePreview('wardrobe');
    const nextOutfit: OutfitId = heroOutfit === 'lavender_night' ? 'berry_pink' : 'lavender_night';
    setHeroOutfit(nextOutfit);
    setHeroTwirlKey((k) => k + 1);
    setHeroBubble(
      nextOutfit === 'berry_pink'
        ? '换上草莓兔耳针织啦！兔耳朵还会轻轻晃呢～'
        : '这套星夜薰衣草睡衣软绵绵的，最适合晚上穿啦～',
    );
  };

  const handleToggleSimplePreview = (key: 'memory' | 'nightchat') => {
    cozyAudio.playTap();
    setActivePreview((prev) => (prev === key ? null : key));
  };

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex flex-col justify-end bg-[#3E261C]/30 backdrop-blur-[3px]">
      <button
        type="button"
        aria-label="关闭陪伴礼遇面板"
        onClick={() => {
          cozyAudio.playTap();
          onClose();
        }}
        className="flex-1"
      />

      <section className="animate-sheet-up relative flex max-h-[92%] w-full flex-col overflow-hidden rounded-t-[32px] border-t border-white/95 bg-[#FFF8F0] text-[#3E261C] shadow-[0_-20px_54px_rgba(44,24,12,0.24)]">
        <div className="hide-scrollbar flex-1 overflow-y-auto pb-[max(env(safe-area-inset-bottom),22px)]">
          {/* Hero Illustration Banner: Mochi Wearing Plus-Exclusive Outfit */}
          <div className="relative flex h-[246px] w-full flex-col items-center justify-end overflow-hidden bg-[#F7E5CE] pb-2 pt-12">
            {/* Close Button Inside Hero Banner (Scrolls Away Cleanly So It Never Overlaps Check-In Button) */}
            <button
              type="button"
              onClick={() => {
                cozyAudio.playTap();
                onClose();
              }}
              aria-label="关闭"
              className="absolute right-4 top-3.5 z-30 flex h-8 w-8 items-center justify-center rounded-full border border-white/85 bg-[#FFF8F0]/90 text-[#4A2F23] shadow-sm backdrop-blur-md transition hover:bg-white active:scale-90"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={mediaUrl(heroOutfit === 'lavender_night' ? 'bg_starry.jpg' : 'bg_sakura.jpg')}
              alt=""
              draggable={false}
              className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover opacity-80 blur-[3px] transition-all duration-500"
            />
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(255,248,240,0.12) 0%, rgba(255,248,240,0.35) 68%, #FFF8F0 100%)',
              }}
            />

            {/* Floating Speech Bubble in Hero */}
            <div
              key={`${heroTwirlKey}-${heroBubble}`}
              className="animate-bubble-in relative z-20 mb-1 max-w-[300px] rounded-full border border-white/95 bg-[#FFFDF9]/95 px-3.5 py-1 text-center shadow-sm"
            >
              <span className="font-round text-[12px] font-medium text-[#3E261C]">{heroBubble}</span>
            </div>

            {/* Large Hero Mochi Illustration in Plus-Exclusive Outfit (Tappable to Spin & Switch!) */}
            <button
              type="button"
              onClick={handlePreviewWardrobe}
              title="点她试穿限定服装"
              className="relative z-10 flex h-[154px] w-[144px] items-center justify-center focus:outline-none"
            >
              <div
                key={heroTwirlKey}
                className={`relative h-full w-full ${
                  heroTwirlKey > 0 ? 'animate-dress-twirl' : 'animate-breathe'
                }`}
              >
                <img
                  src={getMochiSprite('happy', heroOutfit)}
                  alt={`${petName}限定穿搭`}
                  draggable={false}
                  className="sprite-shadow h-full w-full object-contain"
                />
                <MochiAccessoryLayer headwear="honey_crown" prop="none" />
              </div>
            </button>

            {/* Grounded Elliptical Contact Shadow Under Hero Mochi */}
            <div
              aria-hidden="true"
              className="pointer-events-none relative z-[5] -mt-2.5 flex flex-col items-center"
            >
              <div className="h-3.5 w-28 rounded-full bg-[#3A1F10]/25 blur-[4px]" />
              <div className="-mt-2.5 h-2 w-16 rounded-full bg-[#241107]/28 blur-[2px]" />
            </div>

            <span className="absolute left-4 top-3.5 z-20 inline-flex items-center gap-1 rounded-full border border-white/85 bg-[#FFF8F0]/90 px-3 py-1 text-[11.5px] font-bold text-[#8A4F12] shadow-sm backdrop-blur-md">
              <Crown className="h-3.5 w-3.5 text-[#ED8D2B]" />
              <span>{petName}长久陪伴礼遇</span>
            </span>
          </div>

          <div className="space-y-4 px-4 pt-1">
            {/* Daily Check-in & Honey Drops Card */}
            <div className="rounded-[22px] border border-[#EFE0CE] bg-[#FFFDF9] p-3.5 shadow-[0_6px_18px_rgba(120,76,36,0.06)]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[12px] font-medium text-[#7B5443]">心意琥珀</div>
                  <div className="mt-0.5 flex items-baseline gap-1.5">
                    <span className="text-[20px]">🍯</span>
                    <span className="text-[25px] font-bold leading-none text-[#3E261C] tabular-nums">
                      {honeyDrops}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={checkedInToday}
                  onClick={handleCheckInClick}
                  className={`shrink-0 rounded-full px-4 py-2 text-[12.5px] font-semibold transition active:scale-95 ${
                    checkedInToday
                      ? 'border border-[#EADACA] bg-[#F8F1E7] text-[#7B5443]'
                      : 'bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] text-white shadow-[0_6px_16px_rgba(237,141,43,0.28)] hover:brightness-105'
                  }`}
                >
                  {checkedInToday ? '今日已签到 ✓' : `今日签到 +${checkInAmount} 🍯`}
                </button>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-1.5">
                {EARNING_PILLS.map((pill) => (
                  <div
                    key={pill.label}
                    className="flex items-center justify-center gap-1 rounded-xl border border-[#EFE2D2] bg-[#FFF8F0] px-2 py-1.5 text-[11.5px]"
                  >
                    <span className="text-[#5D3C2E]">{pill.label}</span>
                    <span className="font-semibold text-[#D67518]">{pill.reward}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* 4 Feeling-Driven Benefits with Interactive One-Tap Previews */}
            <div className="rounded-[24px] border border-[#EFE0CE] bg-[#FFFDF9] p-4 shadow-[0_8px_24px_rgba(62,38,28,0.05)]">
              <h3 className="font-round text-[17px] font-bold text-[#3E261C]">
                把每一个平凡日子，过成我们的故事
              </h3>
              <p className="mt-0.5 text-[12.5px] text-[#7B5443]">
                点一点右侧小按钮，提前感受她的长久陪伴
              </p>

              <div className="mt-3.5 space-y-2.5">
                {/* Benefit 1: 她会记得你们的一整年 */}
                <div className="rounded-2xl border border-[#EFE2D2] bg-[#FFF9F2] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFEED6] text-[#D67518]">
                        <HeartHandshake className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="whitespace-nowrap text-[13.5px] font-semibold text-[#3E261C]">
                          她会记得你们的一整年
                        </div>
                        <div className="text-[11.5px] text-[#7B5443]">
                          春夏秋冬的口味变化与纪念日都替你收好
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleSimplePreview('memory')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#EAD4B8] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#8A4F12] shadow-sm transition hover:border-[#F6A94B] active:scale-95"
                    >
                      <BookOpen className="h-3 w-3 text-[#ED8D2B]" />
                      <span>预览</span>
                    </button>
                  </div>
                  {activePreview === 'memory' && (
                    <div className="animate-bubble-in mt-2.5 rounded-xl border border-[#EAD8C3] bg-white px-3 py-2 font-hand text-[13.5px] leading-relaxed text-[#4A2F23]">
                      「春天你说换季容易浅眠，冬天你改喝了温热的燕麦拿铁——不知不觉，我的手账本已经写满一整年你的小事啦。」
                    </div>
                  )}
                </div>

                {/* Benefit 2: 专属声音，想听就打给她 */}
                <div className="rounded-2xl border border-[#EFE2D2] bg-[#FFF9F2] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFEED6] text-[#D67518]">
                        <Volume2 className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="whitespace-nowrap text-[13.5px] font-semibold text-[#3E261C]">
                          专属声音，想听就打给她
                        </div>
                        <div className="text-[11.5px] text-[#7B5443]">
                          下班路上或睡前，随时听她轻声哄你
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handlePreviewVoice}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold shadow-sm transition active:scale-95 ${
                        voicePlaying
                          ? 'border-[#F6A94B] bg-[#FFF0D6] text-[#8A4F12]'
                          : 'border-[#EAD4B8] bg-white text-[#8A4F12] hover:border-[#F6A94B]'
                      }`}
                    >
                      <Volume2 className={`h-3 w-3 text-[#ED8D2B] ${voicePlaying ? 'animate-pulse' : ''}`} />
                      <span>{voicePlaying ? '朗读' : '试听'}</span>
                    </button>
                  </div>
                  {activePreview === 'voice' && (
                    <div className="animate-bubble-in mt-2.5 flex items-center gap-2 rounded-xl border border-[#EAD8C3] bg-white px-3 py-2 text-[12.5px] text-[#4A2F23]">
                      <span className="inline-flex items-end gap-0.5" aria-hidden="true">
                        <span className="h-2.5 w-1 animate-pulse rounded-full bg-[#ED8D2B]" />
                        <span className="h-4 w-1 animate-pulse rounded-full bg-[#F6A94B]" />
                        <span className="h-3 w-1 animate-pulse rounded-full bg-[#ED8D2B]" />
                      </span>
                      <span className="font-round">
                        「今天也辛苦啦，不管多晚回来，我都在这儿留着暖灯等你哦～」
                      </span>
                    </div>
                  )}
                </div>

                {/* Benefit 3: 每个季节的限定衣橱 */}
                <div className="rounded-2xl border border-[#EFE2D2] bg-[#FFF9F2] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFEED6] text-[#D67518]">
                        <Shirt className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="whitespace-nowrap text-[13.5px] font-semibold text-[#3E261C]">
                          每个季节的限定衣橱
                        </div>
                        <div className="text-[11.5px] text-[#7B5443]">
                          全部睡衣、发饰与季节窗景免费解锁
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handlePreviewWardrobe}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#EAD4B8] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#8A4F12] shadow-sm transition hover:border-[#F6A94B] active:scale-95"
                    >
                      <Sparkles className="h-3 w-3 text-[#ED8D2B]" />
                      <span>试穿</span>
                    </button>
                  </div>
                  {activePreview === 'wardrobe' && (
                    <div className="animate-bubble-in mt-2.5 flex items-center justify-between rounded-xl border border-[#EAD8C3] bg-white px-3 py-2 text-[12px] text-[#5D3C2E]">
                      <span>上方已换上「{heroOutfit === 'lavender_night' ? '星夜薰衣草睡衣' : '草莓兔耳针织'}」</span>
                      {onOpenDressingRoom && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenDressingRoom();
                          }}
                          className="font-semibold text-[#D67518] hover:underline"
                        >
                          去换装间 →
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Benefit 4: 更懂你的深夜长谈 */}
                <div className="rounded-2xl border border-[#EFE2D2] bg-[#FFF9F2] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#FFEED6] text-[#D67518]">
                        <MessageCircleHeart className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="whitespace-nowrap text-[13.5px] font-semibold text-[#3E261C]">
                          更懂你的深夜长谈
                        </div>
                        <div className="text-[11.5px] text-[#7B5443]">
                          睡不着的夜晚，给你更细腻耐心的回应
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleSimplePreview('nightchat')}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#EAD4B8] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#8A4F12] shadow-sm transition hover:border-[#F6A94B] active:scale-95"
                    >
                      <MessageCircleHeart className="h-3 w-3 text-[#ED8D2B]" />
                      <span>对话</span>
                    </button>
                  </div>
                  {activePreview === 'nightchat' && (
                    <div
                      ref={(el) => {
                        el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }}
                      className="animate-bubble-in mt-2.5 space-y-1.5 rounded-xl border border-[#EAD8C3] bg-white p-2.5 text-[12.5px]"
                    >
                      <div className="ml-auto w-fit rounded-2xl rounded-br-sm bg-[#FCE5CE] px-3 py-1 text-[#3E261C]">
                        明明很困却还是睡不着…
                      </div>
                      <div className="w-fit rounded-2xl rounded-bl-sm border border-[#EFE1D1] bg-[#FFFDF9] px-3 py-1 font-round text-[#3E261C]">
                        那就不逼自己马上睡着啦～
                      </div>
                      <div className="w-fit rounded-2xl rounded-bl-sm border border-[#EFE1D1] bg-[#FFFDF9] px-3 py-1 font-round text-[#3E261C]">
                        我把台灯调暗一点，陪你听会儿雨声好不好？
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Plan Selection Cards */}
              {isPlus ? (
                <div className="mt-4 rounded-2xl border border-[#F2D3A8] bg-[#FFF4E4] p-3.5">
                  <div className="font-round text-[14px] font-bold text-[#3E261C]">
                    长久陪伴礼遇已开启 · 全部限定衣橱与声音已解锁
                  </div>
                  <p className="mt-1 text-[12px] text-[#6B4B3A]">
                    谢谢你愿意和{petName}一直走下去，每天签到都能领双倍心意琥珀哦～
                  </p>
                </div>
              ) : (
                <div className="mt-4 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      setSelectedPlan('annual');
                    }}
                    className={`relative flex flex-col items-start rounded-2xl border p-3.5 text-left transition active:scale-[0.98] ${
                      selectedPlan === 'annual'
                        ? 'border-[#F6A94B] bg-[#FFF4E4] ring-2 ring-[#F6A94B]/40'
                        : 'border-[#EADACA] bg-white hover:border-[#D8B188]'
                    }`}
                  >
                    <span className="rounded-full bg-[#ED8D2B] px-2 py-0.5 text-[11px] font-semibold text-white">
                      送 300 🍯 · 超值
                    </span>
                    <div className="mt-2 text-[13.5px] font-semibold text-[#3E261C]">陪你一整年</div>
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="text-[20px] font-bold text-[#3E261C] tabular-nums">¥128</span>
                      <span className="text-[11.5px] text-[#7B5443]">/ 年</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#8C583A]">平均每月 ¥10.6</div>
                    {selectedPlan === 'annual' && (
                      <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ED8D2B] text-white">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      setSelectedPlan('monthly');
                    }}
                    className={`relative flex flex-col items-start rounded-2xl border p-3.5 text-left transition active:scale-[0.98] ${
                      selectedPlan === 'monthly'
                        ? 'border-[#F6A94B] bg-[#FFF4E4] ring-2 ring-[#F6A94B]/40'
                        : 'border-[#EADACA] bg-white hover:border-[#D8B188]'
                    }`}
                  >
                    <span className="rounded-full border border-[#F0D3AE] bg-[#FFF6EA] px-2 py-0.5 text-[11px] font-semibold text-[#8A4F12]">
                      送 120 🍯
                    </span>
                    <div className="mt-2 text-[13.5px] font-semibold text-[#3E261C]">按月温暖相伴</div>
                    <div className="mt-0.5 flex items-baseline gap-1">
                      <span className="text-[20px] font-bold text-[#3E261C] tabular-nums">¥18</span>
                      <span className="text-[11.5px] text-[#7B5443]">/ 月</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#7B5443]">随时自在取消</div>
                    {selectedPlan === 'monthly' && (
                      <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#ED8D2B] text-white">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    )}
                  </button>
                </div>
              )}

              {/* Warm Honey CTA */}
              <div className="mt-4">
                {!isPlus ? (
                  <button
                    type="button"
                    onClick={handleActivateClick}
                    className="w-full rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] py-3.5 text-[14.5px] font-bold text-white shadow-[0_8px_22px_rgba(237,141,43,0.32)] transition hover:brightness-105 active:scale-[0.98]"
                  >
                    开启 7 天免费体验 · 立刻穿新衣
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      onClose();
                    }}
                    className="w-full rounded-2xl border border-[#EADACA] bg-[#FFF4E4] py-3 text-[13.5px] font-semibold text-[#3E261C]"
                  >
                    回到我们的小屋
                  </button>
                )}
                <p className="mt-2 text-center text-[11px] text-[#8C654D]">
                  试用期内随时可取消 · 心事与手账始终留在你的手机里
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
