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

const CANVAS_SIZE = 512;

// Warm peach skin tone matched to Mochi's lit lower-face albedo (#F7DCC4 / rgb(247, 220, 196))
const SKIN_RGB = '247, 220, 196';
const LINE_COCOA = '#563124';
const LASH_DARK = '#4A281D';

// Calibrated to Mochi_FaceOverlay (512x512, flipY=true) strictly below bangs (y >= 166) & centered on mouth (y = 368):
const BANGS_SAFE_CLIP_Y = 164;
const EYE_L_X = 100;
const EYE_R_X = 412;
const EYE_Y = 206;
const EYE_MASK_RX = 58;
const EYE_MASK_RY = 46;

const CHEEK_L_X = 88;
const CHEEK_R_X = 424;
const CHEEK_Y = 298;

const MOUTH_X = 256;
const MOUTH_Y = 368;

function drawFeatheredSkinOval(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  opacity = 1.0,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0);
  grad.addColorStop(0, `rgba(${SKIN_RGB}, ${opacity})`);
  grad.addColorStop(0.68, `rgba(${SKIN_RGB}, ${opacity * 0.99})`);
  grad.addColorStop(0.86, `rgba(${SKIN_RGB}, ${opacity * 0.48})`);
  grad.addColorStop(1.0, `rgba(${SKIN_RGB}, 0)`);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSoftCheekBlush(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  alpha: number,
  withDiagonalLines = false,
  withSparkle = false,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0);
  grad.addColorStop(0, `rgba(255, 118, 142, ${alpha})`);
  grad.addColorStop(0.55, `rgba(255, 136, 156, ${alpha * 0.55})`);
  grad.addColorStop(1.0, 'rgba(255, 150, 165, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (withDiagonalLines) {
    ctx.save();
    ctx.strokeStyle = 'rgba(228, 96, 122, 0.68)';
    ctx.lineWidth = 3.4;
    ctx.lineCap = 'round';
    for (let i = -1; i <= 1; i++) {
      const ox = cx + i * 13;
      ctx.beginPath();
      ctx.moveTo(ox + 5, cy - 8);
      ctx.lineTo(ox - 5, cy + 9);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (withSparkle) {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 250, 245, 0.85)';
    ctx.beginPath();
    ctx.ellipse(cx + (cx < 256 ? -10 : 10), cy - 6, 5.5, 3.2, -0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawClosedBlinkEyelash(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRightSide: boolean,
  sleepyCurve = false,
): void {
  const dir = isRightSide ? 1 : -1;
  ctx.save();
  ctx.strokeStyle = LASH_DARK;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Main gently downward-curved closed lash (`︶`)
  ctx.lineWidth = sleepyCurve ? 7.2 : 7.8;
  const yBase = sleepyCurve ? cy + 8 : cy + 6;
  const sag = sleepyCurve ? 22 : 17;
  ctx.beginPath();
  ctx.moveTo(cx - 38, yBase - 4);
  ctx.quadraticCurveTo(cx, yBase + sag, cx + 38, yBase - 4);
  ctx.stroke();

  // Cute outer eyelash flicks
  ctx.lineWidth = 4.6;
  ctx.beginPath();
  ctx.moveTo(cx + dir * 35, yBase - 2);
  ctx.lineTo(cx + dir * 48, yBase + 4);
  ctx.moveTo(cx + dir * 24, yBase + 6);
  ctx.lineTo(cx + dir * 33, yBase + 15);
  ctx.stroke();

  // Soft upper eyelid crease
  ctx.strokeStyle = 'rgba(138, 86, 66, 0.35)';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(cx - 28, yBase - 18);
  ctx.quadraticCurveTo(cx, yBase - 6, cx + 28, yBase - 18);
  ctx.stroke();
  ctx.restore();
}

function drawHappyCrescentEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRightSide: boolean,
): void {
  const dir = isRightSide ? 1 : -1;
  ctx.save();
  ctx.strokeStyle = LASH_DARK;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Upward joyful crescent arch (`^`)
  ctx.lineWidth = 9.0;
  ctx.beginPath();
  ctx.moveTo(cx - 38, cy + 16);
  ctx.quadraticCurveTo(cx, cy - 28, cx + 38, cy + 16);
  ctx.stroke();

  // Outer happy lash flick
  ctx.lineWidth = 4.8;
  ctx.beginPath();
  ctx.moveTo(cx + dir * 35, cy + 12);
  ctx.lineTo(cx + dir * 48, cy + 4);
  ctx.stroke();

  // Warm eyebrow slightly lifted in joy
  ctx.strokeStyle = 'rgba(116, 68, 48, 0.82)';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy - 52);
  ctx.quadraticCurveTo(cx, cy - 66, cx + 28, cy - 52);
  ctx.stroke();
  ctx.restore();
}

function drawTearyWateryEye(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  isRightSide: boolean,
  elapsed: number,
): void {
  const dir = isRightSide ? 1 : -1;
  const shimmerX = Math.sin(elapsed * 9.5 + (isRightSide ? 1.2 : 0)) * 1.8;
  const shimmerY = Math.cos(elapsed * 11.0) * 1.6;

  ctx.save();

  // Sclera white
  ctx.fillStyle = '#FFFDFB';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 2, 43, 48, 0, 0, Math.PI * 2);
  ctx.fill();

  // Large watery amber-cocoa iris
  const irisGrad = ctx.createLinearGradient(cx, cy - 36, cx, cy + 42);
  irisGrad.addColorStop(0, '#5A3122');
  irisGrad.addColorStop(0.45, '#9E5834');
  irisGrad.addColorStop(0.85, '#E69D56');
  irisGrad.addColorStop(1, '#FFD98E');
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 4, 32, 38, 0, 0, Math.PI * 2);
  ctx.fill();

  // Deep pupil center
  ctx.fillStyle = '#3E1F15';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 4, 15, 19, 0, 0, Math.PI * 2);
  ctx.fill();

  // Pooled glistening blue-white tear meniscus along bottom lid
  const tearPool = ctx.createLinearGradient(cx, cy + 22, cx, cy + 50);
  tearPool.addColorStop(0, 'rgba(175, 234, 255, 0.35)');
  tearPool.addColorStop(1, 'rgba(145, 224, 255, 0.92)');
  ctx.fillStyle = tearPool;
  ctx.beginPath();
  ctx.ellipse(cx, cy + 37, 37, 13, 0, 0, Math.PI);
  ctx.fill();

  // Big trembling starlight catchlights
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(cx - 12 + shimmerX, cy - 12 + shimmerY, 10.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx + 13 - shimmerX, cy + 14 - shimmerY, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - 16, cy + 26, 4.2, 0, Math.PI * 2);
  ctx.fill();

  // Thick upper eyelash arch
  ctx.strokeStyle = LASH_DARK;
  ctx.lineWidth = 9.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 44, cy + 4);
  ctx.quadraticCurveTo(cx, cy - 54, cx + 44, cy + 4);
  ctx.stroke();

  // Sad upturned inner eyebrow (`/   \`)
  ctx.strokeStyle = '#6E3F2C';
  ctx.lineWidth = 5.0;
  ctx.beginPath();
  if (!isRightSide) {
    ctx.moveTo(cx - 32, cy - 44);
    ctx.quadraticCurveTo(cx, cy - 50, cx + 28, cy - 66);
  } else {
    ctx.moveTo(cx - 28, cy - 66);
    ctx.quadraticCurveTo(cx, cy - 50, cx + 32, cy - 44);
  }
  ctx.stroke();

  // Animated streaming tear droplets down her cheek!
  for (let dropIdx = 0; dropIdx < 2; dropIdx++) {
    const phase = ((elapsed * 0.85 + dropIdx * 0.5 + (isRightSide ? 0.25 : 0)) % 1 + 1) % 1;
    const dropX = cx + dir * (16 + phase * 8);
    const dropY = cy + 44 + phase * 92;
    const dropAlpha = Math.sin(phase * Math.PI) * 0.92;
    const r = 6.2 + (1 - phase) * 2.2;

    ctx.save();
    // Soft wet trail
    ctx.strokeStyle = `rgba(170, 230, 255, ${dropAlpha * 0.48})`;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(cx + dir * 16, cy + 42);
    ctx.quadraticCurveTo(cx + dir * 21, (cy + 42 + dropY) * 0.5, dropX, dropY);
    ctx.stroke();

    // Teardrop bulb
    ctx.fillStyle = `rgba(165, 228, 255, ${dropAlpha})`;
    ctx.beginPath();
    ctx.moveTo(dropX, dropY - r * 1.5);
    ctx.quadraticCurveTo(dropX + r, dropY, dropX, dropY + r);
    ctx.quadraticCurveTo(dropX - r, dropY, dropX, dropY - r * 1.5);
    ctx.fill();

    // Specular white highlight on tear
    ctx.fillStyle = `rgba(255, 255, 255, ${dropAlpha})`;
    ctx.beginPath();
    ctx.arc(dropX - r * 0.25, dropY + r * 0.1, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.restore();
}

function drawAngryTsunBrowsAndMark(ctx: CanvasRenderingContext2D, elapsed: number): void {
  ctx.save();

  // Furrowed tsun-brows (`\   /`) drawn cleanly without painting opaque skin ovals over her 3D hair bangs
  ctx.strokeStyle = '#522A1B';
  ctx.lineWidth = 6.6;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(EYE_L_X - 28, EYE_Y - 50);
  ctx.quadraticCurveTo(EYE_L_X + 2, EYE_Y - 42, EYE_L_X + 30, EYE_Y - 28);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(EYE_R_X + 28, EYE_Y - 50);
  ctx.quadraticCurveTo(EYE_R_X - 2, EYE_Y - 42, EYE_R_X - 30, EYE_Y - 28);
  ctx.stroke();

  // Cute pulsing anime cross-vein anger mark near upper temple
  const pulse = 1 + Math.sin(elapsed * 8.0) * 0.1;
  ctx.translate(432, 96);
  ctx.scale(pulse, pulse);
  ctx.strokeStyle = '#E85D68';
  ctx.lineWidth = 4.4;
  for (let q = 0; q < 4; q++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(5, 17);
    ctx.quadraticCurveTo(5, 5, 17, 5);
    ctx.stroke();
  }
  ctx.restore();
}

function drawAnimeMouth(
  ctx: CanvasRenderingContext2D,
  expression: Mochi3DFaceExpression,
  lipOpen: number,
  elapsed: number,
): void {
  // Mask residual outer corners of the small baked smile cleanly
  drawFeatheredSkinOval(ctx, MOUTH_X, MOUTH_Y - 8, 84, 38, 1.0);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. Live Audio Lip-Sync Speaking Mouth
  if (lipOpen > 0.08) {
    const halfW = 16 + lipOpen * 13;
    const hTop = 4 + lipOpen * 11;
    const hBot = 6 + lipOpen * 23;

    ctx.beginPath();
    ctx.moveTo(MOUTH_X - halfW, MOUTH_Y - 2);
    ctx.quadraticCurveTo(MOUTH_X, MOUTH_Y - hTop, MOUTH_X + halfW, MOUTH_Y - 2);
    ctx.quadraticCurveTo(MOUTH_X + halfW * 0.92, MOUTH_Y + hBot, MOUTH_X, MOUTH_Y + hBot);
    ctx.quadraticCurveTo(MOUTH_X - halfW * 0.92, MOUTH_Y + hBot, MOUTH_X - halfW, MOUTH_Y - 2);
    ctx.closePath();

    // Oral cavity coral-rose fill
    ctx.save();
    ctx.clip();
    ctx.fillStyle = '#D9656D';
    ctx.fillRect(MOUTH_X - 40, MOUTH_Y - 30, 80, 75);

    // Cute lighter pink rounded tongue at lower center
    ctx.fillStyle = '#FFA8B2';
    ctx.beginPath();
    ctx.ellipse(MOUTH_X, MOUTH_Y + hBot * 0.85, halfW * 0.72, hBot * 0.56, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp dark-cocoa anime mouth outline
    ctx.strokeStyle = LINE_COCOA;
    ctx.lineWidth = 4.2;
    ctx.stroke();
    ctx.restore();
    return;
  }

  // 2. Resting Expression-Specific Mouths
  ctx.strokeStyle = LINE_COCOA;
  ctx.lineWidth = 4.4;

  switch (expression) {
    case 'happy': {
      // Cheerful open D-smile
      const hw = 24;
      const hb = 21;
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - hw, MOUTH_Y - 4);
      ctx.quadraticCurveTo(MOUTH_X, MOUTH_Y - 1, MOUTH_X + hw, MOUTH_Y - 4);
      ctx.quadraticCurveTo(MOUTH_X + hw * 0.85, MOUTH_Y + hb, MOUTH_X, MOUTH_Y + hb);
      ctx.quadraticCurveTo(MOUTH_X - hw * 0.85, MOUTH_Y + hb, MOUTH_X - hw, MOUTH_Y - 4);
      ctx.closePath();

      ctx.save();
      ctx.clip();
      ctx.fillStyle = '#E57373';
      ctx.fillRect(MOUTH_X - 35, MOUTH_Y - 15, 70, 50);
      ctx.fillStyle = '#FFABAB';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y + hb * 0.85, 16, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.lineWidth = 4.0;
      ctx.stroke();
      break;
    }

    case 'angry_puff': {
      // Puffed hamster-cheek tsun pout (`︵` + subtle lower lip dimple)
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 18, MOUTH_Y + 7);
      ctx.quadraticCurveTo(MOUTH_X - 4, MOUTH_Y - 7, MOUTH_X + 16, MOUTH_Y + 5);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(155, 92, 74, 0.45)';
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.arc(MOUTH_X - 19, MOUTH_Y + 5, 5, -0.6, 0.9);
      ctx.stroke();
      break;
    }

    case 'crying': {
      // Trembling sad wavy mouth
      const wob = Math.sin(elapsed * 16.0) * 1.4;
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 21, MOUTH_Y + 10 + wob);
      ctx.quadraticCurveTo(MOUTH_X - 7, MOUTH_Y - 3 - wob, MOUTH_X, MOUTH_Y + 2);
      ctx.quadraticCurveTo(MOUTH_X + 7, MOUTH_Y - 3 + wob, MOUTH_X + 21, MOUTH_Y + 10 - wob);
      ctx.stroke();
      break;
    }

    case 'shy': {
      // Cute `ω` cat-smile
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 20, MOUTH_Y - 1);
      ctx.quadraticCurveTo(MOUTH_X - 10, MOUTH_Y + 10, MOUTH_X, MOUTH_Y + 1);
      ctx.quadraticCurveTo(MOUTH_X + 10, MOUTH_Y + 10, MOUTH_X + 20, MOUTH_Y - 1);
      ctx.stroke();
      break;
    }

    case 'sleepy': {
      // Tiny peaceful breathing `o` mouth
      const r = 6.5 + Math.sin(elapsed * 2.1) * 1.4;
      ctx.fillStyle = '#E58A8A';
      ctx.beginPath();
      ctx.ellipse(MOUTH_X, MOUTH_Y + 3, r * 0.95, r * 1.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 3.6;
      ctx.stroke();
      break;
    }

    case 'thinking': {
      // Curious tiny offset curve
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 12, MOUTH_Y + 3);
      ctx.quadraticCurveTo(MOUTH_X + 3, MOUTH_Y + 7, MOUTH_X + 15, MOUTH_Y - 1);
      ctx.stroke();
      break;
    }

    case 'neutral':
    default: {
      // Warm gentle anime smile matching her cozy personality
      ctx.beginPath();
      ctx.moveTo(MOUTH_X - 21, MOUTH_Y - 2);
      ctx.quadraticCurveTo(MOUTH_X, MOUTH_Y + 12, MOUTH_X + 21, MOUTH_Y - 2);
      ctx.stroke();
      break;
    }
  }

  ctx.restore();
}

