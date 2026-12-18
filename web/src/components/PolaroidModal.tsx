import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Copy, Download, ImagePlus, RefreshCw, Sparkles, Type, Video, X } from 'lucide-react';
import { cozyAudio } from '../audio';
import type { AppSnapshotDto, RoomTheme } from '../types';
import { getAffinityTier, getMochiSprite, getMoodMeta, mediaUrl } from '../utils';
import { PHOTO_PRESETS } from '../vision';

export interface PolaroidModalProps {
  open: boolean;
  snapshot: AppSnapshotDto;
  onClose: () => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'warn') => void;
}

type QuotePresetKey = 'latest' | 'milestone' | 'mood';
type PolaroidMode = 'studio' | 'cophoto';

const CANVAS_W = 880;
const CANVAS_H = 1140;
const PHOTO_X = 44;
const PHOTO_Y = 44;
const PHOTO_W = 792;
const PHOTO_H = 820;

const GIFT_FALLBACK_FILES: Record<string, string> = {
  retro_console: 'gift_console.png',
  teddy_bear: 'gift_teddy.png',
  lop_bunny: 'gift_bunny.png',
  star_lamp: 'gift_lamp.png',
};

const THEME_LABELS: Record<RoomTheme, string> = {
  sunset: '落日暖阳',
  sakura: '樱花微风',
  starry: '星夜梦境',
  rainy: '微雨窗台',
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
      if (!isDataUrl) {
        imageCache.set(src, img);
      }
      resolve(img);
    };
    img.onerror = () => {
      resolve(null);
    };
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

/**
 * CJK & mixed-Latin aware canvas line wrapper with clean 2-line ellipsis truncation.
 */
function wrapCjkCanvasLines(
  ctx: CanvasRenderingContext2D,
  rawText: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [''];

  // Tokenize so English words stay intact while CJK characters break naturally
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
        // Truncate last allowed line cleanly with ellipsis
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
        // Single token wider than maxWidth
        lines.push(tok);
        current = '';
      }
    }
  }

  if (current.trim()) {
    lines.push(current.trimEnd());
  }

  return lines.slice(0, maxLines);
}

