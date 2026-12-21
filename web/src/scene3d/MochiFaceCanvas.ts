import * as THREE from 'three';
import type { Mochi3DFaceExpression } from './roomContract';

export type MochiAtlasCellId =
  | 'neutral'
  | 'blink_sleep'
  | 'happy'
  | 'angry_puff'
  | 'crying'
  | 'shy'
  | 'talk_half'
  | 'talk_open';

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

export interface MochiFaceAtlasBinding {
  texture: THREE.Texture;
  colStepX: number;
  rowStepY: number;
  baseOffsetX: number;
  baseOffsetY: number;
  ownsSource: boolean;
}

/**
 * Canonical 2048x1024 (4 columns x 2 rows of 512x512) Authentic Hand-Painted Faceplate Atlas Map:
 * - Row 0 (top):    (0,0) neutral     | (1,0) blink_sleep | (2,0) happy     | (3,0) angry_puff
 * - Row 1 (bottom): (0,1) crying      | (1,1) shy         | (2,1) talk_half | (3,1) talk_open
 */
export const FACE_ATLAS_CELLS: Record<MochiAtlasCellId, readonly [number, number]> = {
  neutral: [0, 0],
  blink_sleep: [1, 0],
  happy: [2, 0],
  angry_puff: [3, 0],
  crying: [0, 1],
  shy: [1, 1],
  talk_half: [2, 1],
  talk_open: [3, 1],
};

/**
 * Inspects the `Mat_MochiFacePlate` mesh's UV bounds to determine exact `(col, row)` UV offset steps.
 * Supports glTF `flipY = false` (`v in [0..0.5]` -> `rowStepY = +0.5`) as well as `v in [0.5..1.0]` (`rowStepY = -0.5`).
 */
export function createFacePlateAtlasBinding(
  faceMesh: THREE.Mesh,
  clonedAtlasTex: THREE.Texture,
  materialGroupIndex = -1,
  ownsSource = false,
): MochiFaceAtlasBinding {
  clonedAtlasTex.colorSpace = THREE.SRGBColorSpace;
  clonedAtlasTex.wrapS = THREE.ClampToEdgeWrapping;
  clonedAtlasTex.wrapT = THREE.ClampToEdgeWrapping;
  clonedAtlasTex.minFilter = THREE.LinearFilter;
  clonedAtlasTex.magFilter = THREE.LinearFilter;
  clonedAtlasTex.generateMipmaps = false;

  const geo = faceMesh.geometry;
  const uv = geo?.attributes?.uv;
  const indexAttr = geo?.index;

  let uMin = Infinity;
  let uMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;

  if (uv && uv.count > 0) {
    const groups = geo.groups;
    if (materialGroupIndex >= 0 && groups && groups.length > 0) {
      for (const grp of groups) {
        if (grp.materialIndex !== materialGroupIndex) continue;
        const end = Math.min(
          grp.start + grp.count,
          indexAttr ? indexAttr.count : uv.count,
        );
        for (let i = grp.start; i < end; i++) {
          const vi = indexAttr ? indexAttr.getX(i) : i;
          const u = uv.getX(vi);
          const v = uv.getY(vi);
          if (u < uMin) uMin = u;
          if (u > uMax) uMax = u;
          if (v < vMin) vMin = v;
          if (v > vMax) vMax = v;
        }
      }
    }

    if (!Number.isFinite(uMin)) {
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i);
        const v = uv.getY(i);
        if (u < uMin) uMin = u;
        if (u > uMax) uMax = u;
        if (v < vMin) vMin = v;
        if (v > vMax) vMax = v;
      }
    }
  }

  // Standard Mat_MochiFacePlate UVs span u in [0.0..0.25], v in [0.0..0.5]
  const uSpan = Number.isFinite(uMax - uMin) ? uMax - uMin : 0.25;
  const vSpan = Number.isFinite(vMax - vMin) ? vMax - vMin : 0.5;

  if (uSpan > 0.6 && vSpan > 0.6) {
    // Full [0..1]x[0..1] quad UVs: scale repeat down to 1 cell (0.25 x 0.5)
    clonedAtlasTex.repeat.set(0.25, 0.5);
    const baseOffsetY = clonedAtlasTex.flipY ? 0.5 : 0.0;
    const rowStepY = clonedAtlasTex.flipY ? -0.5 : 0.5;
    clonedAtlasTex.offset.set(0, baseOffsetY);
    clonedAtlasTex.needsUpdate = true;
    return {
      texture: clonedAtlasTex,
      colStepX: 0.25,
      rowStepY,
      baseOffsetX: 0.0,
      baseOffsetY,
      ownsSource,
    };
  }

  clonedAtlasTex.repeat.set(1, 1);
  const rowStepY = Number.isFinite(vMin) && vMin >= 0.45 ? -0.5 : 0.5;
  clonedAtlasTex.offset.set(0, 0);
  clonedAtlasTex.needsUpdate = true;

  return {
    texture: clonedAtlasTex,
    colStepX: 0.25,
    rowStepY,
    baseOffsetX: 0.0,
    baseOffsetY: 0.0,
    ownsSource,
  };
}

/**
 * 60fps Hand-Painted 4x2 Faceplate Atlas UV Switcher & 3D Morph Controller.
 * Zero procedural HTML5 canvas drawing — 100% authentic hand-painted Mochi expressions!
 */
export class MochiFaceController {
  private bindings: MochiFaceAtlasBinding[] = [];
  private activeCell: MochiAtlasCellId = 'neutral';

  private nextBlinkAt = 2.6 + Math.random() * 1.8;
  private blinkTimer = -1;
  private pendingDoubleBlink = false;

  private smoothLipOpen = 0;
  private smoothCheekPuff = 0;
  private smoothEarDroop = 0;

