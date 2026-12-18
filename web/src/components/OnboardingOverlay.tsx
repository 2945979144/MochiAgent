import React, { useEffect, useState } from 'react';
import { Check, Heart, Sparkles } from 'lucide-react';
import { cozyAudio } from '../audio';
import type { OnboardingMoodChoice, OnboardingPayload } from '../types';
import { mediaUrl } from '../utils';

interface OnboardingOverlayProps {
  visible: boolean;
  onComplete: (payload: OnboardingPayload) => void;
}

type CeremonyStep = 'bundle' | 'user_name' | 'pet_name' | 'recent_state' | 'stamp';

const STATE_OPTIONS: {
  id: OnboardingMoodChoice;
  title: string;
  sub: string;
  caringLine: (nick: string) => string;
}[] = [
  {
    id: 'busy',
    title: '忙到飞起',
    sub: '事情一件接一件，想找个角落喘口气',
    caringLine: (nick) => `辛苦啦${nick}，累了就来我这儿歇口气～`,
  },
  {
    id: 'low',
    title: '有点小低落',
    sub: '心里闷闷的，想有人安安静静陪着',
    caringLine: (nick) => `抱抱${nick}，不开心的时候我一直都在。`,
  },
  {
    id: 'chat',
    title: '想找人说说话',
    sub: '有很多日常小事，想随时分享给你',
    caringLine: (nick) => `太好啦${nick}，我最爱听你讲小事了！`,
  },
];