function formatDateDot(d = new Date()): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}.${mm}.${dd}`;
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof window !== 'undefined' && window.MochiNative?.copyToClipboard) {
    try {
      window.MochiNative.copyToClipboard(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document !== 'undefined') {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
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
  const { persona, affect, room, messages, memories, gifts, themes, isNativeAndroid } = snapshot;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);

  const [polaroidMode, setPolaroidMode] = useState<PolaroidMode>('studio');
  const [realPhotoDataUrl, setRealPhotoDataUrl] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
  const [cameraError, setCameraError] = useState<string>('');

  const [preset, setPreset] = useState<QuotePresetKey>('latest');
  const [customCaption, setCustomCaption] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number; gx: number; gy: number }>({
    rx: 0,
    ry: 0,
    gx: 50,
    gy: 30,
  });

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore track cleanup error
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const startCamera = useCallback(
    async (targetFacing: 'user' | 'environment') => {
      stopCamera();
      setCameraError('');
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const msg = '当前浏览器不支持直接调用摄像头，请从相册选一张实景照片或体验一键探店背景～';
        setCameraError(msg);
        onToast('当前环境无摄像头接口，请从相册选一张实景照片 📸', 'warn');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: targetFacing },
          audio: false,
        });
        streamRef.current = stream;
        setCameraActive(true);
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      } catch {
        const msg = '未获摄像头权限或未检测到镜头，请从相册选一张实景照片合拍～';
        setCameraError(msg);
        onToast('无法开启摄像头，可从相册选一张实景照片合拍哦 📸', 'warn');
      }
    },
    [onToast, stopCamera],
  );

  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        videoRef.current.srcObject = streamRef.current;
      }
      void videoRef.current.play().catch(() => {});
    }
  }, [cameraActive]);

  // Ensure camera tracks always stop on modal close, mode switch back to studio, or unmount
  useEffect(() => {
    if (!open || polaroidMode === 'studio') {
      stopCamera();
    }
  }, [open, polaroidMode, stopCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const moodMeta = getMoodMeta(affect.mood);
  const affinityTier = getAffinityTier(affect.affinity);
  const themeTitle = useMemo(() => {
    const found = themes.find((t) => t.id === room.theme);
    return found?.name ?? THEME_LABELS[room.theme] ?? '温暖小屋';
  }, [themes, room.theme]);

  const presetQuotes = useMemo<Record<QuotePresetKey, string>>(() => {
    let latestReply = '';
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' && m.content.trim().length >= 4) {
        latestReply = m.content.replace(/[*_`~#]/g, '').replace(/\s+/g, ' ').trim();
        break;
      }
    }
    if (!latestReply) {
      latestReply = `${persona.userNickname || '你'}今天也辛苦啦，${persona.name}一直在暖灯下等你回来。`;
    }

    const milestoneMem = memories.find((m) => m.status === 'active' && m.type === 'milestone');
    const milestoneQuote = milestoneMem
      ? `初遇至今第 ${room.companionDays} 天 · ${milestoneMem.content.replace(/\s+/g, ' ').trim()}`
      : `从 ${room.metDate || '初遇那天'} 到第 ${room.companionDays} 天，每句心事都被${persona.name}妥帖珍藏。`;

    const moodQuote = `在${themeTitle}的柔光里，${persona.name}正带着「${moodMeta.label}」的心情静静陪着你。`;

    return {
      latest: latestReply,
      milestone: milestoneQuote,
      mood: moodQuote,
    };
  }, [
    messages,
    memories,
    persona.name,
    persona.userNickname,
    room.companionDays,
    room.metDate,
    themeTitle,
    moodMeta.label,
  ]);

  // Reset default quote to freshest conversation when modal opens
  useEffect(() => {
    if (open) {
      setPreset('latest');
      setCustomCaption(presetQuotes.latest);
      setTilt({ rx: 0, ry: 0, gx: 50, gy: 30 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const activeQuote = customCaption.trim() || presetQuotes[preset];
  const isCoPhoto = polaroidMode === 'cophoto' && Boolean(realPhotoDataUrl);

  // Draw High-DPI 880 x 1140 Keepsake Polaroid Card
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const renderPolaroid = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const bgUrl = mediaUrl(`bg_${room.theme}.jpg`);
      const mochiUrl = getMochiSprite(affect.mood, room.outfit);

      const placedGiftEntries = room.placedGifts
        .slice(-2)
        .map((gid) => {
          const dto = gifts.find((g) => g.id === gid);
          const file = dto?.image ?? GIFT_FALLBACK_FILES[gid];
          return file ? { id: gid, url: mediaUrl(file) } : null;
        })
        .filter((item): item is { id: string; url: string } => Boolean(item));

      const [bgImg, realImg, mochiImg, ...giftImgs] = await Promise.all([
        loadCanvasImage(bgUrl),
        isCoPhoto && realPhotoDataUrl ? loadCanvasImage(realPhotoDataUrl) : Promise.resolve(null),
        loadCanvasImage(mochiUrl),
        ...placedGiftEntries.map((g) => loadCanvasImage(g.url)),
      ]);

      if (cancelled) return;

      ctx.save();
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      // 1. Museum-Grade Textured Cream Polaroid Paper (#FCF8F2)
      drawRoundedRectPath(ctx, 0, 0, CANVAS_W, CANVAS_H, 36);
      ctx.clip();

      const paperGrad = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
      paperGrad.addColorStop(0, '#FDF9F3');
      paperGrad.addColorStop(0.55, '#FCF8F2');
      paperGrad.addColorStop(1, '#F5ECE0');
      ctx.fillStyle = paperGrad;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      // Subtle deterministic cotton-paper warm fiber speckles
      for (let i = 0; i < 240; i++) {
        const px = ((i * 173 + 29) % (CANVAS_W - 16)) + 8;
        const py = ((i * 293 + 71) % (CANVAS_H - 16)) + 8;
        const alpha = i % 3 === 0 ? 0.032 : 0.018;
        ctx.fillStyle = i % 2 === 0 ? `rgba(138, 98, 74, ${alpha})` : `rgba(255, 255, 255, ${alpha * 1.4})`;
        ctx.fillRect(px, py, (i % 2) + 1.2, 1.2);
      }

      // 2. Inner Photo Frame (792 x 820 at top)
      ctx.save();
      drawRoundedRectPath(ctx, PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H, 20);
      ctx.clip();

      if (isCoPhoto && realImg && realImg.naturalWidth > 0 && realImg.naturalHeight > 0) {
        // Real Life Co-Photo Mode: Draw user's real photo filling 792 x 820
        const scale = Math.max(PHOTO_W / realImg.naturalWidth, PHOTO_H / realImg.naturalHeight);
        const dw = realImg.naturalWidth * scale;
        const dh = realImg.naturalHeight * scale;
        const dx = PHOTO_X + (PHOTO_W - dw) * 0.5;
        const dy = PHOTO_Y + (PHOTO_H - dh) * 0.5;
        ctx.drawImage(realImg, dx, dy, dw, dh);

        // Subtle Instax edge vignette & soft bottom grounding gradient
        const filmVig = ctx.createRadialGradient(
          PHOTO_X + PHOTO_W * 0.5,
          PHOTO_Y + PHOTO_H * 0.48,
          PHOTO_W * 0.34,
          PHOTO_X + PHOTO_W * 0.5,
          PHOTO_Y + PHOTO_H * 0.5,
          PHOTO_W * 0.82,
        );
        filmVig.addColorStop(0, 'rgba(255, 250, 242, 0)');
        filmVig.addColorStop(0.75, 'rgba(24, 14, 10, 0.08)');
        filmVig.addColorStop(1, 'rgba(18, 10, 7, 0.28)');
        ctx.fillStyle = filmVig;
        ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H);

        const bottomGlow = ctx.createLinearGradient(
          PHOTO_X,
          PHOTO_Y + PHOTO_H - 220,
          PHOTO_X,
          PHOTO_Y + PHOTO_H,
        );
        bottomGlow.addColorStop(0, 'rgba(20, 11, 7, 0)');
        bottomGlow.addColorStop(1, 'rgba(20, 11, 7, 0.24)');
        ctx.fillStyle = bottomGlow;
        ctx.fillRect(PHOTO_X, PHOTO_Y + PHOTO_H - 220, PHOTO_W, 220);

        // Composite Mochi adorably posing in bottom-right corner (width ~ 270px)
        if (mochiImg && mochiImg.naturalWidth > 0 && mochiImg.naturalHeight > 0) {
          const targetSpriteW = 272;
          const maxSpriteH = 296;
          const sRatio = Math.min(
            targetSpriteW / mochiImg.naturalWidth,
            maxSpriteH / mochiImg.naturalHeight,
          );
          const mw = mochiImg.naturalWidth * sRatio;
          const mh = mochiImg.naturalHeight * sRatio;
          const mx = PHOTO_X + PHOTO_W - mw - 18;
          const my = PHOTO_Y + PHOTO_H - mh + 10;

          const haloCx = mx + mw * 0.5;
          const haloCy = my + mh * 0.55;
          const haloGrad = ctx.createRadialGradient(haloCx, haloCy, 16, haloCx, haloCy, 168);
          haloGrad.addColorStop(0, 'rgba(255, 245, 226, 0.26)');
          haloGrad.addColorStop(1, 'rgba(255, 245, 226, 0)');
          ctx.fillStyle = haloGrad;
          ctx.beginPath();
          ctx.arc(haloCx, haloCy, 168, 0, Math.PI * 2);
          ctx.fill();

          ctx.save();
          ctx.shadowColor = 'rgba(20, 10, 6, 0.42)';
          ctx.shadowBlur = 24;
          ctx.shadowOffsetX = -2;
          ctx.shadowOffsetY = 10;
          ctx.drawImage(mochiImg, mx, my, mw, mh);
          ctx.restore();
        }

        // Cute Polaroid Sticker Tag: "✦ 和${persona.name}贴贴合拍"
        const stickerText = `✦ 和${persona.name}贴贴合拍`;
        ctx.save();
        ctx.font = '700 20px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif';
        const stW = ctx.measureText(stickerText).width + 36;
        const stH = 44;
        const stX = PHOTO_X + 24;
        const stY = PHOTO_Y + PHOTO_H - stH - 22;

        ctx.translate(stX + stW / 2, stY + stH / 2);
        ctx.rotate(-0.025);

        ctx.shadowColor = 'rgba(22, 11, 6, 0.26)';
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 5;
        drawRoundedRectPath(ctx, -stW / 2, -stH / 2, stW, stH, 22);
        ctx.fillStyle = 'rgba(255, 251, 245, 0.94)';
        ctx.fill();

        ctx.shadowColor = 'transparent';
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(217, 119, 6, 0.45)';
        ctx.stroke();

        ctx.fillStyle = '#4A2E21';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stickerText, 0, 1);
        ctx.restore();
      } else {
        // Cover-crop room painting
        if (bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
          const scale = Math.max(PHOTO_W / bgImg.naturalWidth, PHOTO_H / bgImg.naturalHeight);
          const dw = bgImg.naturalWidth * scale;
          const dh = bgImg.naturalHeight * scale;
          const dx = PHOTO_X + (PHOTO_W - dw) * 0.5;
          const dy = PHOTO_Y + (PHOTO_H - dh) * 0.56;
          ctx.drawImage(bgImg, dx, dy, dw, dh);
        } else {
          const fallbackBg = ctx.createLinearGradient(PHOTO_X, PHOTO_Y, PHOTO_X, PHOTO_Y + PHOTO_H);
          fallbackBg.addColorStop(0, '#4A2F24');
          fallbackBg.addColorStop(1, '#241611');
          ctx.fillStyle = fallbackBg;
          ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H);
        }

        // Theme-tuned warm golden / twilight atmospheric glaze
        const tintGrad = ctx.createLinearGradient(PHOTO_X, PHOTO_Y, PHOTO_X, PHOTO_Y + PHOTO_H);
        if (room.theme === 'starry') {
          tintGrad.addColorStop(0, 'rgba(30, 27, 75, 0.22)');
          tintGrad.addColorStop(0.65, 'rgba(251, 191, 36, 0.06)');
          tintGrad.addColorStop(1, 'rgba(24, 14, 12, 0.34)');
        } else if (room.theme === 'rainy') {
          tintGrad.addColorStop(0, 'rgba(30, 41, 59, 0.20)');
          tintGrad.addColorStop(0.6, 'rgba(251, 191, 36, 0.08)');
          tintGrad.addColorStop(1, 'rgba(26, 16, 12, 0.32)');
        } else if (room.theme === 'sakura') {
          tintGrad.addColorStop(0, 'rgba(255, 228, 230, 0.14)');
          tintGrad.addColorStop(0.65, 'rgba(253, 186, 116, 0.08)');
          tintGrad.addColorStop(1, 'rgba(39, 21, 16, 0.28)');
        } else {
          tintGrad.addColorStop(0, 'rgba(251, 191, 36, 0.14)');
          tintGrad.addColorStop(0.6, 'rgba(249, 115, 22, 0.06)');
          tintGrad.addColorStop(1, 'rgba(36, 20, 13, 0.30)');
        }
        ctx.fillStyle = tintGrad;
        ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H);

        // Soft radial cinema vignette inside photo
        const vigGrad = ctx.createRadialGradient(
          PHOTO_X + PHOTO_W * 0.5,
          PHOTO_Y + PHOTO_H * 0.52,
          PHOTO_W * 0.26,
          PHOTO_X + PHOTO_W * 0.5,
          PHOTO_Y + PHOTO_H * 0.52,
          PHOTO_W * 0.78,
        );
        vigGrad.addColorStop(0, 'rgba(255, 245, 230, 0)');
        vigGrad.addColorStop(0.7, 'rgba(28, 16, 11, 0.12)');
        vigGrad.addColorStop(1, 'rgba(18, 10, 7, 0.44)');
        ctx.fillStyle = vigGrad;
        ctx.fillRect(PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H);

        // Painted warm bokeh light particles
        for (let p = 0; p < 16; p++) {
          const bx = PHOTO_X + 54 + ((p * 137 + 41) % (PHOTO_W - 108));
          const by = PHOTO_Y + 48 + ((p * 199 + 63) % (PHOTO_H - 210));
          const br = 5 + (p % 5) * 4.2;
          const bGrad = ctx.createRadialGradient(bx, by, 0, bx, by, br * 2.4);
          const warmAlpha = 0.14 + (p % 4) * 0.05;
          bGrad.addColorStop(
            0,
            room.theme === 'sakura' && p % 2 === 1
              ? `rgba(255, 218, 228, ${warmAlpha + 0.12})`
              : `rgba(255, 238, 196, ${warmAlpha + 0.12})`,
          );
          bGrad.addColorStop(1, 'rgba(255, 230, 180, 0)');
          ctx.fillStyle = bGrad;
          ctx.beginPath();
          ctx.arc(bx, by, br * 2.4, 0, Math.PI * 2);
          ctx.fill();
        }

        // Placed Gift Sprite(s) in corner with floor contact shadow
        giftImgs.forEach((gImg, idx) => {
          if (!gImg || gImg.naturalWidth <= 0) return;
          const entry = placedGiftEntries[idx];
          const isRightCorner = idx === 0;
          const boxSize = entry?.id === 'star_lamp' ? 132 : 146;
          const ratio = Math.min(boxSize / gImg.naturalWidth, boxSize / gImg.naturalHeight);
          const gw = gImg.naturalWidth * ratio;
          const gh = gImg.naturalHeight * ratio;

          const gx = isRightCorner
            ? PHOTO_X + PHOTO_W - gw - 42
            : PHOTO_X + 42;
          const gy = PHOTO_Y + PHOTO_H - gh - 46;

          // Gift elliptical contact shadow
          ctx.save();
          const scx = gx + gw * 0.5;
          const scy = gy + gh - 6;
          ctx.translate(scx, scy);
          ctx.scale(1, 0.24);
          const gShadow = ctx.createRadialGradient(0, 0, 4, 0, 0, gw * 0.55);
          gShadow.addColorStop(0, 'rgba(24, 12, 7, 0.44)');
          gShadow.addColorStop(1, 'rgba(24, 12, 7, 0)');
          ctx.fillStyle = gShadow;
          ctx.beginPath();
          ctx.arc(0, 0, gw * 0.55, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          ctx.drawImage(gImg, gx, gy, gw, gh);
        });

        // Soft Elliptical Contact Shadow on the Rug under Mochi
        const rugCx = PHOTO_X + PHOTO_W * 0.5;
        const rugCy = PHOTO_Y + PHOTO_H - 68;
        ctx.save();
        ctx.translate(rugCx, rugCy);
        ctx.scale(1, 0.21);
        const rugShadow = ctx.createRadialGradient(0, 0, 14, 0, 0, 175);
        rugShadow.addColorStop(0, 'rgba(26, 13, 8, 0.50)');
        rugShadow.addColorStop(0.58, 'rgba(26, 13, 8, 0.24)');
        rugShadow.addColorStop(1, 'rgba(26, 13, 8, 0)');
        ctx.fillStyle = rugShadow;
        ctx.beginPath();
        ctx.arc(0, 0, 175, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // Warm Rim Backlight behind Mochi
        const rimGrad = ctx.createRadialGradient(rugCx, rugCy - 190, 20, rugCx, rugCy - 190, 230);
        rimGrad.addColorStop(0, 'rgba(255, 236, 198, 0.30)');
        rimGrad.addColorStop(0.65, 'rgba(253, 186, 116, 0.08)');
        rimGrad.addColorStop(1, 'rgba(253, 186, 116, 0)');
        ctx.fillStyle = rimGrad;
        ctx.beginPath();
        ctx.arc(rugCx, rugCy - 190, 230, 0, Math.PI * 2);
        ctx.fill();

        // Mochi Current Sprite Centered Naturally on the Rug
        if (mochiImg && mochiImg.naturalWidth > 0 && mochiImg.naturalHeight > 0) {
          const maxSpriteW = 436;
          const maxSpriteH = 446;
          const sRatio = Math.min(
            maxSpriteW / mochiImg.naturalWidth,
            maxSpriteH / mochiImg.naturalHeight,
          );
          const mw = mochiImg.naturalWidth * sRatio;
          const mh = mochiImg.naturalHeight * sRatio;
          const mx = rugCx - mw * 0.5;
          const my = rugCy - mh + 16;

          ctx.save();
          ctx.shadowColor = 'rgba(28, 15, 9, 0.34)';
          ctx.shadowBlur = 26;
          ctx.shadowOffsetY = 12;
          ctx.drawImage(mochiImg, mx, my, mw, mh);
          ctx.restore();
        }
      }

      ctx.restore(); // End inner photo clip

      // Recessed Photo Frame Hairline Border
      drawRoundedRectPath(ctx, PHOTO_X, PHOTO_Y, PHOTO_W, PHOTO_H, 20);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(72, 46, 33, 0.14)';
      ctx.stroke();

      // 3. Classic Polaroid Bottom Margin (Editorial Quote + Metadata + Cinnabar Mood Seal Stamp)
      const marginLeft = 54;
      const marginRight = CANVAS_W - 54;

      // Subtle decorative quotation mark
      ctx.font = '700 66px Georgia, "Times New Roman", serif';
      ctx.fillStyle = 'rgba(198, 134, 78, 0.22)';
      ctx.textBaseline = 'top';
      ctx.fillText('“', marginLeft - 8, 882);

      // Editable Warm Quote (max 2 lines, proper CJK wrapping)
      ctx.font = '500 24px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", sans-serif';
      ctx.fillStyle = '#2C1A12';
      ctx.textBaseline = 'top';
      const quoteLines = wrapCjkCanvasLines(ctx, activeQuote, CANVAS_W - 120, 2);
      quoteLines.forEach((line, idx) => {
        ctx.fillText(line, marginLeft + 18, 904 + idx * 42);
      });

      // Editorial Hairline Divider
      ctx.beginPath();
      ctx.moveTo(marginLeft, 1020);
      ctx.lineTo(marginRight, 1020);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(123, 84, 67, 0.16)';
      ctx.stroke();

      // Left Footer: DAY X · WITH PERSONA + Affinity & Theme subline
      ctx.font = '700 21px "JetBrains Mono", "PingFang SC", sans-serif';
      ctx.fillStyle = '#4A2E21';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(`DAY ${room.companionDays} · WITH ${persona.name}`, marginLeft, 1060);

      ctx.font = '500 17px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.fillStyle = '#8C6653';
      ctx.fillText(
        `${affinityTier.full}  ·  ${isCoPhoto ? '实景贴贴合拍' : themeTitle}`,
        marginLeft,
        1092,
      );

      // Right Footer: Formatted Date YYYY.MM.DD + Warm Cinnabar/Amber Mood Seal Stamp
      const stampText = moodMeta.label;
      ctx.font = '700 19px "PingFang SC", "Hiragino Sans GB", sans-serif';
      const stampTextW = ctx.measureText(stampText).width;
      const stampW = stampTextW + 38;
      const stampH = 44;
      const stampX = marginRight - stampW;
      const stampY = 1042;

      // Formatted Date to the left of the seal stamp
      const dateStr = formatDateDot();
      ctx.font = '600 19px "JetBrains Mono", ui-monospace, monospace';
      ctx.fillStyle = '#73503F';
      const dateW = ctx.measureText(dateStr).width;
      ctx.fillText(dateStr, stampX - dateW - 18, 1071);

      // Cinnabar-Amber Mood Seal Stamp
      ctx.save();
      ctx.translate(stampX + stampW / 2, stampY + stampH / 2);
      ctx.rotate(-0.045);

      drawRoundedRectPath(ctx, -stampW / 2, -stampH / 2, stampW, stampH, 11);
      ctx.fillStyle = 'rgba(198, 83, 53, 0.08)';
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#C45134';
      ctx.stroke();

      drawRoundedRectPath(ctx, -stampW / 2 + 4, -stampH / 2 + 4, stampW - 8, stampH - 8, 7);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(196, 81, 52, 0.35)';
      ctx.stroke();

      ctx.font = '700 18px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.fillStyle = '#BC462A';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(stampText, 0, 1);
      ctx.restore();

      // Subtle Outer Card Border Highlight
      drawRoundedRectPath(ctx, 1, 1, CANVAS_W - 2, CANVAS_H - 2, 35);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.stroke();

      ctx.restore();
    };

    void renderPolaroid();
    return () => {
      cancelled = true;
    };
  }, [
    open,
    isCoPhoto,
    realPhotoDataUrl,
    room.theme,
    room.outfit,
    room.placedGifts,
    room.companionDays,
    affect.mood,
    affinityTier.full,
    persona.name,
    gifts,
    themeTitle,
    moodMeta.label,
    activeQuote,
  ]);

  const handleSwitchMode = (nextMode: PolaroidMode) => {
    cozyAudio.playTap();
    if (nextMode === 'studio') {
      stopCamera();
      setCameraError('');
      setPolaroidMode('studio');
      return;
    }
    setPolaroidMode('cophoto');
    if (!realPhotoDataUrl) {
      const sample = PHOTO_PRESETS.find((p) => p.id === 'souffle') ?? PHOTO_PRESETS[0];
      if (sample) {
        setRealPhotoDataUrl(sample.renderCard());
      }
    }
  };

  const handleFlipCamera = () => {
    cozyAudio.playTap();
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    if (cameraActive) {
      void startCamera(nextFacing);
    }
  };

  const handleSnapCameraFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) {
      onToast('镜头画面正在对焦，请稍候再试 📸', 'info');
      return;
    }
    const maxDim = 1080;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.max(64, Math.round(video.videoWidth * scale));
    const h = Math.max(64, Math.round(video.videoHeight * scale));

    const offscreen = document.createElement('canvas');
    offscreen.width = w;
    offscreen.height = h;
    const octx = offscreen.getContext('2d');
    if (!octx) return;

    if (facingMode === 'user') {
      octx.translate(w, 0);
      octx.scale(-1, 1);
    }
    octx.drawImage(video, 0, 0, w, h);
    const dataUrl = offscreen.toDataURL('image/jpeg', 0.9);

    cozyAudio.playChime('sparkle');
    setRealPhotoDataUrl(dataUrl);
    stopCamera();
    onToast(`实景已定格！已与${persona.name}合成拍立得 ✨`, 'success');
  };

  const handleAlbumUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    setCameraError('');
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      if (res) {
        cozyAudio.playChime('sparkle');
        setRealPhotoDataUrl(res);
        onToast(`实景照片已载入，${persona.name}已贴贴入镜 ✨`, 'success');
      }
    };
    reader.onerror = () => {
      onToast('读取相册图片失败，请换一张试试', 'warn');
    };
    reader.readAsDataURL(file);
  };

  const handleSelectSampleBackdrop = (presetId: 'ramen' | 'souffle') => {
    const found = PHOTO_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    stopCamera();
    setCameraError('');
    cozyAudio.playChime('warm');
    setRealPhotoDataUrl(found.renderCard());
    setCustomCaption(found.caption);
  };

  const handleSelectPreset = (key: QuotePresetKey) => {
    cozyAudio.playTap();
    setPreset(key);
    setCustomCaption(presetQuotes[key]);
  };

  const handleDownloadPng = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || saving) return;
    setSaving(true);
    cozyAudio.playChime('sparkle');

    const filename = isCoPhoto
      ? `mochi-cophoto-day${room.companionDays}.png`
      : `mochi-keepsake-day${room.companionDays}.png`;

    const triggerLink = (href: string, revokeAfter = false) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (revokeAfter) {
        window.setTimeout(() => URL.revokeObjectURL(href), 2000);
      }
      setSaving(false);
      onToast(`高清拍立得已保存 (${filename}) ✨`, 'success');
    };

    try {
      canvas.toBlob((blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          triggerLink(url, true);
        } else {
          triggerLink(canvas.toDataURL('image/png'));
        }
      }, 'image/png');
    } catch {
      setSaving(false);
      onToast('当前环境暂无法导出图片，请长按或截图保存 📸', 'warn');
    }
  }, [isCoPhoto, onToast, room.companionDays, saving]);

  const handleCopyShareText = useCallback(async () => {
    const shareCopy = [
      `📸 和${persona.name}相伴的第 ${room.companionDays} 天 ✦ ${moodMeta.emoji}${moodMeta.label}`,
      `「${activeQuote}」`,
      '',
      isCoPhoto
        ? `用灵犀拍立得和${persona.name}拍了一张超可爱的实景贴贴合拍～`
        : `在${themeTitle}的小屋里冲印了一张今日拍立得纪念卡～`,
      '#Mochi麻薯 #AI灵魂伴侣 #治愈系桌宠 #今日份小确幸 #陪伴手账',
    ].join('\n');

    const ok = await copyTextSafe(shareCopy);
    if (ok) {
      cozyAudio.playChime('warm');
      onToast('小红书分享文案已复制，快去晒出拍立得吧 📸', 'success');
    } else {
      onToast('复制失败，请手动选中复制文案', 'warn');
    }
  }, [activeQuote, isCoPhoto, moodMeta.emoji, moodMeta.label, onToast, persona.name, room.companionDays, themeTitle]);

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;
    setTilt({
      rx: (0.5 - ny) * 9,
      ry: (nx - 0.5) * 9,
      gx: nx * 100,
      gy: ny * 100,
    });
  };

  const handlePointerLeave = () => {
    setTilt({ rx: 0, ry: 0, gx: 50, gy: 30 });
  };

  if (!open) return null;

  const topSafeClass = isNativeAndroid ? 'pt-[max(env(safe-area-inset-top),24px)]' : 'pt-3.5';

  const presets: { key: QuotePresetKey; label: string }[] = [
    { key: 'latest', label: '最新对话' },
    { key: 'milestone', label: '初遇纪念' },
    { key: 'mood', label: '今日心情' },
  ];

  return (
    <div className="animate-fade-in absolute inset-0 z-50 flex flex-col justify-between overflow-hidden bg-[#160e0a]/85 backdrop-blur-xl">
      {/* Top Bar */}
      <header className={`flex shrink-0 items-center justify-between px-4 pb-1.5 ${topSafeClass}`}>
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full border border-amber-200/30 bg-amber-300/15 text-amber-200">
            <Camera className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-[15.5px] font-semibold text-cream-50">灵犀拍立得纪念馆</h2>
            <p className="text-[10.5px] text-cream-200/65">
              880×1140 高清馆藏级相纸 · 实时定制寄语
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            cozyAudio.playTap();
            stopCamera();
            onClose();
          }}
          aria-label="关闭拍立得纪念卡"
          className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-white/10 text-cream-100 transition hover:bg-white/20 active:scale-90"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {/* 2-Segment Mode Pill: 小屋画室 | 实景合拍 (相机/相册) */}
      <div className="shrink-0 px-4 pb-1">
        <div className="mx-auto grid max-w-[330px] grid-cols-2 gap-1 rounded-full border border-white/15 bg-white/10 p-1 backdrop-blur-md">
          <button
            type="button"
            onClick={() => handleSwitchMode('studio')}
            className={`rounded-full py-1.5 text-[11.5px] font-semibold transition ${
              polaroidMode === 'studio'
                ? 'bg-cream-50 text-cocoa-900 shadow-sm'
                : 'text-cream-100/80 hover:text-cream-50'
            }`}
          >
            小屋画室
          </button>
          <button
            type="button"
            onClick={() => handleSwitchMode('cophoto')}
            className={`rounded-full py-1.5 text-[11.5px] font-semibold transition ${
              polaroidMode === 'cophoto'
                ? 'bg-amber-300 text-cocoa-900 shadow-sm'
                : 'text-cream-100/80 hover:text-cream-50'
            }`}
          >
            实景合拍 (相机/相册)
          </button>
        </div>

        {/* Compact Co-Photo Controls when in 实景合拍 */}
        {polaroidMode === 'cophoto' && (
          <div className="mx-auto mt-2 max-w-[356px] space-y-1.5">
            <input
              ref={albumInputRef}
              type="file"
              accept="image/*"
              hidden
              onChange={handleAlbumUpload}
            />

            {!cameraActive ? (
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    void startCamera(facingMode);
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-300/50 bg-amber-300/20 px-2.5 py-1 text-[11px] font-semibold text-amber-100 transition hover:bg-amber-300/30 active:scale-95"
                >
                  <Video className="h-3 w-3 text-amber-200" />
                  <span>开启真机摄像头</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    albumInputRef.current?.click();
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-cream-50 transition hover:bg-white/20 active:scale-95"
                >
                  <ImagePlus className="h-3 w-3 text-amber-200" />
                  <span>从相册选一张实景照片</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSnapCameraFrame}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-300 px-3 py-1 text-[11.5px] font-bold text-cocoa-900 shadow-md transition hover:brightness-105 active:scale-95"
                >
                  <span>📸 定格抓拍</span>
                </button>
                <button
                  type="button"
                  onClick={handleFlipCamera}
                  className="inline-flex items-center gap-1 rounded-full border border-white/20 bg-white/15 px-2.5 py-1 text-[11px] font-semibold text-cream-50 transition hover:bg-white/25 active:scale-95"
                >
                  <RefreshCw className="h-3 w-3 text-amber-200" />
                  <span>翻转镜头</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    cozyAudio.playTap();
                    stopCamera();
                  }}
                  className="rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] text-cream-200/80 hover:bg-white/20"
                >
                  取消
                </button>
              </div>
            )}

            {/* 1-Click Sample Real-Scene Backdrops */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span className="text-[10px] text-cream-200/60">一键实景体验：</span>
              <button
                type="button"
                onClick={() => handleSelectSampleBackdrop('ramen')}
                className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-cream-100 transition hover:border-amber-300/50 hover:bg-white/15 active:scale-95"
              >
                🍜 豚骨拉面探店
              </button>
              <button
                type="button"
                onClick={() => handleSelectSampleBackdrop('souffle')}
                className="rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[10.5px] font-medium text-cream-100 transition hover:border-amber-300/50 hover:bg-white/15 active:scale-95"
              >
                🍓 草莓舒芙蕾
              </button>
            </div>

            {cameraError && (
              <p className="text-center text-[10.5px] text-amber-200/90">{cameraError}</p>
            )}
          </div>
        )}
      </div>

      {/* Center Live High-DPI Polaroid Preview with Tactile 3D Tilt */}
      <div className="hide-scrollbar flex flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-1.5">
        <div
          onPointerMove={handlePointerMove}
          onPointerLeave={handlePointerLeave}
          className={`relative w-full transition-transform duration-200 ease-out ${
            polaroidMode === 'cophoto' ? 'max-w-[244px]' : 'max-w-[272px]'
          }`}
          style={{
            transform: `perspective(900px) rotateX(${tilt.rx.toFixed(2)}deg) rotateY(${tilt.ry.toFixed(2)}deg)`,
          }}
        >
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            className="block h-auto w-full rounded-[18px] shadow-[0_26px_65px_rgba(8,4,2,0.68),0_2px_10px_rgba(255,235,205,0.12)]"
          />

          {/* Live Camera Viewfinder Overlay inside Polaroid Photo Window */}
          {polaroidMode === 'cophoto' && (
            <div
              className={` absolute left-[5%] top-[3.86%] h-[71.93%] w-[90%] overflow-hidden rounded-[10px] bg-black ${
                cameraActive ? 'block' : 'hidden'
              }`}
            >
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`h-full w-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
              />
              <span className="pointer-events-none absolute bottom-2.5 left-2.5 rounded-full border border-amber-400/50 bg-[#FFFCF7]/95 px-2 py-0.5 text-[9.5px] font-bold text-cocoa-900 shadow">
                ✦ 和{persona.name}贴贴合拍
              </span>
              <img
                src={getMochiSprite(affect.mood, room.outfit)}
                alt={persona.name}
                className="pointer-events-none absolute -bottom-1 right-1.5 w-[34%] object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.45)]"
              />
            </div>
          )}

          {/* Subtle Dynamic Specular Sheen Overlay */}
          <div
            className="pointer-events-none absolute inset-0 rounded-[18px] transition-opacity duration-300"
            style={{
              background: `radial-gradient(circle at ${tilt.gx}% ${tilt.gy}%, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 60%)`,
            }}
          />
        </div>
      </div>

      {/* Bottom Customization & Share Sheet */}
      <section className="animate-sheet-up shrink-0 rounded-t-[28px] border-t border-white/90 bg-gradient-to-b from-[#FFFDF9] to-[#F7EFE4] px-4 pb-[max(env(safe-area-inset-bottom),18px)] pt-3.5 text-cocoa-900 shadow-[0_-16px_44px_rgba(12,6,3,0.45)]">
        {/* 3 Quick Quote-Preset Pills */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {presets.map((item) => {
              const active = preset === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleSelectPreset(item.key)}
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11.5px] font-semibold transition active:scale-95 ${
                    active
                      ? 'border-cocoa-800 bg-cocoa-800 text-cream-50 shadow-sm'
                      : 'border-amber-900/15 bg-white/90 text-cocoa-700 hover:border-amber-400'
                  }`}
                >
                  {active && <Sparkles className="h-2.5 w-2.5 text-amber-300" />}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <span className="font-mono text-[10.5px] text-cocoa-600/65">
            {Array.from(customCaption).length}/56
          </span>
        </div>

        {/* 1-Line Custom Caption Input */}
        <div className="mt-2.5 flex items-center gap-2 rounded-2xl border border-amber-900/15 bg-white px-3 py-2 shadow-[inset_0_1px_2px_rgba(62,38,28,0.04)] focus-within:border-amber-500/70">
          <Type className="h-3.5 w-3.5 shrink-0 text-amber-700/70" />
          <input
            type="text"
            value={customCaption}
            maxLength={56}
            onChange={(e) => setCustomCaption(e.target.value)}
            placeholder="写下想印在拍立得相纸上的纪念寄语…"
            className="w-full bg-transparent text-[12.5px] font-medium text-cocoa-800 placeholder:text-cocoa-600/45 focus:outline-none"
          />
          {customCaption && (
            <button
              type="button"
              onClick={() => setCustomCaption('')}
              aria-label="清空自定义寄语"
              className="text-cocoa-600/50 hover:text-cocoa-800"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Action Buttons */}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={saving}
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl bg-gradient-to-r from-[#3A2218] via-[#4D2E20] to-[#3A2218] py-3 text-[13px] font-semibold text-cream-50 shadow-[0_8px_20px_rgba(42,24,16,0.28)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
          >
            <Download className="h-4 w-4 text-amber-300" />
            <span>保存高清拍立得 PNG</span>
          </button>

          <button
            type="button"
            onClick={handleCopyShareText}
            className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-amber-900/20 bg-white/95 py-3 text-[13px] font-semibold text-cocoa-800 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)] transition hover:border-amber-400 hover:bg-amber-50/50 active:scale-[0.98]"
          >
            <Copy className="h-3.5 w-3.5 text-amber-700" />
            <span>复制小红书分享文案</span>
          </button>
        </div>
      </section>
    </div>
  );
};