  public setAtlasBindings(bindings: MochiFaceAtlasBinding[]): void {
    for (const prev of this.bindings) {
      if (prev.ownsSource && !bindings.includes(prev)) {
        prev.texture.dispose();
      }
    }
    this.bindings = bindings;
    this.applyCellToBindings(this.activeCell, true);
  }

  private applyCellToBindings(cell: MochiAtlasCellId, force = false): void {
    if (!force && cell === this.activeCell) return;
    this.activeCell = cell;

    const [col, row] = FACE_ATLAS_CELLS[cell];
    for (let i = 0; i < this.bindings.length; i++) {
      const b = this.bindings[i];
      b.texture.offset.set(
        b.baseOffsetX + col * b.colStepX,
        b.baseOffsetY + row * b.rowStepY,
      );
    }
  }

  public update(input: MochiFaceUpdateInput): MochiMorphWeights {
    const { dt, elapsed, expression, isSpeaking, speechAudioLevel = 0 } = input;

    // 1. Natural Periodic Blinking: every 3.2 - 5.2s for 145ms -> Cell (1, 0) `blink_sleep`
    if (this.blinkTimer < 0 && elapsed >= this.nextBlinkAt) {
      this.blinkTimer = 0;
      if (!this.pendingDoubleBlink && Math.random() < 0.15) {
        this.pendingDoubleBlink = true;
      } else {
        this.pendingDoubleBlink = false;
      }
    }

    let isBlinking = false;
    if (this.blinkTimer >= 0) {
      this.blinkTimer += dt;
      if (this.blinkTimer <= 0.145) {
        isBlinking = true;
      } else {
        this.blinkTimer = -1;
        this.nextBlinkAt = this.pendingDoubleBlink
          ? elapsed + 0.12
          : elapsed + 3.2 + Math.random() * 2.0;
      }
    }

    // 2. Live Audio Lip-Sync Envelope (`lipOpen` in 0..1)
    let targetLip = 0;
    const isAsleep = expression === 'sleepy';
    if (!isAsleep) {
      if (speechAudioLevel > 0.025) {
        targetLip = Math.min(1.0, Math.max(0, (speechAudioLevel - 0.02) * 1.8));
      } else if (isSpeaking) {
        // Natural multi-syllable rhythm cycling across closed consonant (<0.16), talk_half (0.16..0.48), and talk_open (>=0.48)
        const wave =
          Math.sin(elapsed * 12.6) * 0.44 +
          Math.sin(elapsed * 19.8 + 0.8) * 0.28 +
          0.32;
        targetLip = Math.max(0.0, Math.min(0.86, wave));
      }
    }

    const lipRate = targetLip > this.smoothLipOpen ? 22.0 : 14.5;
    this.smoothLipOpen = THREE.MathUtils.lerp(
      this.smoothLipOpen,
      targetLip,
      1 - Math.exp(-dt * lipRate),
    );

    // 3. Resolve Target Base Emotion Cell
    let baseCell: MochiAtlasCellId = 'neutral';
    switch (expression) {
      case 'sleepy':
        baseCell = 'blink_sleep';
        break;
      case 'crying':
        baseCell = 'crying';
        break;
      case 'angry_puff':
        baseCell = 'angry_puff';
        break;
      case 'happy':
        baseCell = 'happy';
        break;
      case 'shy':
        baseCell = 'shy';
        break;
      case 'thinking':
      case 'neutral':
      default:
        baseCell = 'neutral';
        break;
    }

    // 4. Combine Base Emotion + Natural Blink + Audio Lip-Sync into Final Hand-Painted Atlas Cell
    let resolvedCell: MochiAtlasCellId = baseCell;
    const activelyTalking = !isAsleep && (isSpeaking || speechAudioLevel > 0.025);

    if (isAsleep) {
      resolvedCell = 'blink_sleep';
    } else if (isBlinking && expression !== 'crying' && expression !== 'happy') {
      resolvedCell = 'blink_sleep';
    } else if (activelyTalking && baseCell === 'neutral') {
      // Switch 2D speaking mouth cells on neutral eyes; expressive emotions (`happy`, `angry_puff`,
      // `crying`, `shy`) keep their hand-painted emotion eyes while 3D `mouth_open` animates speech!
      if (this.smoothLipOpen >= 0.48) {
        resolvedCell = 'talk_open';
      } else if (this.smoothLipOpen >= 0.16) {
        resolvedCell = 'talk_half';
      } else {
        resolvedCell = baseCell;
      }
    }

    this.applyCellToBindings(resolvedCell);

    // 5. Smooth 3D Morph Target Weights (`mouth_open` 0..0.75, `cheek_puff` 0..1.0, `ear_droop` 0..0.95)
    const targetPuff = expression === 'angry_puff' ? 1.0 : 0.0;
    const targetDroop =
      expression === 'crying'
        ? 0.95
        : expression === 'sleepy'
          ? 0.45
          : expression === 'shy'
            ? 0.18
            : 0.0;

    const morphAlpha = 1 - Math.exp(-dt * 8.5);
    this.smoothCheekPuff = THREE.MathUtils.lerp(this.smoothCheekPuff, targetPuff, morphAlpha);
    this.smoothEarDroop = THREE.MathUtils.lerp(this.smoothEarDroop, targetDroop, morphAlpha);

    return {
      mouthOpen: Math.min(0.75, this.smoothLipOpen * 0.75),
      cheekPuff: this.smoothCheekPuff,
      earDroop: this.smoothEarDroop,
    };
  }

  public dispose(): void {
    for (const b of this.bindings) {
      if (b.ownsSource) {
        b.texture.dispose();
      }
    }
    this.bindings = [];
  }
}
