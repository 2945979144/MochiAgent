import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Copy, Download, ImagePlus, Sparkles, X } from 'lucide-react';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import { captureLive3DStageSnapshot } from '../scene3d/captureBridge3D';
import { resolveSkyVisualMode, type SkyVisualMode } from '../scene3d/DayNightSky3D';
import type { AppSnapshotDto, Mood } from '../types';
import { getMochiSprite, mediaUrl } from '../utils';

export interface PolaroidModalProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  onClose: () => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

type FrameStyleId = 'cream' | 'sakura' | 'honey' | 'film';
type CreatorStep = 'pose' | 'frame' | 'caption';

const CANVAS_W = 880;
const CANVAS_H = 1120;
const PHOTO_X = 48;
const PHOTO_Y = 56;
const PHOTO_W = 784;
const PHOTO_H = 784;

const POSE_OPTIONS: { mood: Mood; label: string; defaultLine: (name: string) => string }[] = [
  { mood: 'happy', label: '超开心', defaultLine: () => '把今天最开心的一刻拍下来送给你～' },
  { mood: 'shy', label: '小害羞', defaultLine: () => '镜头靠这么近，脸都要红啦…' },
  { mood: 'idle', label: '乖乖看你', defaultLine: (name) => `只要你在身边，${name}就很安心。` },
  { mood: 'sassy', label: '小傲娇', defaultLine: () => '才不是特意穿好看等你拍照呢，哼～' },
  { mood: 'thinking', label: '托腮发呆', defaultLine: () => '在想下次要和你一起吃什么甜点好呢？' },
  { mood: 'sleepy', label: '软绵犯困', defaultLine: () => '揉揉眼睛，今晚也要做一个暖洋洋的梦～' },
];

const FRAME_STYLES: {
  id: FrameStyleId;
  label: string;
  paperTop: string;
  paperBottom: string;
  borderTint: string;
}[] = [
  {
    id: 'cream',
    label: '奶油原片',
    paperTop: '#FFFDF9',
    paperBottom: '#F6EDE0',
    borderTint: '#E6D4BE',
  },
  {
    id: 'sakura',
    label: '樱花和纸',
    paperTop: '#FFF8FA',
    paperBottom: '#FCE8EE',
    borderTint: '#F4C7D4',
  },
  {
    id: 'honey',
    label: '蜜糖星光',
    paperTop: '#FFFBF0',
    paperBottom: '#FAE9C8',
    borderTint: '#EBC98E',
  },
  {
    id: 'film',
    label: '复古胶片',
    paperTop: '#FAF4EA',
    paperBottom: '#EDE0CE',
    borderTint: '#D8C2A6',
  },
];

const SKY_MODE_LABELS: Record<SkyVisualMode, string> = {
  sunset: '落日暖阳',
  morning: '晨光窗边',
  night: '星夜暖灯',
  rainy: '听雨小屋',
};

const GIFT_FALLBACK_FILES: Record<string, string> = {
  retro_console: 'gift_console.png',
  teddy_bear: 'gift_teddy.png',
  lop_bunny: 'gift_bunny.png',
  star_lamp: 'gift_lamp.png',
};

const imageCache = new Map<string, HTMLImageElement>();

