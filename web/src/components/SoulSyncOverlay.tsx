import React from 'react';
import { Check, Heart, Loader2, Sparkles } from 'lucide-react';

export interface SoulSyncState {
  visible: boolean;
  step: number;
  label: string;
  done: boolean;
}

interface SoulSyncOverlayProps {
  state: SoulSyncState;
}

const STEPS = [
  { id: 1, title: '记住你的称呼与偏好' },
  { id: 2, title: '调整说话的语气与小习惯' },
  { id: 3, title: '写进小屋手账里' },
];

export const SoulSyncOverlay: React.FC<SoulSyncOverlayProps> = ({ state }) => {
  if (!state.visible) return null;

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex items-center justify-center bg-[#3E261C]/35 px-6 backdrop-blur-md">
      <div className="relative w-full max-w-[320px] overflow-hidden rounded-[28px] border border-white/95 bg-[#FFF8F0]/98 p-6 text-[#3E261C] shadow-[0_24px_60px_rgba(42,22,12,0.25)]">
        <div className="relative flex flex-col items-center text-center">
          <div
            className={`mb-3 flex h-12 w-12 items-center justify-center rounded-full border transition-colors ${
              state.done
                ? 'border-amber-300 bg-[#FFF3E0] text-[#ED8D2B]'
                : 'border-[#EAD8C5] bg-white text-[#ED8D2B]'
            }`}
          >
            {state.done ? <Heart className="h-5 w-5 fill-[#ED8D2B]" /> : <Sparkles className="h-5 w-5" />}
          </div>

          <h3 className="font-round text-[17px] font-bold text-[#3E261C]">
            {state.done ? '好啦，我都记住了～' : '正在认真记下来…'}
          </h3>
        </div>

        <div className="relative mt-5 space-y-2.5">
          {STEPS.map((s) => {
            const isCompleted = state.done || state.step > s.id;
            const isCurrent = !state.done && state.step === s.id;
            return (
              <div
                key={s.id}
                className={`flex items-center gap-3 rounded-2xl border px-3.5 py-2.5 transition-all duration-300 ${
                  isCompleted
                    ? 'border-[#F6A94B]/50 bg-[#FFF6EA]'
                    : isCurrent
                      ? 'border-[#ED8D2B]/60 bg-white shadow-sm'
                      : 'border-[#EFE0CE] bg-white/50 opacity-55'
                }`}
              >
                <div
                  className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                    isCompleted
                      ? 'bg-[#ED8D2B] text-white'
                      : isCurrent
                        ? 'bg-[#FFF3E0] text-[#ED8D2B]'
                        : 'bg-[#EFE4D8] text-[#7B5443]'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="h-3 w-3 stroke-[3]" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    s.id
                  )}
                </div>
                <div className="text-[13.5px] font-medium text-[#3E261C]">{s.title}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
