import React from 'react';
import type { RoomTheme } from '../types';

interface AmbientParticlesProps {
  theme: RoomTheme;
}

// Gentle indoor warm dust motes floating in the lower/mid room only.
// Exterior weather (3D rain streaks, 3D stars, 3D sakura petals) is rendered outside the 3D window by DayNightSky3D.
const INDOOR_DUST_MOTES = [
  { left: '16%', top: '66%', size: 2.5, dur: '8.5s', delay: '0s', dx: '14px' },
  { left: '28%', top: '54%', size: 2, dur: '9.4s', delay: '1.3s', dx: '-12px' },
  { left: '42%', top: '72%', size: 3, dur: '8.8s', delay: '0.7s', dx: '16px' },
  { left: '55%', top: '48%', size: 2, dur: '7.6s', delay: '2.2s', dx: '10px' },
  { left: '68%', top: '63%', size: 2.5, dur: '9.1s', delay: '1.1s', dx: '-14px' },
  { left: '79%', top: '56%', size: 2, dur: '8.2s', delay: '1.9s', dx: '12px' },
  { left: '35%', top: '60%', size: 2.5, dur: '9.8s', delay: '2.8s', dx: '-10px' },
];

export const AmbientParticles: React.FC<AmbientParticlesProps> = ({ theme }) => {
  const isCoolIndoor = theme === 'starry' || theme === 'rainy';

  return (
    <div className="pointer-events-none absolute inset-0 z-[6] overflow-hidden" aria-hidden="true">
      {INDOOR_DUST_MOTES.map((m, idx) => (
        <span
          key={idx}
          className={`animate-float-particle absolute rounded-full ${
            isCoolIndoor ? 'bg-amber-100/45' : 'bg-amber-50/55'
          }`}
          style={
            {
              left: m.left,
              top: m.top,
              width: `${m.size}px`,
              height: `${m.size}px`,
              boxShadow: isCoolIndoor
                ? '0 0 6px rgba(255, 214, 150, 0.45)'
                : '0 0 7px rgba(255, 228, 168, 0.6)',
              '--dur': m.dur,
              '--delay': m.delay,
              '--dx': m.dx,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
};
