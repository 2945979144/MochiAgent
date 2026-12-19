import React from 'react';
import type { HeadwearId, PropAccessoryId } from '../types';

export const AccessoryPreviewSvg: React.FC<{ id: HeadwearId | PropAccessoryId; className?: string }> = ({
  id,
  className = 'h-11 w-11',
}) => {
  switch (id) {
    case 'sakura_clip':
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <g stroke="#6B3F2E" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <ellipse cx="32" cy="17" rx="7.5" ry="10" fill="#FFC5D3" />
            <ellipse cx="46" cy="27" rx="7.5" ry="10" transform="rotate(72 46 27)" fill="#FFD1DC" />
            <ellipse cx="41" cy="44" rx="7.5" ry="10" transform="rotate(144 41 44)" fill="#FFC5D3" />
            <ellipse cx="23" cy="44" rx="7.5" ry="10" transform="rotate(216 23 44)" fill="#FFD1DC" />
            <ellipse cx="18" cy="27" rx="7.5" ry="10" transform="rotate(288 18 27)" fill="#FFC5D3" />
            <circle cx="32" cy="32" r="6" fill="#FFE082" />
          </g>
        </svg>
      );
    case 'daisy_pin':
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <g stroke="#6B3F2E" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
              <ellipse
                key={deg}
                cx="32"
                cy="16"
                rx="5.5"
                ry="10"
                transform={`rotate(${deg} 32 32)`}
                fill="#FFFDF8"
              />
            ))}
            <circle cx="32" cy="32" r="8" fill="#F8B84E" />
          </g>
        </svg>
      );
    case 'honey_crown':
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <path
            d="M12 44L16 22L26 31L32 17L38 31L48 22L52 44H12Z"
            fill="#F9C96B"
            stroke="#6B3F2E"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <rect x="12" y="42" width="40" height="7" rx="3.5" fill="#FFF3D6" stroke="#6B3F2E" strokeWidth="2.2" />
          <circle cx="16" cy="20" r="3" fill="#FFF8EC" stroke="#6B3F2E" strokeWidth="2" />
          <circle cx="32" cy="14.5" r="3.5" fill="#FF9EB5" stroke="#6B3F2E" strokeWidth="2" />
          <circle cx="48" cy="20" r="3" fill="#FFF8EC" stroke="#6B3F2E" strokeWidth="2" />
        </svg>
      );
    case 'clover_badge':
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <g stroke="#5C3B28" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="26" cy="24" r="8.5" fill="#A7E0A0" />
            <circle cx="38" cy="24" r="8.5" fill="#B9E8B2" />
            <circle cx="26" cy="36" r="8.5" fill="#B9E8B2" />
            <circle cx="38" cy="36" r="8.5" fill="#A7E0A0" />
            <path d="M32 38C32 45 35 50 39 53" strokeWidth="2.6" />
          </g>
        </svg>
      );
    case 'strawberry_pouch':
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <path d="M22 22C24 12 40 12 42 22" stroke="#8C5A3C" strokeWidth="2.4" strokeLinecap="round" />
          <path
            d="M18 27C18 21 46 21 46 27C46 39 39 50 32 51C25 50 18 39 18 27Z"
            fill="#FF8FA3"
            stroke="#6B3F2E"
            strokeWidth="2.4"
          />
          <path
            d="M22 24L27 28L32 23L37 28L42 24"
            fill="#9AD995"
            stroke="#6B3F2E"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <circle cx="27" cy="35" r="1.6" fill="#FFF5E4" />
          <circle cx="36" cy="34" r="1.6" fill="#FFF5E4" />
          <circle cx="32" cy="42" r="1.6" fill="#FFF5E4" />
        </svg>
      );
    case 'star_balloon':
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <path d="M32 42C30 49 34 54 31 59" stroke="#8C5A3C" strokeWidth="2" strokeLinecap="round" />
          <path
            d="M32 10L37.5 21.2L49.8 23L40.9 31.6L43 43.8L32 38L21 43.8L23.1 31.6L14.2 23L26.5 21.2L32 10Z"
            fill="#FFE08C"
            stroke="#6B3F2E"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <circle cx="28" cy="27" r="1.6" fill="#6B3F2E" />
          <circle cx="36" cy="27" r="1.6" fill="#6B3F2E" />
          <path d="M30 31C31.2 32.2 32.8 32.2 34 31" stroke="#6B3F2E" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 64 64" className={className} fill="none">
          <circle
            cx="32"
            cy="32"
            r="16"
            stroke="#C49A76"
            strokeWidth="2.2"
            strokeDasharray="4 4"
            fill="#FFFDF9"
          />
          <path d="M25 32H39" stroke="#C49A76" strokeWidth="2.4" strokeLinecap="round" />
        </svg>
      );
  }
};

export const MochiAccessoryLayer: React.FC<{
  headwear?: HeadwearId;
  prop?: PropAccessoryId;
}> = ({ headwear = 'none', prop = 'none' }) => {
  if (headwear === 'none' && prop === 'none') return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-20" aria-hidden="true">
      {/* Headwear Anchor */}
      {headwear === 'sakura_clip' && (
        <div className="absolute right-[22%] top-[16%] h-[34px] w-[34px] rotate-[12deg] drop-shadow-[0_3px_6px_rgba(62,38,28,0.22)]">
          <AccessoryPreviewSvg id="sakura_clip" className="h-full w-full" />
        </div>
      )}
      {headwear === 'daisy_pin' && (
        <div className="absolute right-[22%] top-[16%] h-[33px] w-[33px] rotate-[-8deg] drop-shadow-[0_3px_6px_rgba(62,38,28,0.22)]">
          <AccessoryPreviewSvg id="daisy_pin" className="h-full w-full" />
        </div>
      )}
      {headwear === 'honey_crown' && (
        <div className="absolute left-[51%] top-[1%] h-[38px] w-[38px] -translate-x-1/2 rotate-[7deg] drop-shadow-[0_4px_8px_rgba(62,38,28,0.24)]">
          <AccessoryPreviewSvg id="honey_crown" className="h-full w-full" />
        </div>
      )}

      {/* Prop Accessory Anchor */}
      {prop === 'clover_badge' && (
        <div className="absolute left-[55%] top-[54%] h-[28px] w-[28px] rotate-[-6deg] drop-shadow-[0_2px_5px_rgba(62,38,28,0.2)]">
          <AccessoryPreviewSvg id="clover_badge" className="h-full w-full" />
        </div>
      )}
      {prop === 'strawberry_pouch' && (
        <div className="absolute right-[24%] top-[61%] h-[34px] w-[34px] rotate-[8deg] drop-shadow-[0_4px_7px_rgba(62,38,28,0.24)]">
          <AccessoryPreviewSvg id="strawberry_pouch" className="h-full w-full" />
        </div>
      )}
      {prop === 'star_balloon' && (
        <div className="animate-breathe absolute left-[5%] top-[22%] h-[58px] w-[58px] rotate-[-6deg] drop-shadow-[0_6px_12px_rgba(246,169,75,0.34)]">
          <AccessoryPreviewSvg id="star_balloon" className="h-full w-full" />
        </div>
      )}
    </div>
  );
};