function loadCanvasImage(src: string): Promise<HTMLImageElement | null> {
  const isDataUrl = src.startsWith('data:');
  if (!isDataUrl) {
    const cached = imageCache.get(src);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      return Promise.resolve(cached);
    }
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (!isDataUrl) imageCache.set(src, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapCjkCanvasLines(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [''];
  const tokens = cleaned.match(/[A-Za-z0-9_.'-]+|\s|./gu) ?? Array.from(cleaned);
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!current && tok === ' ') continue;
    const candidate = current + tok;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (lines.length === maxLines - 1) {
        let fitted = current;
        while (fitted.length > 0 && ctx.measureText(`${fitted}…`).width > maxWidth) {
          fitted = Array.from(fitted).slice(0, -1).join('');
        }
        lines.push(`${fitted.trimEnd()}…`);
        return lines;
      }
      if (current) {
        lines.push(current.trimEnd());
        current = tok === ' ' ? '' : tok;
      } else {
        lines.push(tok);
        current = '';
      }
    }
  }
  if (current.trim()) lines.push(current.trimEnd());
  return lines.slice(0, maxLines);
}

function formatDateDot(d = new Date()): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd}`;
}

function drawHandStickerStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, fill: string) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.46;
    const ang = (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(ang) * rad;
    const y = cy + Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#6B422E';
  ctx.stroke();
  ctx.restore();
}

function drawHandStickerFlower(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, petalFill: string) {
  ctx.save();
  for (let i = 0; i < 5; i++) {
    const ang = (i * Math.PI * 2) / 5;
    const px = cx + Math.cos(ang) * (r * 0.58);
    const py = cy + Math.sin(ang) * (r * 0.58);
    ctx.beginPath();
    ctx.arc(px, py, r * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = petalFill;
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#7B4E3E';
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.32, 0, Math.PI * 2);
  ctx.fillStyle = '#FFE082';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawWashiTapeStrip(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
  baseFill: string,
  stripeFill: string,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  drawRoundedRectPath(ctx, -w / 2, -h / 2, w, h, 5);
  ctx.clip();
  ctx.fillStyle = baseFill;
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.fillStyle = stripeFill;
  for (let x = -w; x < w; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, -h);
    ctx.lineTo(x + 11, -h);
    ctx.lineTo(x - 11, h);
    ctx.lineTo(x - 22, h);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback
    }
  }
  if (typeof window !== 'undefined' && window.MochiNative?.copyToClipboard) {
    try {
      window.MochiNative.copyToClipboard(text);
      return true;
    } catch {
      // fallback
    }
  }
  return false;
}

export const PolaroidModal: React.FC<PolaroidModalProps> = ({
  open,
  snapshot,
  onClose,
  onToast,
}) => {
  const { persona, affect, room, gifts, isNativeAndroid } = snapshot;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);

  const [step, setStep] = useState<CreatorStep>('pose');
  const [poseMood, setPoseMood] = useState<Mood>(affect.mood || 'happy');
  const [frameStyle, setFrameStyle] = useState<FrameStyleId>('sakura');
  const [caption, setCaption] = useState<string>('');
  const [realPhotoDataUrl, setRealPhotoDataUrl] = useState<string | null>(null);
  const [live3DSnapshotUrl, setLive3DSnapshotUrl] = useState<string | null>(null);
  const [useLive3DScene, setUseLive3DScene] = useState<boolean>(true);
  const [flashing, setFlashing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      const initMood: Mood = affect.mood || 'happy';
      const snap3d = captureLive3DStageSnapshot();
      setPoseMood(initMood);
      setFrameStyle('sakura');
      setStep('pose');
      setRealPhotoDataUrl(null);
      setLive3DSnapshotUrl(snap3d);
      setUseLive3DScene(Boolean(snap3d));
      const opt = POSE_OPTIONS.find((p) => p.mood === initMood) ?? POSE_OPTIONS[0];
      setCaption(opt.defaultLine(persona.name));
    }
  }, [open, affect.mood, persona.name]);

  const activeFrame = useMemo(
    () => FRAME_STYLES.find((f) => f.id === frameStyle) ?? FRAME_STYLES[0],
    [frameStyle],
  );
  const poseMeta = useMemo(
    () => POSE_OPTIONS.find((p) => p.mood === poseMood) ?? POSE_OPTIONS[0],
    [poseMood],
  );
  const activeCaption = caption.trim() || poseMeta.defaultLine(persona.name);

  // Render Polaroid Canvas (Pose in Current Outfit + Frame/Stickers + Handwritten Caption + Date Stamp + Film Grain)
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const renderPolaroid = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Ensure webfont readiness if loaded
      if (typeof document !== 'undefined' && 'fonts' in document) {
        try {
          await Promise.race([
            document.fonts.ready,
            new Promise((r) => window.setTimeout(r, 220)),
          ]);
        } catch {
          // ignore
        }
      }

      const bgUrl = mediaUrl(`bg_${room.theme}.jpg`);
      const mochiUrl = getMochiSprite(poseMood, room.outfit);
      const placedGiftEntries = room.placedGifts
        .slice(-1)
        .map((gid) => {
          const dto = gifts.find((g) => g.id === gid);
          const file = dto?.image ?? GIFT_FALLBACK_FILES[gid];
          return file ? mediaUrl(file) : null;
        })
        .filter((u): u is string => Boolean(u));

      const shouldRenderLive3D = !realPhotoDataUrl && useLive3DScene && Boolean(live3DSnapshotUrl);

      const [bgImg, realImg, live3DImg, mochiImg, giftImg] = await Promise.all([
        shouldRenderLive3D ? Promise.resolve(null) : loadCanvasImage(bgUrl),
        realPhotoDataUrl ? loadCanvasImage(realPhotoDataUrl) : Promise.resolve(null),
        shouldRenderLive3D && live3DSnapshotUrl
          ? loadCanvasImage(live3DSnapshotUrl)
          : Promise.resolve(null),
        loadCanvasImage(mochiUrl),
        !shouldRenderLive3D && placedGiftEntries[0]
          ? loadCanvasImage(placedGiftEntries[0])
          : Promise.resolve(null),
      ]);

      if (cancelled) return;

      ctx.save();
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      // 1. Warm Polaroid Paper Base
      drawRoundedRectPath(ctx, 0, 0, CANVAS_W, CANVAS_H, 34);
      ctx.clip();

      const paperGrad = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
      paperGrad.addColorStop(0, activeFrame.paperTop);
      paperGrad.addColorStop(1, activeFrame.paperBottom);
      ctx.fillStyle = paperGrad;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Subtle Gingham Check Pattern for 'honey' Frame
      if (frameStyle === 'honey') {
        ctx.fillStyle = 'rgba(246, 169, 75, 0.08)';
        for (let x = 0; x < CANVAS_W; x += 44) {
          ctx.fillRect(x, 0, 22, CANVAS_H);
        }
        for (let y = 0; y < CANVAS_H; y += 44) {
          ctx.fillRect(0, y, CANVAS_W, 22);
        }
      }

      // Paper cotton grain speckles
      for (let i = 0; i < 220; i++) {
        const px = ((i * 173 + 29) % (CANVAS_W - 16)) + 8;
        const py = ((i * 293 + 71) % (CANVAS_H - 16)) + 8;
        ctx.fillStyle = i % 2 === 0 ? 'rgba(138, 98, 74, 0.03)' : 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(px, py, 1.5, 1.5);
      }

      // 2. Square Analog Photo Window (784 x 784)
      ctx.save();
      drawRoundedRectPath(ctx, PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H, 18);
      ctx.clip();

      const isLive3DActive = !realImg && Boolean(live3DImg && live3DImg.naturalWidth > 0);
      const sceneImg = realImg ?? (isLive3DActive ? live3DImg : bgImg);
      if (sceneImg && sceneImg.naturalWidth > 0 && sceneImg.naturalHeight > 0) {
        const scale = Math.max(PHOTO_W / sceneImg.naturalWidth, PHOTO_H / sceneImg.naturalHeight);
        const dw = sceneImg.naturalWidth * scale;
        const dh = sceneImg.naturalHeight * scale;
        const dx = PHOTO_X + (PHOTO_W - dw) * 0.5;
        const dy = PHOTO_Y + (PHOTO_H - dh) * (isLive3DActive ? 0.46 : 0.52);
        ctx.drawImage(sceneImg, dx, dy, dw, dh);
      } else {
        ctx.fillStyle = '#F3DFC8';
        ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H);
      }

      // Warm Soft Film Glaze + Vignette
      const vigGrad = ctx.createRadialGradient(
        PHOTO_X + PHOTO_W * 0.5,
        PHOTO_Y + PHOTO_H * 0.48,
        PHOTO_W * 0.24,
        PHOTO_X + PHOTO_W * 0.5,
        PHOTO_Y + PHOTO_H * 0.5,
        PHOTO_W * 0.76,
      );
      vigGrad.addColorStop(0, 'rgba(255, 248, 236, 0.04)');
      vigGrad.addColorStop(0.72, 'rgba(62, 36, 20, 0.08)');
      vigGrad.addColorStop(1, 'rgba(38, 20, 12, 0.30)');
      ctx.fillStyle = vigGrad;
      ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H);

      if (realImg) {
        // Co-photo corner pose
        if (mochiImg && mochiImg.naturalWidth > 0) {
          const sRatio = Math.min(310 / mochiImg.naturalWidth, 360 / mochiImg.naturalHeight);
          const mw = mochiImg.naturalWidth * sRatio;
          const mh = mochiImg.naturalHeight * sRatio;
          const mx = PHOTO_X + PHOTO_W - mw - 18;
          const my = PHOTO_Y + PHOTO_H - mh + 12;
          ctx.save();
          ctx.shadowColor = 'rgba(28, 14, 8, 0.36)';
          ctx.shadowBlur = 22;
          ctx.shadowOffsetY = 8;
          ctx.drawImage(mochiImg, mx, my, mw, mh);
          ctx.restore();
        }
      } else if (!isLive3DActive) {
        // 2D Composite Fallback when WebGL snapshot is unavailable or user chose 2D portrait
        // Optional placed gift in corner
        if (giftImg && giftImg.naturalWidth > 0) {
          const ratio = Math.min(132 / giftImg.naturalWidth, 132 / giftImg.naturalHeight);
          const gw = giftImg.naturalWidth * ratio;
          const gh = giftImg.naturalHeight * ratio;
          ctx.drawImage(giftImg, PHOTO_X + 46, PHOTO_Y + PHOTO_H - gh - 48, gw, gh);
        }

        // Ground Contact Shadow on Rug
        const rugCx = PHOTO_X + PHOTO_W * 0.5;
        const rugCy = PHOTO_Y + PHOTO_H - 64;
        ctx.save();
        ctx.translate(rugCx, rugCy);
        ctx.scale(1, 0.22);
        const rugShadow = ctx.createRadialGradient(0, 0, 12, 0, 0, 180);
        rugShadow.addColorStop(0, 'rgba(34, 18, 10, 0.42)');
        rugShadow.addColorStop(1, 'rgba(34, 18, 10, 0)');
        ctx.fillStyle = rugShadow;
        ctx.beginPath();
        ctx.arc(0, 0, 180, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Warm Sunlight Rim Behind Mochi
        const rimGrad = ctx.createRadialGradient(rugCx, rugCy - 220, 20, rugCx, rugCy - 220, 250);
        rimGrad.addColorStop(0, 'rgba(255, 244, 214, 0.34)');
        rimGrad.addColorStop(1, 'rgba(255, 224, 168, 0)');
        ctx.fillStyle = rimGrad;
        ctx.beginPath();
        ctx.arc(rugCx, rugCy - 220, 250, 0, Math.PI * 2);
        ctx.fill();

        // Large Expressive Mochi Pose in Current Outfit
        if (mochiImg && mochiImg.naturalWidth > 0) {
          const sRatio = Math.min(470 / mochiImg.naturalWidth, 510 / mochiImg.naturalHeight);
          const mw = mochiImg.naturalWidth * sRatio;
          const mh = mochiImg.naturalHeight * sRatio;
          const mx = rugCx - mw * 0.5;
          const my = rugCy - mh + 16;
          ctx.save();
          ctx.shadowColor = 'rgba(34, 18, 10, 0.30)';
          ctx.shadowBlur = 24;
          ctx.shadowOffsetY = 10;
          ctx.drawImage(mochiImg, mx, my, mw, mh);
          ctx.restore();
        }
      }

      // Analog Film Grain Layer across the Photo Window
      for (let g = 0; g < 1650; g++) {
        const gx = PHOTO_X + ((g * 317 + 19) % PHOTO_W);
        const gy = PHOTO_Y + ((g * 521 + 47) % PHOTO_H);
        ctx.fillStyle =
          g % 3 === 0
            ? 'rgba(255, 248, 232, 0.055)'
            : g % 2 === 0
              ? 'rgba(52, 30, 18, 0.045)'
              : 'rgba(255, 220, 180, 0.04)';
        ctx.fillRect(gx, gy, 2, 2);
      }

      // Warm Amber Analog Camera Date Stamp in Lower-Right of Photo (With Dark Translucent Pill & Crisp Cocoa Stroke)
      const now = new Date();
      const filmStamp = `'${String(now.getFullYear()).slice(-2)}  ${String(now.getMonth() + 1).padStart(2, '0')}  ${String(now.getDate()).padStart(2, '0')}`;
      ctx.save();
      ctx.font = '700 23px ui-monospace, "Cascadia Code", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      const dateStampX = PHOTO_X + PHOTO_W - 38;
      const dateStampY = PHOTO_Y + PHOTO_H - 24;
      const dateStampW = ctx.measureText(filmStamp).width;
      drawRoundedRectPath(ctx, dateStampX - dateStampW - 14, dateStampY - 24, dateStampW + 26, 32, 10);
      ctx.fillStyle = 'rgba(36, 18, 8, 0.38)';
      ctx.fill();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = 'rgba(42, 20, 8, 0.85)';
      ctx.strokeText(filmStamp, dateStampX, dateStampY);
      ctx.fillStyle = '#FFD782';
      ctx.shadowColor = 'rgba(214, 96, 20, 0.55)';
      ctx.shadowBlur = 6;
      ctx.fillText(filmStamp, dateStampX, dateStampY);
      ctx.restore();

      // Vintage Film Corner Marks when frameStyle === 'film'
      if (frameStyle === 'film') {
        ctx.strokeStyle = 'rgba(255, 248, 234, 0.72)';
        ctx.lineWidth = 3;
        const m = 22;
        const L = 26;
        // Top-left
        ctx.beginPath();
        ctx.moveTo(PHOTO_X + m, PHOTO_Y + m + L);
        ctx.lineTo(PHOTO_X + m, PHOTO_Y + m);
        ctx.lineTo(PHOTO_X + m + L, PHOTO_Y + m);
        ctx.stroke();
        // Top-right
        ctx.beginPath();
        ctx.moveTo(PHOTO_X + PHOTO_W - m - L, PHOTO_Y + m);
        ctx.lineTo(PHOTO_X + PHOTO_W - m, PHOTO_Y + m);
        ctx.lineTo(PHOTO_X + PHOTO_W - m, PHOTO_Y + m + L);
        ctx.stroke();
      }

      ctx.restore(); // End photo clip

      // Photo Window Subtle Border
      drawRoundedRectPath(ctx, PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H, 18);
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = activeFrame.borderTint;
      ctx.stroke();

      // 3. Hand-Drawn Washi Tape & Frame Stickers
      if (frameStyle === 'sakura') {
        drawWashiTapeStrip(
          ctx,
          CANVAS_W * 0.5,
          PHOTO_Y - 2,
          210,
          36,
          -0.03,
          'rgba(255, 224, 234, 0.88)',
          'rgba(251, 146, 172, 0.36)',
        );
        drawHandStickerFlower(ctx, PHOTO_X + 22, PHOTO_Y + 28, 28, '#FFC4D4');
        drawHandStickerFlower(ctx, PHOTO_X + PHOTO_W - 18, PHOTO_Y + PHOTO_H - 12, 26, '#FFD4E0');
      } else if (frameStyle === 'honey') {
        drawWashiTapeStrip(
          ctx,
          CANVAS_W * 0.5,
          PHOTO_Y - 2,
          210,
          36,
          0.025,
          'rgba(255, 236, 194, 0.90)',
          'rgba(246, 169, 75, 0.38)',
        );
        drawHandStickerStar(ctx, PHOTO_X + 24, PHOTO_Y + 26, 25, '#FFE082');
        drawHandStickerStar(ctx, PHOTO_X + PHOTO_W - 22, PHOTO_Y + 70, 20, '#FFD07A');
      } else if (frameStyle === 'film') {
        drawWashiTapeStrip(
          ctx,
          PHOTO_X + 64,
          PHOTO_Y + 8,
          130,
          30,
          -0.42,
          'rgba(232, 205, 172, 0.85)',
          'rgba(184, 142, 98, 0.28)',
        );
        drawWashiTapeStrip(
          ctx,
          PHOTO_X + PHOTO_W - 64,
          PHOTO_Y + 8,
          130,
          30,
          0.42,
          'rgba(232, 205, 172, 0.85)',
          'rgba(184, 142, 98, 0.28)',
        );
      }

      // 4. Polaroid Handwritten Margin (LXGW WenKai + Date Stamp + Cinnabar Mood Seal)
      const marginLeft = 58;
      const marginRight = CANVAS_W - 58;

      ctx.font = '600 32px "LXGW WenKai", "LXGW WenKai Screen", "STKaiti", "KaiTi", serif';
      ctx.fillStyle = '#3E261C';
      ctx.textBaseline = 'top';
      const quoteLines = wrapCjkCanvasLines(ctx, activeCaption, CANVAS_W - 130, 2);
      quoteLines.forEach((line, idx) => {
        ctx.fillText(line, marginLeft, 874 + idx * 46);
      });

      // Warm Divider
      ctx.beginPath();
      ctx.moveTo(marginLeft, 996);
      ctx.lineTo(marginRight, 996);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(138, 98, 72, 0.18)';
      ctx.stroke();

      // Footer Signature & Date
      ctx.font = '600 23px "LXGW WenKai", "LXGW WenKai Screen", "PingFang SC", serif';
      ctx.fillStyle = '#5D3C2E';
      ctx.textBaseline = 'alphabetic';
      const resolvedSkyMode = resolveSkyVisualMode(room.theme);
      ctx.fillText(
        `在一起的第 ${room.companionDays} 天 · ${realImg ? '实景合拍' : SKY_MODE_LABELS[resolvedSkyMode]}`,
        marginLeft,
        1046,
      );

      ctx.font = '500 20px "LXGW WenKai", "LXGW WenKai Screen", serif';
      ctx.fillStyle = '#8C654D';
      ctx.fillText(`${formatDateDot(now)} · ${persona.name}留念`, marginLeft, 1082);

      // Cinnabar Seal Stamp
      const stampText = poseMeta.label;
      const stampW = 112;
      const stampH = 46;
      const stampX = marginRight - stampW;
      const stampY = 1026;
      ctx.save();
      ctx.translate(stampX + stampW / 2, stampY + stampH / 2);
      ctx.rotate(-0.05);
      drawRoundedRectPath(ctx, -stampW / 2, -stampH / 2, stampW, stampH, 10);
      ctx.fillStyle = 'rgba(200, 82, 59, 0.08)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#C8523B';
      ctx.stroke();
      ctx.font = '700 20px "LXGW WenKai", "PingFang SC", sans-serif';
      ctx.fillStyle = '#C8523B';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(stampText, 0, 1);
      ctx.restore();

      ctx.restore();
    };

    void renderPolaroid();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    poseMood,
    poseMeta.label,
    frameStyle,
    activeFrame,
    activeCaption,
    realPhotoDataUrl,
    live3DSnapshotUrl,
    useLive3DScene,
    room.theme,
    room.outfit,
    room.placedGifts,
    room.companionDays,
    persona.name,
    gifts,
  ]);

  const triggerShutterFlash = useCallback(() => {
    cozyAudio.playShutter();
    bridge.hapticTick('unlock');
    setFlashing(false);
    window.requestAnimationFrame(() => setFlashing(true));
    window.setTimeout(() => setFlashing(false), 540);
  }, []);

  const handleAlbumUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      if (res) {
        triggerShutterFlash();
        setRealPhotoDataUrl(res);
        onToast(`${persona.name}已经贴进你的照片里啦～`, 'success');
      }
    };
    reader.readAsDataURL(file);
  };

  const handleShutterSave = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || saving) return;
    setSaving(true);
    triggerShutterFlash();

    const filename = `mochi-polaroid-day${room.companionDays}.png`;
    const finishSave = (href: string, revoke = false) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (revoke) window.setTimeout(() => URL.revokeObjectURL(href), 2000);
      setSaving(false);
      onToast('咔嚓～拍立得已收好，快去分享吧', 'success');
    };

    try {
      canvas.toBlob((blob) => {
        if (blob) finishSave(URL.createObjectURL(blob), true);
        else finishSave(canvas.toDataURL('image/png'));
      }, 'image/png');
    } catch {
      setSaving(false);
      onToast('可以长按或截图保存这张拍立得哦', 'info');
    }
  }, [onToast, room.companionDays, saving, triggerShutterFlash]);

  const handleCopyShareText = useCallback(async () => {
    const shareCopy = [
      `和${persona.name}在一起的第 ${room.companionDays} 天`,
      `「${activeCaption}」`,
      '#麻薯陪伴 #治愈系日常 #今日份拍立得 #温暖手账',
    ].join('\n');
    const ok = await copyTextSafe(shareCopy);
    if (ok) {
      cozyAudio.playChime('warm');
      onToast('朋友圈配文复制好啦～', 'success');
    }
  }, [activeCaption, onToast, persona.name, room.companionDays]);

  if (!open) return null;

  const topSafeClass = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),24px)]' : 'pt-3';

  return (
    <div className="cream-paper animate-fade-in absolute inset-0 z-50 flex select-none flex-col justify-between overflow-hidden text-[#3E261C]">
      {/* Camera Shutter White Flash Overlay */}
      {flashing && (
        <div
          aria-hidden="true"
          className="animate-camera-flash pointer-events-none absolute inset-0 z-50 bg-[#FFFDF9]"
        />
      )}

      {/* Top Bar (Warm Light Aesthetic) */}
      <header className={`relative z-20 flex shrink-0 items-center justify-between px-4 pb-1 ${topSafeClass}`}>
        <div>
          <h2 className="font-round text-[18px] font-bold text-[#3E261C]">拍一张今日拍立得</h2>
          <p className="text-[12px] text-[#7B5443]">挑个姿势与相框，留住此刻的她</p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={albumInputRef}
            type="file"
            accept="image/*"
            hidden
            onChange={handleAlbumUpload}
          />
          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              if (realPhotoDataUrl) {
                setRealPhotoDataUrl(null);
              } else {
                albumInputRef.current?.click();
              }
            }}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-[#EAD5BC] bg-white px-3 text-[12px] font-semibold text-[#5D3C2E] shadow-sm transition hover:border-[#F6A94B] active:scale-95"
          >
            <ImagePlus className="h-3.5 w-3.5 text-[#D67518]" />
            <span>{realPhotoDataUrl ? '换回小屋' : '实景合拍'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              cozyAudio.playTap();
              onClose();
            }}
            aria-label="关闭拍立得"
            className="flex h-8 w-8 items-center justify-center rounded-full border border-[#EADACA] bg-white text-[#5D3C2E] shadow-sm transition hover:bg-[#FFFDF9] active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Center Stage: ~88% Screen-Width Polaroid Card Vertically Centered */}
      <main className="hide-scrollbar relative z-10 flex flex-1 items-center justify-center overflow-y-auto px-3 py-1">
        <div className="relative my-auto w-[88%] max-w-[344px] rounded-[22px] shadow-[0_22px_50px_rgba(74,42,22,0.18)] transition-transform duration-200">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="block h-auto w-full rounded-[22px] border border-[#EAD9C4]"
          />
        </div>
      </main>

      {/* Bottom 3-Step Creation Studio Sheet (1. 姿势 -> 2. 相框贴纸 -> 3. 手写配文 + 快门) */}
      <section className="relative z-20 shrink-0 rounded-t-[28px] border-t border-white/95 bg-[#FFFDF9]/95 px-4 pb-[max(env(safe-area-inset-bottom),14px)] pt-2.5 shadow-[0_-12px_36px_rgba(62,38,28,0.10)] backdrop-blur-xl">
        {/* 3-Step Tabs */}
        <div className="mb-2.5 grid grid-cols-3 gap-1 rounded-2xl border border-[#EADACA] bg-[#F6ECDF] p-1">
          {[
            { id: 'pose' as const, label: '1 · 选姿势' },
            { id: 'frame' as const, label: '2 · 选相框' },
            { id: 'caption' as const, label: '3 · 写寄语' },
          ].map((t) => {
            const active = step === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  cozyAudio.playTap();
                  setStep(t.id);
                }}
                className={`rounded-xl py-1.5 text-[12px] font-semibold transition ${
                  active
                    ? 'bg-white text-[#3E261C] shadow-sm'
                    : 'text-[#7B5443] hover:text-[#3E261C]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Step 1: Live 3D Camera View (Default) / 2D Close-Up + 6 Mood Seals & Captions */}
        {step === 'pose' && (
          <div className="space-y-1.5">
            {live3DSnapshotUrl && !realPhotoDataUrl && (
              <div className="flex items-center justify-between gap-2 px-0.5">
                <span className="text-[11.5px] font-medium text-[#7B5443]">
                  {useLive3DScene ? '已取景当前小屋视角 · 点心情换印章寄语' : '特写立绘模式'}
                </span>
                <div className="inline-flex rounded-full border border-[#EADACA] bg-[#F8EFE3] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      setUseLive3DScene(true);
                    }}
                    className={`rounded-full px-2.5 py-0.5 transition ${
                      useLive3DScene ? 'bg-white text-[#9A5210] shadow-sm' : 'text-[#7B5443]'
                    }`}
                  >
                    小屋实拍
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      setUseLive3DScene(false);
                    }}
                    className={`rounded-full px-2.5 py-0.5 transition ${
                      !useLive3DScene ? 'bg-white text-[#9A5210] shadow-sm' : 'text-[#7B5443]'
                    }`}
                  >
                    插画特写
                  </button>
                </div>
              </div>
            )}

            <div className="hide-scrollbar flex gap-2 overflow-x-auto pb-1">
              {POSE_OPTIONS.map((opt) => {
                const selected = poseMood === opt.mood;
                return (
                  <button
                    key={opt.mood}
                    type="button"
                    onClick={() => {
                      cozyAudio.playTap();
                      bridge.hapticTick('soft');
                      setPoseMood(opt.mood);
                      setCaption(opt.defaultLine(persona.name));
                    }}
                    className={`flex w-[74px] shrink-0 flex-col items-center rounded-2xl border p-1.5 transition active:scale-95 ${
                      selected
                        ? 'border-[#F6A94B] bg-[#FFF4E4] ring-1 ring-[#F6A94B]/50'
                        : 'border-[#EADACA] bg-white hover:border-[#D8B188]'
                    }`}
                  >
                    <img
                      src={getMochiSprite(opt.mood, room.outfit)}
                      alt={opt.label}
                      className="h-11 w-11 object-contain"
                    />
                    <span className="mt-1 text-[11.5px] font-semibold text-[#3E261C]">
                      {opt.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Step 2: 4 Hand-Drawn Frames & Stickers */}
        {step === 'frame' && (
          <div className="grid grid-cols-4 gap-2 pb-1">
            {FRAME_STYLES.map((f) => {
              const selected = frameStyle === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    bridge.hapticTick('soft');
                    setFrameStyle(f.id);
                  }}
                  className={`flex flex-col items-center rounded-2xl border p-2 transition active:scale-95 ${
                    selected
                      ? 'border-[#F6A94B] bg-[#FFF4E4] ring-1 ring-[#F6A94B]/50'
                      : 'border-[#EADACA] bg-white hover:border-[#D8B188]'
                  }`}
                >
                  <span
                    className="h-7 w-10 rounded-lg border shadow-inner"
                    style={{
                      background: `linear-gradient(135deg, ${f.paperTop}, ${f.paperBottom})`,
                      borderColor: f.borderTint,
                    }}
                  />
                  <span className="mt-1.5 text-[11.5px] font-semibold text-[#3E261C]">
                    {f.label}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Step 3: Handwritten Caption Editor */}
        {step === 'caption' && (
          <div className="space-y-2 pb-1">
            <div className="flex items-center gap-2 rounded-2xl border border-[#EAD5BC] bg-white px-3 py-2 focus-within:border-[#F6A94B]">
              <Sparkles className="h-4 w-4 shrink-0 text-[#ED8D2B]" />
              <input
                type="text"
                maxLength={46}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="写一句想留在相纸上的手写小字…"
                className="min-w-0 flex-1 bg-transparent font-hand text-[14.5px] text-[#3E261C] placeholder:text-[#7B5443]/50 focus:outline-none"
              />
              {caption && (
                <button
                  type="button"
                  onClick={() => setCaption('')}
                  aria-label="清空配文"
                  className="text-[#7B5443]/60 hover:text-[#3E261C]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Primary Shutter Save + Copy Moment Caption */}
        <div className="mt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={handleShutterSave}
            disabled={saving}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#F6A94B] to-[#ED8D2B] py-3 text-[14px] font-bold text-white shadow-[0_8px_22px_rgba(237,141,43,0.32)] transition hover:brightness-105 active:scale-[0.98] disabled:opacity-60"
          >
            <Camera className="h-4 w-4" />
            <span>咔嚓定格 · 保存相片</span>
          </button>

          <button
            type="button"
            onClick={handleCopyShareText}
            title="复制分享配文"
            className="inline-flex items-center justify-center gap-1 rounded-2xl border border-[#EADACA] bg-white px-3.5 py-3 text-[13px] font-semibold text-[#5D3C2E] shadow-sm transition hover:border-[#F6A94B] active:scale-[0.98]"
          >
            <Copy className="h-3.5 w-3.5 text-[#D67518]" />
            <span>配文</span>
          </button>

          <button
            type="button"
            onClick={handleShutterSave}
            aria-label="下载相片"
            className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-2xl border border-[#EADACA] bg-white text-[#5D3C2E] shadow-sm transition hover:border-[#F6A94B] active:scale-95"
          >
            <Download className="h-4 w-4 text-[#D67518]" />
          </button>
        </div>
      </section>
    </div>
  );
};