/**
 * Inspects `Mochi_FaceOverlay` geometry UVs to orient `faceTexture.flipY` automatically
 * so top-of-canvas (`y = 0`) always maps to her forehead and bottom (`y = 512`) maps to her chin.
 */
export function alignFaceTextureOrientation(
  faceMesh: THREE.Mesh,
  texture: THREE.CanvasTexture,
): void {
  const geo = faceMesh.geometry;
  const pos = geo?.attributes?.position;
  const uv = geo?.attributes?.uv;
  if (!pos || !uv || pos.count < 3) return;

  // Measure spread along Y and Z in local mesh space to find vertical head axis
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
  // In WebGL, flipY=false puts canvas row y=0 at v=0; flipY=true puts canvas row y=0 at v=1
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
    this.texture.flipY = false; // glTF default; auto-verified via alignFaceTextureOrientation()
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;

    this.renderFace('neutral', false, 0, 0);
  }

  public update(input: MochiFaceUpdateInput): MochiMorphWeights {
    const { dt, elapsed, expression, isSpeaking, speechAudioLevel = 0 } = input;

    // 1. Natural Periodic Blinking (every 3.2 - 5.2s, 150ms blink duration)
    if (this.blinkTimer < 0 && elapsed >= this.nextBlinkAt) {
      this.blinkTimer = 0;
      if (!this.pendingDoubleBlink && Math.random() < 0.16) {
        this.pendingDoubleBlink = true;
      } else {
        this.pendingDoubleBlink = false;
      }
    }

    let isBlinking = false;
    if (this.blinkTimer >= 0) {
      this.blinkTimer += dt;
      const blinkDur = 0.15;
      if (this.blinkTimer <= blinkDur) {
        isBlinking = true;
      } else {
        this.blinkTimer = -1;
        this.nextBlinkAt = this.pendingDoubleBlink
          ? elapsed + 0.12
          : elapsed + 3.2 + Math.random() * 2.0;
      }
    }

    // 2. Real-Time Audio Lip-Sync Envelope + Lively Syllable Oscillation Fallback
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

    const lipRate = targetLip > this.smoothLipOpen ? 20.0 : 13.0;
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

    // 4. Dirty-Checked Canvas Redraw (60fps when animated, 0 GPU uploads when static!)
    const animatedExpr =
      expression === 'crying' || expression === 'angry_puff' || expression === 'sleepy';
    const qLip = Math.round(this.smoothLipOpen * 28);
    const qTime = animatedExpr ? Math.floor(elapsed * 30) : 0;
    const sig = `${expression}|${isBlinking ? 1 : 0}|${qLip}|${qTime}`;

    if (sig !== this.lastSignature) {
      this.lastSignature = sig;
      this.renderFace(expression, isBlinking, this.smoothLipOpen, elapsed);
    }

    return {
      mouthOpen: Math.min(0.85, this.smoothLipOpen * 0.85),
      cheekPuff: this.smoothCheekPuff,
      earDroop: this.smoothEarDroop,
    };
  }

  private renderFace(
    expression: Mochi3DFaceExpression,
    isBlinking: boolean,
    lipOpen: number,
    elapsed: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // 1. Eyes & Eyebrows Layer (clip skin masks below BANGS_SAFE_CLIP_Y so peach skin never paints over her 3D hair bangs!)
    const drawClippedEyeMasks = (extraR = 0) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, BANGS_SAFE_CLIP_Y, CANVAS_SIZE, CANVAS_SIZE - BANGS_SAFE_CLIP_Y);
      ctx.clip();
      drawFeatheredSkinOval(ctx, EYE_L_X, EYE_Y, EYE_MASK_RX + extraR, EYE_MASK_RY + extraR, 1.0);
      drawFeatheredSkinOval(ctx, EYE_R_X, EYE_Y, EYE_MASK_RX + extraR, EYE_MASK_RY + extraR, 1.0);
      ctx.restore();
    };

    if (expression === 'happy') {
      drawClippedEyeMasks(0);
      drawHappyCrescentEye(ctx, EYE_L_X, EYE_Y + 2, false);
      drawHappyCrescentEye(ctx, EYE_R_X, EYE_Y + 2, true);
    } else if (expression === 'sleepy') {
      drawClippedEyeMasks(0);
      drawClosedBlinkEyelash(ctx, EYE_L_X, EYE_Y + 2, false, true);
      drawClosedBlinkEyelash(ctx, EYE_R_X, EYE_Y + 2, true, true);
    } else if (expression === 'crying') {
      drawClippedEyeMasks(3);
      drawTearyWateryEye(ctx, EYE_L_X, EYE_Y - 2, false, elapsed);
      drawTearyWateryEye(ctx, EYE_R_X, EYE_Y - 2, true, elapsed);
    } else {
      // Open-eyed states (`neutral`, `shy`, `angry_puff`, `thinking`) — mask ONLY during 150ms blink!
      if (isBlinking) {
        drawClippedEyeMasks(0);
        drawClosedBlinkEyelash(ctx, EYE_L_X, EYE_Y, false, false);
        drawClosedBlinkEyelash(ctx, EYE_R_X, EYE_Y, true, false);
      }

      if (expression === 'angry_puff') {
        drawAngryTsunBrowsAndMark(ctx, elapsed);
      } else if (expression === 'thinking') {
        drawFeatheredSkinOval(ctx, EYE_R_X, EYE_Y - 60, 40, 15, 0.88);
        ctx.save();
        ctx.strokeStyle = '#6A3E2D';
        ctx.lineWidth = 4.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(EYE_R_X - 26, EYE_Y - 64);
        ctx.quadraticCurveTo(EYE_R_X, EYE_Y - 76, EYE_R_X + 26, EYE_Y - 60);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 2. Cheek Blush Layer
    if (expression === 'happy') {
      drawSoftCheekBlush(ctx, CHEEK_L_X, CHEEK_Y, 42, 26, 0.44, false, true);
      drawSoftCheekBlush(ctx, CHEEK_R_X, CHEEK_Y, 42, 26, 0.44, false, true);
    } else if (expression === 'shy') {
      drawSoftCheekBlush(ctx, CHEEK_L_X + 4, CHEEK_Y - 4, 48, 28, 0.54, true, false);
      drawSoftCheekBlush(ctx, CHEEK_R_X - 4, CHEEK_Y - 4, 48, 28, 0.54, true, false);
    } else if (expression === 'angry_puff') {
      drawSoftCheekBlush(ctx, CHEEK_L_X + 4, CHEEK_Y + 4, 48, 34, 0.56, false, false);
      drawSoftCheekBlush(ctx, CHEEK_R_X - 4, CHEEK_Y + 4, 48, 34, 0.56, false, false);
    } else if (expression === 'crying') {
      drawSoftCheekBlush(ctx, CHEEK_L_X + 6, CHEEK_Y - 2, 44, 26, 0.45, false, false);
      drawSoftCheekBlush(ctx, CHEEK_R_X - 6, CHEEK_Y - 2, 44, 26, 0.45, false, false);
    } else if (expression === 'sleepy') {
      drawSoftCheekBlush(ctx, CHEEK_L_X, CHEEK_Y, 38, 22, 0.3, false, false);
      drawSoftCheekBlush(ctx, CHEEK_R_X, CHEEK_Y, 38, 22, 0.3, false, false);
    }

    // 3. Mouth & Real-Time Audio Lip-Sync Layer
    drawAnimeMouth(ctx, expression, lipOpen, elapsed);

    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    this.texture.dispose();
  }
}
