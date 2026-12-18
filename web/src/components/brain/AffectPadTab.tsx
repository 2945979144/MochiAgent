import React, { useState } from 'react';
import type { AffectDto, AffectPointDto } from '../../types';
import { formatSigned, formatTime, getAffinityTier, getMoodMeta } from '../../utils';

interface AffectPadTabProps {
  affect: AffectDto;
}

const SIZE = 272;
const PAD = 32;
const INNER = SIZE - PAD * 2;
const CENTER = SIZE / 2;

function toX(valence: number): number {
  const clamped = Math.max(-1, Math.min(1, valence));
  return CENTER + clamped * (INNER / 2);
}

function toY(arousal: number): number {
  const clamped = Math.max(-1, Math.min(1, arousal));
  return CENTER - clamped * (INNER / 2);
}

export const AffectPadTab: React.FC<AffectPadTabProps> = ({ affect }) => {
  const points: AffectPointDto[] =
    affect.trajectory.length > 0
      ? affect.trajectory
      : [
          {
            timestamp: affect.updatedAt,
            valence: affect.valence,
            arousal: affect.arousal,
            mood: affect.mood,
            reason: affect.lastReason,
          },
        ];

  const [selectedIdx, setSelectedIdx] = useState<number>(points.length - 1);
  const activePoint = points[Math.min(selectedIdx, points.length - 1)] ?? points[points.length - 1];
  const moodMeta = getMoodMeta(affect.mood);
  const tier = getAffinityTier(affect.affinity);

  const polyline = points.map((p) => `${toX(p.valence).toFixed(1)},${toY(p.arousal).toFixed(1)}`).join(' ');
  const curX = toX(affect.valence);
  const curY = toY(affect.arousal);

  return (
    <div className="space-y-4">
      {/* SVG 2D Valence × Arousal Circumplex */}
      <section className="rounded-2xl border border-white/10 bg-[#111827]/85 p-4">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h3 className="text-[12.5px] font-semibold text-slate-100">2D PAD Affect Circumplex</h3>
            <p className="font-mono text-[9.5px] text-slate-400">Valence [-1, 1] × Arousal [-1, 1]</p>
          </div>
          <span
            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/5 px-2.5 py-0.5 text-[10.5px] font-semibold text-slate-100"
          >
            <span>{moodMeta.emoji}</span>
            <span>{moodMeta.label}</span>
          </span>
        </div>

        <div className="flex justify-center">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-[256px] w-[256px] overflow-visible">
            <defs>
              <radialGradient id="circumplexBg" cx="50%" cy="50%" r="55%">
                <stop offset="0%" stopColor="#1e293b" stopOpacity="0.65" />
                <stop offset="100%" stopColor="#090d16" stopOpacity="0.95" />
              </radialGradient>
              <linearGradient id="trailGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#64748b" stopOpacity="0.35" />
                <stop offset="60%" stopColor="#22d3ee" stopOpacity="0.75" />
                <stop offset="100%" stopColor="#fb7185" stopOpacity="1" />
              </linearGradient>
              <filter id="dotGlow">
                <feGaussianBlur stdDeviation="3.2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Outer circle */}
            <circle cx={CENTER} cy={CENTER} r={INNER / 2} fill="url(#circumplexBg)" stroke="rgba(148,163,184,0.22)" strokeWidth="1" />
            <circle cx={CENTER} cy={CENTER} r={INNER / 4} fill="none" stroke="rgba(148,163,184,0.14)" strokeDasharray="3 4" />

            {/* Axes */}
            <line x1={PAD - 6} y1={CENTER} x2={SIZE - PAD + 6} y2={CENTER} stroke="rgba(148,163,184,0.28)" strokeWidth="1" />
            <line x1={CENTER} y1={PAD - 6} x2={CENTER} y2={SIZE - PAD + 6} stroke="rgba(148,163,184,0.28)" strokeWidth="1" />

            {/* Axis Labels */}
            <text x={CENTER} y={14} textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="monospace">+Arousal</text>
            <text x={CENTER} y={SIZE - 6} textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="monospace">-Arousal</text>
            <text x={8} y={CENTER + 3} textAnchor="start" fill="#94a3b8" fontSize="9" fontFamily="monospace">-V</text>
            <text x={SIZE - 8} y={CENTER + 3} textAnchor="end" fill="#94a3b8" fontSize="9" fontFamily="monospace">+V</text>

            {/* Quadrant Labels */}
            <text x={CENTER + INNER * 0.25} y={CENTER - INNER * 0.28} textAnchor="middle" fill="#fbbf24" fillOpacity="0.82" fontSize="10">兴奋 / 开心</text>
            <text x={CENTER + INNER * 0.25} y={CENTER + INNER * 0.34} textAnchor="middle" fill="#34d399" fillOpacity="0.82" fontSize="10">安心 / 放松</text>
            <text x={CENTER - INNER * 0.25} y={CENTER + INNER * 0.34} textAnchor="middle" fill="#818cf8" fillOpacity="0.82" fontSize="10">犯困 / 低落</text>
            <text x={CENTER - INNER * 0.25} y={CENTER - INNER * 0.28} textAnchor="middle" fill="#f472b6" fillOpacity="0.82" fontSize="10">傲娇 / 焦躁</text>

            {/* Trajectory Polyline */}
            {points.length > 1 && (
              <polyline
                fill="none"
                stroke="url(#trailGrad)"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polyline}
              />
            )}

            {/* Historical Dots */}
            {points.slice(0, -1).map((p, i) => (
              <circle
                key={i}
                cx={toX(p.valence)}
                cy={toY(p.arousal)}
                r={selectedIdx === i ? 5 : 3.2}
                fill={selectedIdx === i ? '#22d3ee' : '#64748b'}
                stroke="#0b0f19"
                strokeWidth="1.2"
                className="cursor-pointer"
                onClick={() => setSelectedIdx(i)}
              />
            ))}

            {/* Pulsing Current Dot */}
            <circle cx={curX} cy={curY} r="11" fill={moodMeta.color} fillOpacity="0.22">
              <animate attributeName="r" values="7;15;7" dur="2.2s" repeatCount="indefinite" />
              <animate attributeName="fill-opacity" values="0.35;0.05;0.35" dur="2.2s" repeatCount="indefinite" />
            </circle>
            <circle
              cx={curX}
              cy={curY}
              r="5.5"
              fill={moodMeta.color}
              stroke="#ffffff"
              strokeWidth="1.8"
              filter="url(#dotGlow)"
              className="cursor-pointer"
              onClick={() => setSelectedIdx(points.length - 1)}
            />
          </svg>
        </div>

        {/* Selected Point Tooltip */}
        {activePoint && (
          <div className="mt-2 rounded-xl border border-white/10 bg-[#0b101d] px-3 py-2 text-[11px]">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span className="text-cyan-300">
                V={formatSigned(activePoint.valence)} · A={formatSigned(activePoint.arousal)} · {activePoint.mood}
              </span>
              <span className="text-slate-400">{formatTime(activePoint.timestamp)}</span>
            </div>
            <p className="mt-0.5 text-slate-200">{activePoint.reason || '稳态基线'}</p>
          </div>
        )}
      </section>

      {/* Live Numeric Gauges */}
      <section className="space-y-3 rounded-2xl border border-white/10 bg-[#111827]/85 p-3.5">
        <h3 className="text-[12px] font-semibold text-slate-100">实时情绪与生理向量</h3>
        {[
          { label: 'Valence (效价)', display: formatSigned(affect.valence, 3), pct: ((affect.valence + 1) / 2) * 100, color: 'bg-gradient-to-r from-indigo-400 via-cyan-300 to-amber-400' },
          { label: 'Arousal (唤醒度)', display: formatSigned(affect.arousal, 3), pct: ((affect.arousal + 1) / 2) * 100, color: 'bg-gradient-to-r from-sky-400 via-violet-400 to-rose-400' },
          { label: `Affinity (${tier.full})`, display: `${affect.affinity.toFixed(1)} / 100`, pct: affect.affinity, color: 'bg-rose-400' },
          { label: 'Energy (活力)', display: `${Math.round(affect.energy)}%`, pct: affect.energy, color: 'bg-emerald-400' },
          { label: 'Hunger (饱腹)', display: `${Math.round(affect.hunger)}%`, pct: affect.hunger, color: 'bg-amber-400' },
        ].map((g) => (
          <div key={g.label}>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">{g.label}</span>
              <span className="font-mono font-semibold text-white">{g.display}</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full ${g.color} transition-all duration-300`}
                style={{ width: `${Math.max(2, Math.min(100, g.pct))}%` }}
              />
            </div>
          </div>
        ))}
        <div className="rounded-xl border border-white/10 bg-[#0b101d] px-3 py-2 text-[11px] text-slate-300">
          <span className="font-mono text-[9.5px] uppercase text-slate-500">Last Shift Reason: </span>
          {affect.lastReason || '—'}
        </div>
      </section>
    </div>
  );
};