function formatDateDot(): string {
  const d = new Date();
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export const OnboardingOverlay: React.FC<OnboardingOverlayProps> = ({ visible, onComplete }) => {
  const [step, setStep] = useState<CeremonyStep>('bundle');
  const [lampLit, setLampLit] = useState(false);
  const [userNick, setUserNick] = useState('');
  const [petName, setPetName] = useState('麻薯');
  const [recentState, setRecentState] = useState<OnboardingMoodChoice>('chat');
  const [jumping, setJumping] = useState(false);
  const [showPetInput, setShowPetInput] = useState(false);
  const [stampDown, setStampDown] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setStep('bundle');
    setLampLit(false);
    setUserNick('');
    setPetName('麻薯');
    setRecentState('chat');
    setJumping(false);
    setShowPetInput(false);
    setStampDown(false);

    const t = window.setTimeout(() => {
      setLampLit(true);
    }, 420);
    return () => window.clearTimeout(t);
  }, [visible]);

  useEffect(() => {
    if (!visible || step !== 'stamp') return;
    const t1 = window.setTimeout(() => {
      cozyAudio.playPat();
      setStampDown(true);
    }, 380);
    return () => {
      window.clearTimeout(t1);
    };
  }, [visible, step]);

  if (!visible) return null;

  const handleSkip = () => {
    cozyAudio.playTap();
    onComplete({
      userNickname: userNick.trim() || '朋友',
      petName: petName.trim() || '麻薯',
      recentState,
    });
  };

  const handleTapBundle = () => {
    cozyAudio.playPat();
    setStep('user_name');
  };

  const handleConfirmUserNick = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = userNick.trim() || '朋友';
    setUserNick(clean);
    cozyAudio.playChime('warm');
    setStep('pet_name');
    setJumping(true);
    setShowPetInput(false);
    window.setTimeout(() => setJumping(false), 650);
    window.setTimeout(() => setShowPetInput(true), 780);
  };

  const handleConfirmPetName = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = petName.trim() || '麻薯';
    setPetName(clean);
    cozyAudio.playTap();
    setStep('recent_state');
  };

  const handleChooseState = (choice: OnboardingMoodChoice) => {
    setRecentState(choice);
    cozyAudio.playChime('sparkle');
    setJumping(true);
    setStep('stamp');
    window.setTimeout(() => setJumping(false), 650);
  };

  const handleEnterRoom = () => {
    cozyAudio.playChime('warm');
    onComplete({
      userNickname: userNick.trim() || '朋友',
      petName: petName.trim() || '麻薯',
      recentState,
    });
  };

  const chosenOption = STATE_OPTIONS.find((o) => o.id === recentState) ?? STATE_OPTIONS[2];
  const currentSprite =
    step === 'user_name'
      ? mediaUrl('mochi_sleepy.png')
      : step === 'recent_state'
        ? mediaUrl('mochi_idle.png')
        : mediaUrl('mochi_happy.png');

  return (
    <div className="absolute inset-0 z-50 flex flex-col justify-between overflow-hidden bg-[#19110D] select-none">
      {/* Soft Warm Room Illustration Fading Up as Warm Lamp Turns On */}
      <img
        src={mediaUrl('bg_sunset.jpg')}
        alt=""
        draggable={false}
        className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-all duration-[1400ms] ease-out ${
          lampLit ? 'scale-100 opacity-85 blur-[1px]' : 'scale-105 opacity-0 blur-md'
        }`}
      />

      {/* Warm Amber Lamplight Halo & Cozy Cream Vignette */}
      <div
        className={`pointer-events-none absolute inset-0 transition-opacity duration-[1400ms] ${
          lampLit ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(255, 224, 172, 0.34) 0%, rgba(255, 244, 228, 0.16) 46%, rgba(28, 17, 12, 0.62) 100%)',
        }}
      />

      {/* Top Row: Gentle Progress Dots + Skip Button */}
      <div className="relative z-20 flex items-center justify-between px-5 pt-[max(env(safe-area-inset-top),20px)]">
        <div className="flex items-center gap-1.5">
          {(['bundle', 'user_name', 'pet_name', 'recent_state', 'stamp'] as CeremonyStep[]).map((s, idx) => {
            const curIdx = ['bundle', 'user_name', 'pet_name', 'recent_state', 'stamp'].indexOf(step);
            const active = idx <= curIdx;
            return (
              <span
                key={s}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  idx === curIdx
                    ? 'w-5 bg-[#FFF8F0]'
                    : active
                      ? 'w-2 bg-[#FFF8F0]/70'
                      : 'w-1.5 bg-[#FFF8F0]/30'
                }`}
              />
            );
          })}
        </div>

        {step !== 'stamp' && (
          <button
            type="button"
            onClick={handleSkip}
            className="rounded-full border border-white/40 bg-[#FFF8F0]/80 px-3.5 py-1.5 text-[12px] font-medium text-[#5D3C2E] shadow-sm backdrop-blur-md transition hover:bg-[#FFF8F0] active:scale-95"
          >
            跳过
          </button>
        )}
      </div>

      {/* Center Stage: Wiggling Blanket Bundle OR Living Mochi Character */}
      <div className="relative z-20 flex flex-1 flex-col items-center justify-center px-6">
        {step === 'bundle' ? (
          <div className="flex flex-col items-center">
            <div
              className={`mb-5 rounded-2xl border border-white/75 bg-[#FFF8F0]/92 px-4 py-2.5 text-center shadow-[0_10px_28px_rgba(36,18,10,0.18)] backdrop-blur-md transition-all duration-700 ${
                lampLit ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
              }`}
            >
              <p className="font-round text-[14px] font-medium text-[#3E261C]">
                暖灯亮起来了，房间里好像有个小毛毯团在动…
              </p>
            </div>

            <button
              type="button"
              onClick={handleTapBundle}
              aria-label="轻点毛毯团"
              className={`group relative flex flex-col items-center focus:outline-none transition-opacity duration-700 ${
                lampLit ? 'opacity-100' : 'opacity-0'
              }`}
            >
              {/* Warm Glow Behind Blanket Bundle */}
              <span
                className="pointer-events-none absolute -inset-6 rounded-full opacity-80 blur-2xl"
                style={{
                  background: 'radial-gradient(circle, rgba(255,214,148,0.55) 0%, transparent 70%)',
                }}
              />

              {/* Hand-drawn Cozy Cream Blanket Bundle SVG */}
              <div className="animate-blanket-wiggle relative z-10 flex h-[180px] w-[196px] items-center justify-center">
                <svg viewBox="0 0 220 190" className="h-full w-full drop-shadow-[0_14px_22px_rgba(40,20,10,0.3)]">
                  {/* Soft Bear-ear bumps under blanket */}
                  <ellipse cx="70" cy="54" rx="22" ry="20" fill="#FFF3E2" stroke="#9C7155" strokeWidth="3.5" />
                  <ellipse cx="150" cy="54" rx="22" ry="20" fill="#FFF3E2" stroke="#9C7155" strokeWidth="3.5" />
                  {/* Main Fluffy Blanket Mound */}
                  <path
                    d="M32 146 C26 92, 58 46, 110 46 C162 46, 194 92, 188 146 C185 162, 160 168, 110 168 C60 168, 35 162, 32 146 Z"
                    fill="#FFF8EE"
                    stroke="#9C7155"
                    strokeWidth="3.8"
                    strokeLinejoin="round"
                  />
                  {/* SoftPeach Stripe Pattern & Cozy Folds */}
                  <path
                    d="M46 124 Q110 110 174 124"
                    fill="none"
                    stroke="#F7C5A8"
                    strokeWidth="8"
                    strokeLinecap="round"
                    opacity="0.65"
                  />
                  <path
                    d="M68 152 Q95 140 114 156"
                    fill="none"
                    stroke="#B88E72"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                  <path
                    d="M148 148 Q128 138 116 152"
                    fill="none"
                    stroke="#B88E72"
                    strokeWidth="2.6"
                    strokeLinecap="round"
                  />
                  {/* Cute little peach patch */}
                  <rect
                    x="134"
                    y="88"
                    width="20"
                    height="18"
                    rx="5"
                    transform="rotate(10 144 97)"
                    fill="#FFDCC8"
                    stroke="#B88E72"
                    strokeWidth="2"
                  />
                </svg>
              </div>

              {/* Elliptical Rug Contact Shadow */}
              <span className="-mt-3 h-5 w-36 rounded-full bg-[#2A150B]/35 blur-[6px]" />

              <span className="mt-4 inline-flex items-center gap-1.5 rounded-full border border-amber-200/80 bg-[#FFF8F0]/95 px-4 py-1.5 text-[13px] font-semibold text-[#5D3C2E] shadow-md transition group-hover:scale-105 group-active:scale-95">
                <Sparkles className="h-3.5 w-3.5 text-[#ED8D2B]" />
                <span>轻轻点它一下</span>
              </span>
            </button>
          </div>
        ) : (
          <div className="flex w-full max-w-[340px] flex-col items-center">
            {/* Her Speech Bubble */}
            <div
              key={`${step}-${showPetInput ? 'b' : 'a'}`}
              className="animate-bubble-in relative mb-3 max-w-[292px] rounded-[22px] border border-white/90 bg-[#FFFDF9]/95 px-4 py-3 text-center shadow-[0_12px_30px_rgba(36,18,10,0.18)] backdrop-blur-xl"
            >
              {step === 'user_name' && (
                <p className="font-round text-[15px] font-medium leading-relaxed text-[#3E261C]">
                  ……你好？你是谁呀
                </p>
              )}
              {step === 'pet_name' && (
                <div className="space-y-1">
                  <p className="font-round text-[15px] font-semibold leading-relaxed text-[#3E261C]">
                    原来是 {userNick} 呀！好开心见到你～
                  </p>
                  {showPetInput && (
                    <p className="font-round text-[14px] text-[#7B5443]">
                      那……你想叫我什么？
                    </p>
                  )}
                </div>
              )}
              {step === 'recent_state' && (
                <p className="font-round text-[15px] font-medium leading-relaxed text-[#3E261C]">
                  {userNick}，你最近的状态更像？
                </p>
              )}
              {step === 'stamp' && (
                <div className="space-y-1">
                  <p className="font-round text-[14.5px] font-medium leading-relaxed text-[#5D3C2E]">
                    {chosenOption.caringLine(userNick)}
                  </p>
                  <p className="font-round text-[15.5px] font-semibold text-[#3E261C]">
                    那从今天起，就是我们的第 1 天啦！
                  </p>
                </div>
              )}
              <span className="mx-auto -mb-4 mt-1 block h-2.5 w-2.5 rotate-45 border-b border-r border-white/90 bg-[#FFFDF9]" />
            </div>

            {/* Mochi Sprite with Warm Sunset Rim Light & Rug Shadow */}
            <div className="relative flex flex-col items-center">
              {jumping && (
                <div className="pointer-events-none absolute -top-2 inset-x-0 z-30 flex justify-around px-6">
                  <Heart className="h-4 w-4 animate-bounce fill-rose-400 text-rose-400" />
                  <Sparkles className="h-4 w-4 animate-pulse text-amber-400" />
                  <Heart className="h-4 w-4 animate-bounce fill-rose-400 text-rose-400" />
                </div>
              )}

              <div className={`relative h-[232px] w-[204px] ${jumping ? 'animate-pat-bounce' : 'animate-breathe'}`}>
                <img
                  src={currentSprite}
                  alt={petName}
                  draggable={false}
                  className="h-full w-full object-contain transition-all duration-200"
                  style={{
                    filter:
                      'sepia(0.1) saturate(1.08) drop-shadow(0 -2px 10px rgba(255,196,120,0.45)) drop-shadow(0 14px 22px rgba(46,22,10,0.32))',
                  }}
                />
              </div>
              <span className="-mt-3 h-4 w-28 rounded-full bg-[#2A150B]/35 blur-[5px]" />
            </div>
          </div>
        )}
      </div>

      {/* Bottom Interactive Cream Card */}
      <div className="relative z-20 px-4 pb-[max(env(safe-area-inset-bottom),20px)]">
        {step === 'user_name' && (
          <form
            onSubmit={handleConfirmUserNick}
            className="animate-sheet-up mx-auto max-w-[356px] rounded-[26px] border border-white/90 bg-[#FFF8F0]/95 p-4 shadow-[0_18px_44px_rgba(28,14,6,0.28)] backdrop-blur-2xl"
          >
            <label className="block text-[13px] font-semibold text-[#5D3C2E]">
              希望她怎么称呼你？
            </label>
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                autoFocus
                maxLength={12}
                value={userNick}
                onChange={(e) => setUserNick(e.target.value)}
                placeholder="输入你的昵称…"
                className="min-w-0 flex-1 rounded-2xl border border-[#EAD5C0] bg-white px-3.5 py-2.5 text-[15px] text-[#3E261C] placeholder:text-[#7B5443]/45 focus:border-[#ED8D2B] focus:outline-none"
              />
              <button
                type="submit"
                className="shrink-0 rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-5 py-2.5 text-[14px] font-semibold text-white shadow-[0_6px_16px_rgba(237,141,43,0.35)] transition hover:brightness-105 active:scale-95"
              >
                好啦
              </button>
            </div>
          </form>
        )}

        {step === 'pet_name' && (
          <form
            onSubmit={handleConfirmPetName}
            className="animate-sheet-up mx-auto max-w-[356px] rounded-[26px] border border-white/90 bg-[#FFF8F0]/95 p-4 shadow-[0_18px_44px_rgba(28,14,6,0.28)] backdrop-blur-2xl"
          >
            <label className="block text-[13px] font-semibold text-[#5D3C2E]">
              给她起个专属名字吧（默认叫麻薯）
            </label>
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                maxLength={12}
                value={petName}
                onChange={(e) => setPetName(e.target.value)}
                placeholder="麻薯"
                className="min-w-0 flex-1 rounded-2xl border border-[#EAD5C0] bg-white px-3.5 py-2.5 text-[15px] text-[#3E261C] placeholder:text-[#7B5443]/45 focus:border-[#ED8D2B] focus:outline-none"
              />
              <button
                type="submit"
                className="shrink-0 rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] px-4 py-2.5 text-[14px] font-semibold text-white shadow-[0_6px_16px_rgba(237,141,43,0.35)] transition hover:brightness-105 active:scale-95"
              >
                就这样叫你
              </button>
            </div>
          </form>
        )}

        {step === 'recent_state' && (
          <div className="animate-sheet-up mx-auto max-w-[356px] space-y-2 rounded-[26px] border border-white/90 bg-[#FFF8F0]/95 p-3.5 shadow-[0_18px_44px_rgba(28,14,6,0.28)] backdrop-blur-2xl">
            {STATE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleChooseState(opt.id)}
                className="flex w-full flex-col items-start rounded-2xl border border-[#EFE0CE] bg-white/95 px-4 py-3 text-left shadow-[0_2px_8px_rgba(62,38,28,0.04)] transition hover:border-[#F6A94B] hover:bg-[#FFFDF9] active:scale-[0.98]"
              >
                <span className="text-[14.5px] font-semibold text-[#3E261C]">{opt.title}</span>
                <span className="mt-0.5 text-[12px] text-[#7B5443]/85">{opt.sub}</span>
              </button>
            ))}
          </div>
        )}

        {step === 'stamp' && (
          <div className="animate-sheet-up mx-auto max-w-[356px] rounded-[26px] border border-white/95 bg-[#FFF8F0]/96 p-4 shadow-[0_18px_44px_rgba(28,14,6,0.28)] backdrop-blur-2xl">
            <div className="relative flex items-center justify-between overflow-hidden rounded-2xl border border-[#EAD8C3] bg-[#FFFDF9] px-4 py-3.5">
              <div>
                <div className="font-hand text-[15px] font-semibold text-[#3E261C]">
                  {userNick} 与 {petName} 的小屋手账
                </div>
                <div className="mt-1 text-[12px] text-[#7B5443]">
                  我们相遇的那天 · {formatDateDot()}
                </div>
              </div>

              {/* Day 1 Cinnabar Seal Stamp */}
              {stampDown && (
                <div className="animate-stamp-pop flex flex-col items-center justify-center rounded-xl border-2 border-[#C8523B] bg-[#C8523B]/[0.08] px-3 py-1.5 text-[#C8523B] shadow-sm">
                  <span className="text-[11px] font-bold tracking-widest">初遇纪念</span>
                  <span className="text-[15px] font-extrabold leading-tight">第 1 天</span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleEnterRoom}
              className="mt-3.5 flex w-full items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] py-3.5 text-[15px] font-semibold text-white shadow-[0_8px_22px_rgba(237,141,43,0.34)] transition hover:brightness-105 active:scale-[0.98]"
            >
              <Check className="h-4 w-4 stroke-[2.5]" />
              <span>走进我们的小屋</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
