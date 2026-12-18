import React from 'react';
import type { RoomTheme } from '../types';

interface AmbientParticlesProps {
  theme: RoomTheme;
}

const DUST_MOTES = [
  { left: '12%', top: '68%', size: 4, dur: '7.5s', delay: '0s', dx: '18px' },
  { left: '24%', top: '52%', size: 3, dur: '9.2s', delay: '1.2s', dx: '-14px' },
  { left: '38%', top: '76%', size: 5, dur: '8.4s', delay: '0.6s', dx: '22px' },
  { left: '52%', top: '46%', size: 3, dur: '6.8s', delay: '2.1s', dx: '12px' },
  { left: '66%', top: '64%', size: 4, dur: '8.8s', delay: '0.9s', dx: '-18px' },
  { left: '78%', top: '40%', size: 3, dur: '7.2s', delay: '1.8s', dx: '16px' },
  { left: '86%', top: '72%', size: 5, dur: '10s', delay: '0.3s', dx: '-20px' },
  { left: '19%', top: '34%', size: 2.5, dur: '8s', delay: '2.8s', dx: '15px' },
  { left: '71%', top: '28%', size: 2.5, dur: '9.5s', delay: '1.4s', dx: '-12px' },
  { left: '46%', top: '60%', size: 3.5, dur: '7.9s', delay: '3.2s', dx: '20px' },
  { left: '31%', top: '42%', size: 2.5, dur: '8.6s', delay: '2.5s', dx: '-10px' },
  { left: '82%', top: '56%', size: 3, dur: '7.1s', delay: '3.6s', dx: '14px' },
];

const SAKURA_PETALS = [
  { left: '8%', dur: '9.5s', delay: '0s', dx: '58px', w: 11, h: 7 },
  { left: '22%', dur: '11.2s', delay: '1.8s', dx: '74px', w: 9, h: 6 },
  { left: '35%', dur: '8.8s', delay: '3.4s', dx: '46px', w: 12, h: 8 },
  { left: '48%', dur: '10.6s', delay: '0.7s', dx: '68px', w: 10, h: 6 },
  { left: '62%', dur: '9.1s', delay: '2.6s', dx: '52px', w: 11, h: 7 },
  { left: '75%', dur: '12s', delay: '4.1s', dx: '60px', w: 8, h: 5 },
  { left: '88%', dur: '10.2s', delay: '1.3s', dx: '-42px', w: 10, h: 6 },
  { left: '15%', dur: '11.8s', delay: '5.2s', dx: '80px', w: 9, h: 6 },
  { left: '55%', dur: '9.8s', delay: '6.0s', dx: '56px', w: 11, h: 7 },
  { left: '30%', dur: '10.9s', delay: '7.2s', dx: '64px', w: 9, h: 5 },
];

const STARS = [
  { left: '10%', top: '14%', size: 2.5, dur: '2.8s', delay: '0s' },
  { left: '21%', top: '24%', size: 2, dur: '3.6s', delay: '0.8s' },
  { left: '33%', top: '11%', size: 3, dur: '4.2s', delay: '1.5s' },
  { left: '44%', top: '22%', size: 2, dur: '2.9s', delay: '0.4s' },
  { left: '57%', top: '15%', size: 3.5, dur: '3.8s', delay: '2.1s' },
  { left: '68%', top: '27%', size: 2, dur: '3.1s', delay: '1.1s' },
  { left: '79%', top: '13%', size: 2.5, dur: '4.5s', delay: '0.6s' },
  { left: '88%', top: '21%', size: 3, dur: '3.4s', delay: '1.9s' },
  { left: '16%', top: '38%', size: 2, dur: '4.0s', delay: '2.4s' },
  { left: '28%', top: '33%', size: 2.5, dur: '3.2s', delay: '0.9s' },
  { left: '63%', top: '36%', size: 2, dur: '3.9s', delay: '2.7s' },
  { left: '84%', top: '39%', size: 2.5, dur: '2.7s', delay: '1.3s' },
  { left: '49%', top: '30%', size: 2, dur: '4.4s', delay: '0.2s' },
  { left: '74%', top: '44%', size: 1.8, dur: '3.5s', delay: '1.7s' },
];

const RAIN_DROPS = Array.from({ length: 24 }, (_, i) => ({
  left: `${(i * 4.5 + (i % 3) * 2) % 104 - 2}%`,
  dur: `${0.78 + (i % 5) * 0.14}s`,
  delay: `${(i * 0.17) % 1.4}s`,
  h: 22 + (i % 4) * 11,
}));

export const AmbientParticles: React.FC<AmbientParticlesProps> = ({ theme }) => {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {theme === 'sunset' && (
        <>
          <div
            className="absolute -top-12 right-[-10%] h-72 w-72 rounded-full opacity-35 blur-3xl"
            style={{ background: 'radial-gradient(circle, rgba(255,196,120,0.85) 0%, rgba(255,138,101,0) 72%)' }}
          />
          {DUST_MOTES.map((m, idx) => (
            <span
              key={idx}
              className="animate-float-particle absolute rounded-full bg-amber-100/90"
              style={
                {
                  left: m.left,
                  top: m.top,
                  width: `${m.size}px`,
                  height: `${m.size}px`,
                  boxShadow: '0 0 8px rgba(255, 224, 150, 0.9)',
                  '--dur': m.dur,
                  '--delay': m.delay,
                  '--dx': m.dx,
                } as React.CSSProperties
              }
            />
          ))}
        </>
      )}

      {theme === 'sakura' &&
        SAKURA_PETALS.map((p, idx) => (
          <span
            key={idx}
            className="animate-sakura-drift absolute -top-4"
            style={
              {
                left: p.left,
                width: `${p.w}px`,
                height: `${p.h}px`,
                borderRadius: '70% 30% 65% 35% / 55% 45% 55% 45%',
                background: 'linear-gradient(135deg, rgba(255,224,234,0.95), rgba(251,168,196,0.82))',
                boxShadow: '0 2px 6px rgba(244, 114, 182, 0.25)',
                '--dur': p.dur,
                '--delay': p.delay,
                '--dx': p.dx,
              } as React.CSSProperties
            }
          />
        ))}

      {theme === 'starry' && (
        <>
          <div
            className="absolute inset-x-0 top-0 h-64 opacity-40"
            style={{ background: 'radial-gradient(ellipse at 50% 0%, rgba(129,140,248,0.45), transparent 72%)' }}
          />
          {STARS.map((s, idx) => (
            <span
              key={idx}
              className="animate-twinkle absolute rounded-full bg-indigo-50"
              style={
                {
                  left: s.left,
                  top: s.top,
                  width: `${s.size}px`,
                  height: `${s.size}px`,
                  boxShadow: '0 0 10px rgba(224, 231, 255, 0.95)',
                  '--dur': s.dur,
                  '--delay': s.delay,
                } as React.CSSProperties
              }
            />
          ))}
        </>
      )}

      {theme === 'rainy' && (
        <>
          <div
            className="absolute inset-0 opacity-25"
            style={{ background: 'linear-gradient(180deg, rgba(15,23,42,0.45) 0%, rgba(251,191,36,0.12) 100%)' }}
          />
          {RAIN_DROPS.map((r, idx) => (
            <span
              key={idx}
              className="animate-rain-fall absolute -top-10 w-[1.25px] rounded-full bg-gradient-to-b from-transparent via-sky-100/75 to-sky-50/20"
              style={
                {
                  left: r.left,
                  height: `${r.h}px`,
                  '--dur': r.dur,
                  '--delay': r.delay,
                } as React.CSSProperties
              }
            />
          ))}
        </>
      )}
    </div>
  );
};
