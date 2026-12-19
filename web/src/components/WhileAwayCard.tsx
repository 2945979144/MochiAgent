import React from 'react';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';

export type AwaySceneKind = 'window_clouds' | 'cozy_nap' | 'warm_lamp';

export interface WhileAwayInfo {
  hoursAway: number;
  scene: AwaySceneKind;
  line: string;
}

export function pickWhileAwayStory(hoursAway: number, hour = new Date().getHours()): WhileAwayInfo {
  if (hour >= 20 || hour < 6) {
    return {
      hoursAway,
      scene: 'warm_lamp',
      line: '把小台灯调到了最暖的一档，一边翻我们的手账，一边等着听你的脚步声～',
    };
  }
  if (hour >= 12 && hour < 16) {
    return {
      hoursAway,
      scene: 'cozy_nap',
      line: '抱着软垫睡了个香香的午觉，迷迷糊糊梦见你带蜂蜜松饼回来看我啦～',
    };
  }
  return {
    hoursAway,
    scene: 'window_clouds',
    line: '趴在窗台边数了好几朵慢吞吞的云，还顺手把小屋收拾得干干净净等你回来～',
  };
}

const AwayIllustrationSvg: React.FC<{ scene: AwaySceneKind }> = ({ scene }) => {
  if (scene === 'warm_lamp') {
    return (
      <svg viewBox="0 0 180 104" className="h-24 w-full" fill="none" aria-hidden="true">
        <rect x="6" y="6" width="168" height="92" rx="16" fill="#2A2438" />
        <circle cx="44" cy="28" r="2" fill="#FFE49C" />
        <circle cx="72" cy="22" r="1.6" fill="#FFE49C" />
        <circle cx="142" cy="30" r="2.2" fill="#FFE49C" />
        {/* Warm Lamp Halo */}
        <circle cx="114" cy="54" r="38" fill="#F9C66D" fillOpacity="0.24" />
        {/* Desk */}
        <path d="M18 84H162" stroke="#8C6248" strokeWidth="4" strokeLinecap="round" />
        {/* Open Scrapbook */}
        <path d="M38 82L62 76L86 82" fill="#FFF8EC" stroke="#7B5443" strokeWidth="2" strokeLinejoin="round" />
        {/* Cute Table Lamp */}
        <path d="M114 58V82M104 82H124" stroke="#C8986B" strokeWidth="2.8" strokeLinecap="round" />
        <path
          d="M98 58L104 38H124L130 58H98Z"
          fill="#FFE09C"
          stroke="#7B5443"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (scene === 'cozy_nap') {
    return (
      <svg viewBox="0 0 180 104" className="h-24 w-full" fill="none" aria-hidden="true">
        <rect x="6" y="6" width="168" height="92" rx="16" fill="#FCECDD" />
        {/* Soft Sunbeam */}
        <path d="M118 6L168 6V74L84 6H118Z" fill="#FFF8EB" fillOpacity="0.65" />
        {/* Fluffy Pillow */}
        <rect x="30" y="48" width="54" height="30" rx="14" fill="#FFFDF9" stroke="#8C6248" strokeWidth="2.2" />
        {/* Cozy Blanket Mound */}
        <path
          d="M56 78C58 54 134 52 146 78H56Z"
          fill="#FFD8BE"
          stroke="#8C6248"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        {/* Cute Floating Sleep Bubbles */}
        <circle cx="118" cy="34" r="3.5" fill="#FFFDF9" stroke="#B88766" strokeWidth="1.6" />
        <circle cx="130" cy="24" r="5.5" fill="#FFFDF9" stroke="#B88766" strokeWidth="1.6" />
      </svg>
    );
  }

  // Default: window_clouds
  return (
    <svg viewBox="0 0 180 104" className="h-24 w-full" fill="none" aria-hidden="true">
      <rect x="6" y="6" width="168" height="92" rx="16" fill="#FDE9D2" />
      {/* Sunny Window Pane */}
      <rect x="28" y="16" width="88" height="64" rx="8" fill="#FFF7EA" stroke="#9E7155" strokeWidth="2.4" />
      <path d="M72 16V80M28 48H116" stroke="#9E7155" strokeWidth="2" />
      {/* Fluffy Clouds Outside */}
      <path
        d="M40 40H58C60.5 40 62 38 62 36C62 34 60 32.5 58 32.5C57 29.5 54 28 51 28C47.5 28 45 30.5 44.5 33.5C42 33.8 40 35.8 40 38C40 39.2 40 40 40 40Z"
        fill="#FFDCC4"
      />
      <path
        d="M82 36H102C104.5 36 106 34 106 32C106 30 104 28.5 102 28.5C101 25.5 98 24 95 24C91.5 24 89 26.5 88.5 29.5C86 29.8 82 31.8 82 34V36Z"
        fill="#FFE6D2"
      />
      {/* Steaming Warm Teacup on Sill */}
      <path d="M138 56C137 59 139 61 138 64" stroke="#C49160" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M145 55C144 58 146 60 145 63" stroke="#C49160" strokeWidth="1.8" strokeLinecap="round" />
      <path
        d="M131 67H151V75C151 79 148 82 144 82H138C134 82 131 79 131 75V67Z"
        fill="#FFFDF9"
        stroke="#7B5443"
        strokeWidth="2.2"
      />
      <path d="M20 82H160" stroke="#8C6248" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
};

export const WhileAwayCard: React.FC<{
  info: WhileAwayInfo | null;
  petName: string;
  onDismiss: () => void;
}> = ({ info, petName, onDismiss }) => {
  if (!info) return null;

  return (
    <div className="animate-fade-in absolute inset-0 z-40 flex items-center justify-center bg-[#3E261C]/26 px-6 backdrop-blur-[3px]">
      <div className="animate-bubble-in relative w-full max-w-[324px] rounded-[26px] border border-white/95 bg-[#FFF8F0] p-5 pt-6 text-[#3E261C] shadow-[0_22px_54px_rgba(44,24,12,0.22)]">
        <span
          aria-hidden="true"
          className="washi-tape pointer-events-none absolute -top-2.5 left-1/2 h-5 w-24 -translate-x-1/2 -rotate-1 rounded-sm"
        />

        <div className="flex items-center justify-between">
          <span className="font-round text-[17px] font-bold text-[#3E261C]">
            你不在的时候我……
          </span>
          <span className="rounded-full border border-[#EFE0CE] bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#8C654D]">
            {info.hoursAway >= 2 ? `隔了 ${info.hoursAway} 小时` : '刚刚好想你'}
          </span>
        </div>

        <div className="mt-3 overflow-hidden rounded-2xl border border-[#EADACA] bg-white p-1.5 shadow-sm">
          <AwayIllustrationSvg scene={info.scene} />
        </div>

        <p className="mt-3 font-hand text-[15px] leading-[1.68] text-[#4A2F23]">
          {info.line}
        </p>

        <button
          type="button"
          onClick={() => {
            cozyAudio.playChime('warm');
            bridge.hapticTick('soft');
            onDismiss();
          }}
          className="mt-4 w-full rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] py-3 text-[14px] font-bold text-white shadow-[0_8px_20px_rgba(237,141,43,0.30)] transition hover:brightness-105 active:scale-[0.98]"
        >
          摸摸{petName} · 我回来啦
        </button>
      </div>
    </div>
  );
};
