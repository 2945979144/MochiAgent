import * as THREE from 'three';
import type { Mochi3DFaceExpression } from './roomContract';

export interface MochiFaceUpdateInput {
  dt: number;
  elapsed: number;
  expression: Mochi3DFaceExpression;
  isSpeaking: boolean;
  speechAudioLevel?: number;
}

export interface MochiMorphWeights {
  mouthOpen: number;
  cheekPuff: number;
  earDroop: number;
}

// Canonical v2.1 Paimon Golden Kawaii Proportions (1024x1024, flipY = false: y=0 forehead -> y=1024 chin)
const CANVAS_SIZE = 1024;

const EYE_L_X = 306;
const EYE_R_X = 718;
const EYE_Y = 536;
const EYE_RX = 140;
const EYE_RY = 150;

const NOSE_X = 512;
const NOSE_Y = 668;

const BLUSH_L_X = 205;
const BLUSH_R_X = 819;
const BLUSH_Y = 688;

const MOUTH_X = 512;
const MOUTH_Y = 768;

const LASH_ESPRESSO = '#3B1C14';
const LASH_BURGUNDY = '#6E3126';
const BROW_CHESTNUT = '#7A4936';
const LINE_COCOA = '#562E21';

function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  fill = '#FFFFFF',
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = fill;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const ang = (i * Math.PI) / 4 - Math.PI / 2;
    const px = Math.cos(ang) * r;
    const py = Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.quadraticCurveTo(0, 0, px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Fills the full 1024x1024 face canvas with luminous warm porcelain anime skin (#FFF0E2 -> #FFE5D0)
 * plus a delicate 2-tone anime nose dot & pearl highlight at (512, 668).
 */
function drawPorcelainFaceSkinBase(
  ctx: CanvasRenderingContext2D,
  softOuterFeather: boolean,
): void {
  ctx.save();

  if (softOuterFeather) {
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    const maskGrad = ctx.createRadialGradient(512, 536, 350, 512, 536, 510);
    maskGrad.addColorStop(0, 'rgba(255, 240, 226, 1)');
    maskGrad.addColorStop(0.84, 'rgba(255, 234, 216, 1)');
    maskGrad.addColorStop(1, 'rgba(255, 232, 212, 0)');
    ctx.fillStyle = maskGrad;
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  } else {
    const skinGrad = ctx.createLinearGradient(0, 80, 0, CANVAS_SIZE);
    skinGrad.addColorStop(0.0, '#FFF3E7');
    skinGrad.addColorStop(0.5, '#FFF0E2');
    skinGrad.addColorStop(0.8, '#FFEAD7');
    skinGrad.addColorStop(1.0, '#FFE4CE');
    ctx.fillStyle = skinGrad;
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    const foreheadGlow = ctx.createRadialGradient(512, 330, 30, 512, 370, 380);
    foreheadGlow.addColorStop(0, 'rgba(255, 252, 248, 0.42)');
    foreheadGlow.addColorStop(1, 'rgba(255, 245, 236, 0)');
    ctx.fillStyle = foreheadGlow;
    ctx.fillRect(0, 0, CANVAS_SIZE, 780);
  }

  // Delicate Paimon-style 2-tone anime nose dot + pearl catchlight at (512, 668)
  ctx.fillStyle = 'rgba(196, 120, 96, 0.56)';
  ctx.beginPath();
  ctx.ellipse(NOSE_X + 2.5, NOSE_Y + 2, 4.2, 6.6, 0.14, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 253, 250, 0.92)';
  ctx.beginPath();
  ctx.ellipse(NOSE_X - 3.5, NOSE_Y - 4.5, 3.8, 5.6, -0.15, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawAirbrushCheekBlush(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  alpha: number,
  withDiagonalLines = false,
  glossAlpha = 0,
): void {
  if (alpha <= 0.01) return;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0.06, 0, 0, 1.0);
  grad.addColorStop(0, `rgba(255, 122, 136, ${alpha})`);
  grad.addColorStop(0.54, `rgba(255, 142, 152, ${alpha * 0.56})`);
  grad.addColorStop(1.0, 'rgba(255, 158, 166, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (withDiagonalLines) {
    ctx.save();
    ctx.strokeStyle = 'rgba(228, 92, 118, 0.65)';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    for (let i = -1.5; i <= 1.5; i += 1) {
      const ox = cx + i * 24;
      ctx.beginPath();
      ctx.moveTo(ox + 9, cy - 16);
      ctx.lineTo(ox - 9, cy + 17);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (glossAlpha > 0.01) {
    ctx.save();
    ctx.fillStyle = `rgba(255, 252, 249, ${glossAlpha})`;
    const dir = cx < 512 ? -1 : 1;
    ctx.beginPath();
    ctx.ellipse(cx + dir * 20, cy - 10, 11.5, 6.4, dir * -0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawAnimeEyebrow(
  ctx: CanvasRenderingContext2D,
  cx: number,
  isRightSide: boolean,
  expression: Mochi3DFaceExpression,
  blinkAmount: number,
): void {
  const dir = isRightSide ? 1 : -1;
  const blinkDrop = blinkAmount * 9;
  ctx.save();
  ctx.strokeStyle = BROW_CHESTNUT;
  ctx.lineWidth = 6.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Slender anime eyebrows positioned at y ~ 358..388
  const baseY = 370 + blinkDrop;

  switch (expression) {
    case 'happy': {
      ctx.beginPath();
      ctx.moveTo(cx - 72, baseY + 2);
      ctx.quadraticCurveTo(cx, baseY - 26, cx + 72, baseY + 2);
      ctx.stroke();
      break;
    }

    case 'angry_puff': {
      ctx.lineWidth = 9.0;
      ctx.strokeStyle = '#633524';
      const innerX = cx - dir * 82;
      const outerX = cx + dir * 80;
      ctx.beginPath();
      ctx.moveTo(outerX, baseY - 16);
      ctx.quadraticCurveTo(cx, baseY + 6, innerX, baseY + 42);
      ctx.stroke();
      break;
    }

    case 'crying': {
      ctx.lineWidth = 7.8;
      const innerX = cx - dir * 74;
      const outerX = cx + dir * 76;
      ctx.beginPath();
      ctx.moveTo(outerX, baseY + 24);
      ctx.quadraticCurveTo(cx, baseY + 6, innerX, baseY - 20);
      ctx.stroke();
      break;
    }

    case 'shy': {
      const innerX = cx - dir * 70;
      const outerX = cx + dir * 72;
      ctx.beginPath();
      ctx.moveTo(outerX, baseY + 14);
      ctx.quadraticCurveTo(cx, baseY - 6, innerX, baseY - 12);
      ctx.stroke();
      break;
    }

    case 'thinking': {
      const lift = isRightSide ? -18 : 4;
      ctx.beginPath();
      ctx.moveTo(cx - 70, baseY + lift + 8);
      ctx.quadraticCurveTo(cx, baseY + lift - 16, cx + 70, baseY + lift + 6);
      ctx.stroke();
      break;
    }

    case 'sleepy': {
      ctx.lineWidth = 6.4;
      ctx.beginPath();
      ctx.moveTo(cx - 66, baseY + 16);
      ctx.quadraticCurveTo(cx, baseY + 4, cx + 66, baseY + 16);
      ctx.stroke();
      break;
    }

    case 'neutral':
    default: {
      ctx.beginPath();
      ctx.moveTo(cx - 70, baseY + 8);
      ctx.quadraticCurveTo(cx, baseY - 14, cx + 70, baseY + 8);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

function drawClosedSleepingOrBlinkLash(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRightSide: boolean,
  isSleepy: boolean,
): void {
  const dir = isRightSide ? 1 : -1;
  const yCenter = cy + (isSleepy ? 34 : 26);
  const archDepth = isSleepy ? 54 : 44;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft warm upper-eyelid crease hint
  ctx.strokeStyle = 'rgba(186, 128, 112, 0.34)';
  ctx.lineWidth = 5.4;
  ctx.beginPath();
  ctx.moveTo(cx - 84, yCenter - 36);
  ctx.quadraticCurveTo(cx, yCenter - 8, cx + 84, yCenter - 36);
  ctx.stroke();

  // Main peaceful downward-curved closed eyelash (`︶`) scaled to rx=140
  const lashGrad = ctx.createLinearGradient(cx - dir * 108, yCenter, cx + dir * 126, yCenter);
  lashGrad.addColorStop(0, LASH_ESPRESSO);
  lashGrad.addColorStop(0.75, LASH_ESPRESSO);
  lashGrad.addColorStop(1, LASH_BURGUNDY);

  ctx.strokeStyle = lashGrad;
  ctx.lineWidth = 17.5;
  ctx.beginPath();
  ctx.moveTo(cx - 108, yCenter - 10);
  ctx.quadraticCurveTo(cx, yCenter + archDepth, cx + 108, yCenter - 10);
  ctx.stroke();

  // Cute outer eyelash flicks
  ctx.lineWidth = 10.8;
  ctx.beginPath();
  ctx.moveTo(cx + dir * 98, yCenter - 4);
  ctx.lineTo(cx + dir * 132, yCenter + 10);
  ctx.moveTo(cx + dir * 68, yCenter + 15);
  ctx.lineTo(cx + dir * 90, yCenter + 36);
  ctx.stroke();

  ctx.restore();
}

function drawHappyArchedEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRightSide: boolean,
): void {
  const dir = isRightSide ? 1 : -1;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const lashGrad = ctx.createLinearGradient(cx - dir * 110, cy, cx + dir * 132, cy);
  lashGrad.addColorStop(0, LASH_ESPRESSO);
  lashGrad.addColorStop(0.72, LASH_ESPRESSO);
  lashGrad.addColorStop(1, LASH_BURGUNDY);

  // Joyful upward-arched crescent anime eye (`^`) scaled to rx=140, ry=150
  ctx.strokeStyle = lashGrad;
  ctx.lineWidth = 20.0;
  ctx.beginPath();
  ctx.moveTo(cx - 108, cy + 36);
  ctx.quadraticCurveTo(cx, cy - 76, cx + 108, cy + 36);
  ctx.stroke();

  // Outer cheerful wing flicks
  ctx.lineWidth = 11.2;
  ctx.beginPath();
  ctx.moveTo(cx + dir * 100, cy + 28);
  ctx.lineTo(cx + dir * 134, cy + 8);
  ctx.moveTo(cx + dir * 82, cy + 10);
  ctx.lineTo(cx + dir * 112, cy - 13);
  ctx.stroke();

  // Subtle double-eyelid crease above happy arch
  ctx.strokeStyle = 'rgba(138, 82, 64, 0.44)';
  ctx.lineWidth = 5.2;
  ctx.beginPath();
  ctx.moveTo(cx - 74, cy - 38);
  ctx.quadraticCurveTo(cx, cy - 106, cx + 74, cy - 38);
  ctx.stroke();

  ctx.restore();
}

interface JewelEyeOptions {
  blinkAmount: number; // 0 (wide open) .. 1 (fully closed)
  angryTilt: number; // 0 .. 1
  isCrying: boolean;
  gazeX: number;
  gazeY: number;
  elapsed: number;
}

/**
 * Masterpiece v2.1 Paimon-Style Soulful Honey-Amber Jewel Eye (rx=140, ry=150 at y=536).
 */
function drawOpenAnimeJewelEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRightSide: boolean,
  opts: JewelEyeOptions,
): void {
  const { blinkAmount, angryTilt, isCrying, gazeX, gazeY, elapsed } = opts;

  if (blinkAmount >= 0.88) {
    drawClosedSleepingOrBlinkLash(ctx, cx, cy, isRightSide, false);
    return;
  }

  const dir = isRightSide ? 1 : -1;
  const closeNorm = blinkAmount / 0.88;
  const upperArchPeakY = THREE.MathUtils.lerp(cy - EYE_RY * 0.97, cy + 48, closeNorm);
  const upperCornerInnerY =
    THREE.MathUtils.lerp(cy + 14, cy + 44, closeNorm) + angryTilt * 56;
  const upperCornerOuterY =
    THREE.MathUtils.lerp(cy + 8, cy + 40, closeNorm) - angryTilt * 12;
  const lowerArchPeakY = THREE.MathUtils.lerp(cy + EYE_RY * 0.87, cy + 62, closeNorm * 0.65);

  const innerX = cx - dir * EYE_RX;
  const outerX = cx + dir * EYE_RX;
  const leftX = cx - EYE_RX;
  const rightX = cx + EYE_RX;
  const leftCornerY = isRightSide ? upperCornerInnerY : upperCornerOuterY;
  const rightCornerY = isRightSide ? upperCornerOuterY : upperCornerInnerY;
  const ctrlTopX = cx + dir * (angryTilt * 24);

  const defineEyeAperturePath = () => {
    ctx.beginPath();
    ctx.moveTo(leftX, leftCornerY);
    ctx.quadraticCurveTo(ctrlTopX, upperArchPeakY - 50 * (1 - closeNorm), rightX, rightCornerY);
    ctx.quadraticCurveTo(
      rightX - 14,
      lowerArchPeakY + 18 * (1 - closeNorm),
      cx,
      lowerArchPeakY,
    );
    ctx.quadraticCurveTo(
      leftX + 14,
      lowerArchPeakY + 18 * (1 - closeNorm),
      leftX,
      leftCornerY,
    );
    ctx.closePath();
  };

  ctx.save();
  defineEyeAperturePath();
  ctx.clip();

  // 1. Pure Luminous Sclera
  ctx.fillStyle = '#FFFDFC';
  ctx.fillRect(cx - EYE_RX - 24, cy - EYE_RY - 36, (EYE_RX + 24) * 2, (EYE_RY + 36) * 2);

  // 2. Multi-Layered Honey-Amber Jewel Iris (scaled 1.32x to fill lush rx=140, ry=150 aperture)
  const wobbleX = isCrying ? Math.sin(elapsed * 11.5 + (isRightSide ? 1.1 : 0)) * 3.0 : 0;
  const wobbleY = isCrying ? Math.cos(elapsed * 13.0) * 2.5 : 0;
  const irisX = cx + gazeX + wobbleX;
  const irisY = cy + 8 + gazeY + wobbleY;
  const irisRx = 101;
  const irisRy = 126;

  // 2a. Rich Outer Limbal Ring
  ctx.fillStyle = '#4B2217';
  ctx.beginPath();
  ctx.ellipse(irisX, irisY, irisRx, irisRy, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2b. Luminous 4-Stop Honey-Amber Jewel Gradient
  const irisGrad = ctx.createLinearGradient(irisX, irisY - irisRy, irisX, irisY + irisRy);
  irisGrad.addColorStop(0.0, '#492015');
  irisGrad.addColorStop(0.36, '#9B4F2B');
  irisGrad.addColorStop(0.72, '#EC9D4B');
  irisGrad.addColorStop(1.0, '#FFE79E');
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.ellipse(irisX, irisY, irisRx - 7, irisRy - 7, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2c. Radiant Bottom Champagne-Gold Crescent Glow Inside Iris
  const rimGlow = ctx.createRadialGradient(
    irisX,
    irisY + 56,
    8,
    irisX,
    irisY + 46,
    88,
  );
  rimGlow.addColorStop(0, 'rgba(255, 246, 196, 0.9)');
  rimGlow.addColorStop(0.6, 'rgba(255, 214, 122, 0.36)');
  rimGlow.addColorStop(1, 'rgba(255, 190, 90, 0)');
  ctx.fillStyle = rimGlow;
  ctx.beginPath();
  ctx.ellipse(irisX, irisY, irisRx - 9, irisRy - 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2d. Delicate Radial Crystalline Jewel Facet Spokes
  ctx.save();
  ctx.translate(irisX, irisY + 5);
  ctx.strokeStyle = 'rgba(255, 238, 178, 0.36)';
  ctx.lineWidth = 3.8;
  ctx.lineCap = 'round';
  for (let s = 0; s < 16; s++) {
    const ang = (s / 15) * Math.PI * 0.96 + Math.PI * 0.02;
    const x0 = Math.cos(ang) * 45;
    const y0 = Math.sin(ang) * 56;
    const x1 = Math.cos(ang) * 83;
    const y1 = Math.sin(ang) * 104;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();

  // 2e. Golden Pupil Corona Halo + Deep Warm-Espresso Pupil
  ctx.strokeStyle = 'rgba(255, 226, 148, 0.54)';
  ctx.lineWidth = 6.8;
  ctx.beginPath();
  ctx.ellipse(irisX, irisY + 3, 45, 60, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#33150E';
  ctx.beginPath();
  ctx.ellipse(irisX, irisY + 3, 40, 54, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2f. Soft Upper-Iris Velvet Hood Vignette
  const upperHood = ctx.createLinearGradient(irisX, irisY - irisRy, irisX, irisY + 10);
  upperHood.addColorStop(0, 'rgba(48, 18, 14, 0.56)');
  upperHood.addColorStop(0.65, 'rgba(68, 28, 20, 0.22)');
  upperHood.addColorStop(1, 'rgba(68, 28, 20, 0)');
  ctx.fillStyle = upperHood;
  ctx.beginPath();
  ctx.ellipse(irisX, irisY, irisRx - 6, irisRy - 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // 3. Soft Top-Lid Anime Drop Shadow Across Sclera & Upper Iris
  const topShadowY = Math.min(leftCornerY, rightCornerY, upperArchPeakY) - 14;
  const lidShadow = ctx.createLinearGradient(cx, topShadowY, cx, topShadowY + 82);
  lidShadow.addColorStop(0, 'rgba(182, 134, 152, 0.52)');
  lidShadow.addColorStop(1, 'rgba(182, 134, 152, 0)');
  ctx.fillStyle = lidShadow;
  ctx.fillRect(cx - EYE_RX - 14, topShadowY, (EYE_RX + 14) * 2, 86);

  // 4. Signature Paimon Starlight & Gloss Catchlights
  // Big upper-left glossy white oval
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.ellipse(irisX - 37, irisY - 45, 31, 21, -0.38, 0, Math.PI * 2);
  ctx.fill();

  // Crisp secondary satellite droplet dot
  ctx.beginPath();
  ctx.arc(irisX - 51, irisY - 10, 9.0, 0, Math.PI * 2);
  ctx.fill();

  // 4-point twinkling white star (`✦`) on opposite upper rim
  const starScale = isCrying ? 1.12 + Math.sin(elapsed * 14) * 0.12 : 1.0;
  drawFourPointStar(ctx, irisX + 42, irisY - 29, 22.5 * starScale, 5.8 * starScale, '#FFFFFF');

  // Lower translucent cream-gold crescent bounce highlight
  ctx.strokeStyle = 'rgba(255, 252, 235, 0.74)';
  ctx.lineWidth = 8.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(irisX, irisY + 16, 72, Math.PI * 0.24, Math.PI * 0.76);
  ctx.stroke();

  // 5. Pooled Glistening Sky-Blue Tear Meniscus When Crying
  if (isCrying) {
    const tearGrad = ctx.createLinearGradient(cx, lowerArchPeakY - 50, cx, lowerArchPeakY + 10);
    tearGrad.addColorStop(0, 'rgba(165, 232, 255, 0.28)');
    tearGrad.addColorStop(1, 'rgba(138, 220, 255, 0.92)');
    ctx.fillStyle = tearGrad;
    ctx.beginPath();
    ctx.ellipse(cx, lowerArchPeakY - 10, EYE_RX * 0.93, 36, 0, Math.PI, Math.PI * 2);
    ctx.ellipse(cx, lowerArchPeakY - 10, EYE_RX * 0.93, 32, 0, 0, Math.PI);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.lineWidth = 5.2;
    ctx.beginPath();
    ctx.moveTo(cx - 86, lowerArchPeakY - 26);
    ctx.quadraticCurveTo(cx, lowerArchPeakY - 16 + wobbleY, cx + 86, lowerArchPeakY - 26);
    ctx.stroke();
  }

  ctx.restore(); // End eye aperture clip

  // 6. Sculpted Dark-Cocoa & Warm-Burgundy Upper Eyelash + Kawaii Wing Flicks
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const lashGrad = ctx.createLinearGradient(innerX, cy, outerX + dir * 40, cy);
  lashGrad.addColorStop(0, LASH_ESPRESSO);
  lashGrad.addColorStop(0.7, LASH_ESPRESSO);
  lashGrad.addColorStop(1, LASH_BURGUNDY);

  ctx.fillStyle = lashGrad;
  ctx.beginPath();
  ctx.moveTo(leftX - 5, leftCornerY + 5);
  ctx.quadraticCurveTo(
    ctrlTopX,
    upperArchPeakY - 70 * (1 - closeNorm * 0.55),
    rightX + 5,
    rightCornerY + 5,
  );
  ctx.quadraticCurveTo(
    ctrlTopX,
    upperArchPeakY - 32 * (1 - closeNorm * 0.55),
    leftX - 5,
    leftCornerY + 5,
  );
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = lashGrad;
  ctx.lineWidth = 13.5;
  ctx.beginPath();
  ctx.moveTo(leftX - 3, leftCornerY + 3);
  ctx.quadraticCurveTo(
    ctrlTopX,
    upperArchPeakY - 50 * (1 - closeNorm),
    rightX + 3,
    rightCornerY + 3,
  );
  ctx.stroke();

  // Outer sculpted eyelash wing flicks
  const outerCornerY = isRightSide ? rightCornerY : leftCornerY;
  ctx.lineWidth = 11.2;
  ctx.beginPath();
  ctx.moveTo(outerX - dir * 8, outerCornerY - 5);
  ctx.lineTo(outerX + dir * 30, outerCornerY - 18);
  ctx.moveTo(outerX - dir * 24, outerCornerY - 28);
  ctx.lineTo(outerX + dir * 13, outerCornerY - 46);
  ctx.stroke();

  // Delicate bottom-outer lower lash line
  ctx.strokeStyle = 'rgba(112, 62, 46, 0.54)';
  ctx.lineWidth = 5.4;
  ctx.beginPath();
  if (isRightSide) {
    ctx.moveTo(cx + 16, lowerArchPeakY + 3);
    ctx.quadraticCurveTo(cx + 76, lowerArchPeakY - 3, cx + 116, lowerArchPeakY - 24);
  } else {
    ctx.moveTo(cx - 116, lowerArchPeakY - 24);
    ctx.quadraticCurveTo(cx - 76, lowerArchPeakY - 3, cx - 16, lowerArchPeakY + 3);
  }
  ctx.stroke();

  // Delicate upper eyelid fold line (`双眼皮细线`)
  if (closeNorm < 0.72) {
    ctx.strokeStyle = 'rgba(136, 78, 60, 0.5)';
    ctx.lineWidth = 4.5;
    const foldLift = 30 * (1 - closeNorm * 0.5);
    ctx.beginPath();
    ctx.moveTo(leftX + 24, leftCornerY - foldLift * 0.55);
    ctx.quadraticCurveTo(
      ctrlTopX,
      upperArchPeakY - 50 * (1 - closeNorm) - foldLift,
      rightX - 24,
      rightCornerY - foldLift * 0.55,
    );
    ctx.stroke();
  }

  ctx.restore();
}

function drawCryingCheekTearStreams(ctx: CanvasRenderingContext2D, elapsed: number): void {
  const sides: { cx: number; dir: number; offset: number }[] = [
    { cx: EYE_L_X, dir: -1, offset: 0 },
    { cx: EYE_R_X, dir: 1, offset: 0.32 },
  ];

  for (const s of sides) {
    for (let d = 0; d < 2; d++) {
      const phase = ((elapsed * 0.82 + d * 0.5 + s.offset) % 1 + 1) % 1;
      const startX = s.cx + s.dir * 46;
      const startY = EYE_Y + 124;
      const dropX = startX + s.dir * (phase * 20);
      const dropY = startY + phase * 185;
      const alpha = Math.sin(phase * Math.PI) * 0.92;
      const r = 13.5 + (1 - phase) * 4.2;

      ctx.save();
      ctx.strokeStyle = `rgba(170, 232, 255, ${alpha * 0.52})`;
      ctx.lineWidth = 9.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(startX + s.dir * 12, (startY + dropY) * 0.5, dropX, dropY);
      ctx.stroke();

      ctx.fillStyle = `rgba(155, 226, 255, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(dropX, dropY - r * 1.55);
      ctx.quadraticCurveTo(dropX + r, dropY, dropX, dropY + r);
      ctx.quadraticCurveTo(dropX - r, dropY, dropX, dropY - r * 1.55);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
      ctx.beginPath();
      ctx.arc(dropX - r * 0.26, dropY + r * 0.12, r * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}

function drawAngryVeinMark(ctx: CanvasRenderingContext2D, elapsed: number): void {
  const pulse = 1 + Math.sin(elapsed * 8.2) * 0.1;
  ctx.save();
  ctx.translate(776, 412);
  ctx.scale(pulse, pulse);
  ctx.strokeStyle = '#E85866';
  ctx.lineWidth = 8.4;
  ctx.lineCap = 'round';
  for (let q = 0; q < 4; q++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(10, 32);
    ctx.quadraticCurveTo(10, 10, 32, 10);
    ctx.stroke();
  }
  ctx.restore();
}

function drawPaimonAnimeMouth(
  ctx: CanvasRenderingContext2D,
  expression: Mochi3DFaceExpression,
  lipOpen: number,
  elapsed: number,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Audio-Driven Multi-Shape Anime Lip-Sync at (512, 768)
  if (lipOpen > 0.06) {
    const vowelRound = 0.5 + 0.5 * Math.sin(elapsed * 7.4);
    const halfW = (26 + lipOpen * 26) * (1.08 - vowelRound * 0.22);
    const hTop = 7 + lipOpen * 19;
    const hBot = 10 + lipOpen * 42;

    ctx.beginPath();
    ctx.moveTo(MOUTH_X - halfW, MOUTH_Y - 3);
    ctx.quadraticCurveTo(MOUTH_X, MOUTH_Y - hTop, MOUTH_X + halfW, MOUTH_Y - 3);
    ctx.quadraticCurveTo(MOUTH_X + halfW * 0.92, MOUTH_Y + hBot, MOUTH_X, MOUTH_Y + hBot);
    ctx.quadraticCurveTo(MOUTH_X - halfW * 0.92, MOUTH_Y + hBot, MOUTH_X - halfW, MOUTH_Y - 3);
    ctx.closePath();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#D65F68';
    ctx.fillRect(MOUTH_X - 80, MOUTH_Y - 50, 160, 130);

    ctx.fillStyle = '#FFA8B4';
    ctx.beginPath();
    ctx.ellipse(MOUTH_X, MOUTH_Y + hBot * 0.86, halfW * 0.74, hBot * 0.58, 0, 0, Math.PI * 2);
    ctx.fill();

    if (lipOpen > 0.35) {
      ctx.fillStyle = '#FFFDFB';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y - hTop * 0.42, halfW * 0.48, 6.2, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.strokeStyle = LINE_COCOA;
    ctx.lineWidth = 6.4;
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 2. Resting Expression-Specific Paimon Mouths at (512, 768)
  ctx.strokeStyle = LINE_COCOA;
  ctx.lineWidth = 6.6;

  switch (expression) {
    case 'happy': {
      const hw = 44;
      const hb = 38;
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - hw, MOUTH_Y - 6);
      ctx.quadraticCurveTo(MOUTH_X, MOUTH_Y - 1, MOUTH_X + hw, MOUTH_Y - 6);
      ctx.quadraticCurveTo(MOUTH_X + hw * 0.86, MOUTH_Y + hb, MOUTH_X, MOUTH_Y + hb);
      ctx.quadraticCurveTo(MOUTH_X - hw * 0.86, MOUTH_Y + hb, MOUTH_X - hw, MOUTH_Y - 6);
      ctx.closePath();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#E36D75';
      ctx.fillRect(MOUTH_X - 65, MOUTH_Y - 25, 130, 85);
      ctx.fillStyle = '#FFACB6';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y + hb * 0.86, 30, 21, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFDFB';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y - 3, 19, 5.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.lineWidth = 6.2;
      ctx.stroke();
      break;
    }

    case 'angry_puff': {
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 32, MOUTH_Y + 12);
      ctx.quadraticCurveTo(MOUTH_X - 5, MOUTH_Y - 13, MOUTH_X + 30, MOUTH_Y + 9);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(162, 92, 74, 0.5)';
      ctx.lineWidth = 5.0;
      ctx.beginPath();
      ctx.arc(MOUTH_X - 36, MOUTH_Y + 9, 9.5, -0.6, 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(MOUTH_X + 34, MOUTH_Y + 7, 8.5, Math.PI - 0.9, Math.PI + 0.6);
      ctx.stroke();
      break;
    }

    case 'crying': {
      const wob = Math.sin(elapsed * 16.0) * 2.5;
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 38, MOUTH_Y + 17 + wob);
      ctx.quadraticCurveTo(MOUTH_X - 13, MOUTH_Y - 6 - wob, MOUTH_X, MOUTH_Y + 4);
      ctx.quadraticCurveTo(MOUTH_X + 13, MOUTH_Y - 6 + wob, MOUTH_X + 38, MOUTH_Y + 17 - wob);
      ctx.stroke();
      break;
    }

    case 'shy': {
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 34, MOUTH_Y - 2);
      ctx.quadraticCurveTo(MOUTH_X - 17, MOUTH_Y + 17, MOUTH_X, MOUTH_Y + 2);
      ctx.quadraticCurveTo(MOUTH_X + 17, MOUTH_Y + 17, MOUTH_X + 34, MOUTH_Y - 2);
      ctx.stroke();
      break;
    }

    case 'sleepy': {
      const r = 11.5 + Math.sin(elapsed * 2.1) * 2.4;
      ctx.fillStyle = '#E68B92';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y + 4, r * 0.94, r * 1.12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 5.8;
      ctx.stroke();
      break;
    }

    case 'thinking': {
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 22, MOUTH_Y + 4);
      ctx.quadraticCurveTo(MOUTH_X + 5, MOUTH_Y + 12, MOUTH_X + 26, MOUTH_Y - 3);
      ctx.stroke();
      break;
    }

    case 'neutral':
    default: {
      // Dainty Paimon-style rose-warmed gentle cat-kissed smile at (512, 768)
      ctx.fillStyle = 'rgba(244, 146, 148, 0.34)';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y + 10, 17, 7.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(102, 52, 38, 0.92)';
      ctx.lineWidth = 6.2;
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 28, MOUTH_Y - 2);
      ctx.quadraticCurveTo(MOUTH_X - 13, MOUTH_Y + 12, MOUTH_X, MOUTH_Y + 5);
      ctx.quadraticCurveTo(MOUTH_X + 13, MOUTH_Y + 12, MOUTH_X + 28, MOUTH_Y - 2);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

/**
 * Inspects face mesh geometry UVs to orient `faceTexture.flipY` automatically
 * so top-of-canvas (`y = 0`) always maps to her forehead and bottom (`y = 1024`) maps to her chin.
 */
export function alignFaceTextureOrientation(
  faceMesh: THREE.Mesh,
  texture: THREE.CanvasTexture,
): void {
  const geo = faceMesh.geometry;
  const pos = geo?.attributes?.position;
  const uv = geo?.attributes?.uv;
  if (!pos || !uv || pos.count < 3) return;

  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
    if (pz < minZ) minZ = pz;
    if (pz > maxZ) maxZ = pz;
  }

  const useZAxis = maxZ - minZ > maxY - minY;
  let topIdx = 0;
  let botIdx = 0;
  let topVal = -Infinity;
  let botVal = Infinity;

  for (let i = 0; i < pos.count; i++) {
    const h = useZAxis ? pos.getZ(i) : pos.getY(i);
    if (h > topVal) {
      topVal = h;
      topIdx = i;
    }
    if (h < botVal) {
      botVal = h;
      botIdx = i;
    }
  }

  const vTop = uv.getY(topIdx);
  const vBot = uv.getY(botIdx);
  const desiredFlipY = vTop > vBot;
  if (texture.flipY !== desiredFlipY) {
    texture.flipY = desiredFlipY;
    texture.needsUpdate = true;
  }
}

export class MochiFaceController {
  public readonly canvas: HTMLCanvasElement;
  public readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D | null;

  private softOuterFeather = false;
  private nextBlinkAt = 2.4 + Math.random() * 1.8;
  private blinkTimer = -1;
  private pendingDoubleBlink = false;

  private smoothLipOpen = 0;
  private smoothCheekPuff = 0;
  private smoothEarDroop = 0;
  private lastSignature = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_SIZE;
    this.canvas.height = CANVAS_SIZE;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.flipY = false; // Canonical v2.1 Direct Face UV Contract
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = 4;
    this.texture.generateMipmaps = false;

    this.renderFace('neutral', 0, 0, 0);
  }

  public setLegacyOverlayFeather(enable: boolean): void {
    if (this.softOuterFeather !== enable) {
      this.softOuterFeather = enable;
      this.lastSignature = '';
    }
  }

  public update(input: MochiFaceUpdateInput): MochiMorphWeights {
    const { dt, elapsed, expression, isSpeaking, speechAudioLevel = 0 } = input;

    // 1. Continuous Smooth Blink Curve (0 -> 1 -> 0 over 165ms, every 3.2 - 5.2s)
    if (this.blinkTimer < 0 && elapsed >= this.nextBlinkAt) {
      this.blinkTimer = 0;
      if (!this.pendingDoubleBlink && Math.random() < 0.16) {
        this.pendingDoubleBlink = true;
      } else {
        this.pendingDoubleBlink = false;
      }
    }

    let blinkAmount = 0;
    if (this.blinkTimer >= 0) {
      this.blinkTimer += dt;
      const blinkDur = 0.165;
      if (this.blinkTimer <= blinkDur) {
        const u = this.blinkTimer / blinkDur;
        if (u < 0.36) {
          blinkAmount = Math.sin(((u / 0.36) * Math.PI) / 2);
        } else if (u <= 0.48) {
          blinkAmount = 1.0;
        } else {
          const openU = (u - 0.48) / 0.52;
          blinkAmount = Math.cos((openU * Math.PI) / 2);
        }
      } else {
        this.blinkTimer = -1;
        this.nextBlinkAt = this.pendingDoubleBlink
          ? elapsed + 0.13
          : elapsed + 3.2 + Math.random() * 2.0;
      }
    }

    // 2. Smooth Audio-Driven Lip-Sync Envelope
    let targetLip = 0;
    if (speechAudioLevel > 0.025) {
      targetLip = Math.min(1.0, Math.max(0, (speechAudioLevel - 0.02) * 1.75));
    } else if (isSpeaking) {
      const syl =
        Math.sin(elapsed * 13.8) * 0.55 +
        Math.sin(elapsed * 21.4 + 0.7) * 0.35 +
        0.22;
      targetLip = Math.max(0.12, Math.min(0.88, syl));
    }

    const lipRate = targetLip > this.smoothLipOpen ? 20.0 : 13.5;
    this.smoothLipOpen = THREE.MathUtils.lerp(
      this.smoothLipOpen,
      targetLip,
      1 - Math.exp(-dt * lipRate),
    );

    // 3. Smooth 3D Morph Target Weights (`mouth_open`, `cheek_puff`, `ear_droop`)
    const targetPuff = expression === 'angry_puff' ? 1.0 : 0.0;
    const targetDroop =
      expression === 'crying'
        ? 0.95
        : expression === 'sleepy'
          ? 0.4
          : expression === 'shy'
            ? 0.18
            : 0.0;

    const morphAlpha = 1 - Math.exp(-dt * 8.5);
    this.smoothCheekPuff = THREE.MathUtils.lerp(this.smoothCheekPuff, targetPuff, morphAlpha);
    this.smoothEarDroop = THREE.MathUtils.lerp(this.smoothEarDroop, targetDroop, morphAlpha);

    // 4. Dirty-Checked 60fps Redraw
    const animatedExpr =
      expression === 'crying' || expression === 'angry_puff' || expression === 'sleepy';
    const qBlink = Math.round(blinkAmount * 24);
    const qLip = Math.round(this.smoothLipOpen * 30);
    const qTime = animatedExpr || qLip > 1 ? Math.floor(elapsed * 30) : 0;
    const sig = `${expression}|${qBlink}|${qLip}|${qTime}|${this.softOuterFeather ? 1 : 0}`;

    if (sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.renderFace(expression, blinkAmount, this.smoothLipOpen, elapsed);
    }

    return {
      mouthOpen: Math.min(0.85, this.smoothLipOpen * 0.85),
      cheekPuff: this.smoothCheekPuff,
      earDroop: this.smoothEarDroop,
    };
  }

  private renderFace(
    expression: Mochi3DFaceExpression,
    blinkAmount: number,
    lipOpen: number,
    elapsed: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    // 1. Full 1024x1024 Warm Porcelain Skin Base + Delicate Anime Nose at (512, 668)
    drawPorcelainFaceSkinBase(ctx, this.softOuterFeather);

    // 2. Rosy Baby-Cheek Blush Layer at (205, 688) & (819, 688)
    switch (expression) {
      case 'happy':
        drawAirbrushCheekBlush(ctx, BLUSH_L_X, BLUSH_Y, 102, 62, 0.46, false, 0.9);
        drawAirbrushCheekBlush(ctx, BLUSH_R_X, BLUSH_Y, 102, 62, 0.46, false, 0.9);
        break;
      case 'shy':
        drawAirbrushCheekBlush(ctx, BLUSH_L_X + 12, BLUSH_Y - 6, 114, 64, 0.56, true, 0);
        drawAirbrushCheekBlush(ctx, BLUSH_R_X - 12, BLUSH_Y - 6, 114, 64, 0.56, true, 0);
        drawAirbrushCheekBlush(ctx, 512, 648, 92, 30, 0.22, false, 0);
        break;
      case 'angry_puff':
        drawAirbrushCheekBlush(ctx, 196, 694, 116, 76, 0.58, false, 0);
        drawAirbrushCheekBlush(ctx, 828, 694, 116, 76, 0.58, false, 0);
        break;
      case 'crying':
        drawAirbrushCheekBlush(ctx, BLUSH_L_X + 10, BLUSH_Y - 4, 104, 62, 0.48, false, 0);
        drawAirbrushCheekBlush(ctx, BLUSH_R_X - 10, BLUSH_Y - 4, 104, 62, 0.48, false, 0);
        drawAirbrushCheekBlush(ctx, 512, 658, 60, 28, 0.26, false, 0);
        break;
      case 'sleepy':
        drawAirbrushCheekBlush(ctx, BLUSH_L_X, BLUSH_Y, 92, 54, 0.34, false, 0);
        drawAirbrushCheekBlush(ctx, BLUSH_R_X, BLUSH_Y, 92, 54, 0.34, false, 0);
        break;
      case 'thinking':
        drawAirbrushCheekBlush(ctx, BLUSH_L_X, BLUSH_Y, 92, 54, 0.26, false, 0.65);
        drawAirbrushCheekBlush(ctx, BLUSH_R_X, BLUSH_Y, 92, 54, 0.26, false, 0.65);
        break;
      case 'neutral':
      default:
        drawAirbrushCheekBlush(ctx, BLUSH_L_X, BLUSH_Y, 94, 56, 0.28, false, 0.78);
        drawAirbrushCheekBlush(ctx, BLUSH_R_X, BLUSH_Y, 94, 56, 0.28, false, 0.78);
        break;
    }

    // 3. v2.1 Paimon Soulful Jewel Eyes (rx=140, ry=150 at y=536) & Slender Eyebrows (y ~ 358..388)
    if (expression === 'sleepy') {
      drawClosedSleepingOrBlinkLash(ctx, EYE_L_X, EYE_Y, false, true);
      drawClosedSleepingOrBlinkLash(ctx, EYE_R_X, EYE_Y, true, true);
      drawAnimeEyebrow(ctx, EYE_L_X, false, 'sleepy', 1.0);
      drawAnimeEyebrow(ctx, EYE_R_X, true, 'sleepy', 1.0);
    } else if (expression === 'happy') {
      drawHappyArchedEye(ctx, EYE_L_X, EYE_Y + 8, false);
      drawHappyArchedEye(ctx, EYE_R_X, EYE_Y + 8, true);
      drawAnimeEyebrow(ctx, EYE_L_X, false, 'happy', 0);
      drawAnimeEyebrow(ctx, EYE_R_X, true, 'happy', 0);
    } else {
      const gazeX = expression === 'shy' ? -13 : expression === 'thinking' ? 14 : 0;
      const gazeY = expression === 'shy' ? 8 : expression === 'thinking' ? -13 : 0;
      const angryTilt = expression === 'angry_puff' ? 1.0 : 0.0;
      const isCrying = expression === 'crying';
      const effectiveBlink = isCrying ? blinkAmount * 0.35 : blinkAmount;

      drawOpenAnimeJewelEye(ctx, EYE_L_X, EYE_Y, false, {
        blinkAmount: effectiveBlink,
        angryTilt,
        isCrying,
        gazeX,
        gazeY,
        elapsed,
      });
      drawOpenAnimeJewelEye(ctx, EYE_R_X, EYE_Y, true, {
        blinkAmount: effectiveBlink,
        angryTilt,
        isCrying,
        gazeX,
        gazeY,
        elapsed,
      });

      drawAnimeEyebrow(ctx, EYE_L_X, false, expression, effectiveBlink);
      drawAnimeEyebrow(ctx, EYE_R_X, true, expression, effectiveBlink);

      if (isCrying) {
        drawCryingCheekTearStreams(ctx, elapsed);
      } else if (expression === 'angry_puff') {
        drawAngryVeinMark(ctx, elapsed);
      }
    }

    // 4. Sweet Compact Anime Mouth & Multi-Shape Lip-Sync at (512, 768)
    drawPaimonAnimeMouth(ctx, expression, lipOpen, elapsed);

    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
