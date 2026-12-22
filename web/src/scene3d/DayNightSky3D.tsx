import React, { useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { RoomTheme } from '../types';
import { getDayPeriodByHour } from '../utils';
import { ROOM_BOUNDS } from './roomContract';

export type SkyVisualMode = 'morning' | 'sunset' | 'night' | 'rainy';

export interface DayNightSky3DProps {
  theme: RoomTheme;
  isNightRoutine?: boolean;
  hasStarLamp?: boolean;
  giActive?: boolean;
}

interface SkyPalette {
  canvasBg: string;
  zenith: string;
  mid: string;
  horizon: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  sunPos: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  fillColor: string;
  fillIntensity: number;
  deskLampIntensity: number;
  cloudColor: string;
  cloudEmissive: string;
  hillNear: string;
  hillFar: string;
  foliageMain: string;
  foliageAccent: string;
  cottageWall: string;
  cottageRoof: string;
  windowGlowOpacity: number;
}

const SKY_PALETTES: Record<SkyVisualMode, SkyPalette> = {
  morning: {
    canvasBg: '#F6E8DE',
    zenith: '#8CC8F0',
    mid: '#FAD6E0',
    horizon: '#FFF4E4',
    hemiSky: '#FFF6FA',
    hemiGround: '#DFBE9F',
    hemiIntensity: 0.94,
    sunPos: [1.18, 2.75, -4.4],
    sunColor: '#FFF1DE',
    sunIntensity: 1.86,
    fillColor: '#FFF7EF',
    fillIntensity: 0.48,
    deskLampIntensity: 0.12,
    cloudColor: '#FFFFFF',
    cloudEmissive: '#FFE8EE',
    hillNear: '#9CC4AD',
    hillFar: '#B4D3CB',
    foliageMain: '#88BE8E',
    foliageAccent: '#F6B8C8',
    cottageWall: '#FAF0E4',
    cottageRoof: '#D68A74',
    windowGlowOpacity: 0.08,
  },
  sunset: {
    canvasBg: '#F1DDC7',
    zenith: '#7760A1',
    mid: '#F48C64',
    horizon: '#FFD686',
    hemiSky: '#FFE2BA',
    hemiGround: '#C99066',
    hemiIntensity: 0.84,
    sunPos: [1.32, 2.08, -4.6],
    sunColor: '#FFB765',
    sunIntensity: 2.22,
    fillColor: '#FFEAD2',
    fillIntensity: 0.45,
    deskLampIntensity: 0.48,
    cloudColor: '#FFD6B8',
    cloudEmissive: '#F78D5C',
    hillNear: '#9C6262',
    hillFar: '#B67574',
    foliageMain: '#7E8F5B',
    foliageAccent: '#C99455',
    cottageWall: '#F2D5BE',
    cottageRoof: '#9E544B',
    windowGlowOpacity: 0.68,
  },
  night: {
    canvasBg: '#171B32',
    zenith: '#080D22',
    mid: '#152046',
    horizon: '#283668',
    hemiSky: '#A4B9F2',
    hemiGround: '#6E576B',
    hemiIntensity: 0.38,
    sunPos: [1.12, 2.55, -4.5],
    sunColor: '#9AB8F5',
    sunIntensity: 0.68,
    fillColor: '#FFEAD8',
    fillIntensity: 0.32,
    deskLampIntensity: 1.82,
    cloudColor: '#313E6E',
    cloudEmissive: '#141C3B',
    hillNear: '#151E3D',
    hillFar: '#101733',
    foliageMain: '#1E334D',
    foliageAccent: '#294361',
    cottageWall: '#2B3558',
    cottageRoof: '#1D233D',
    windowGlowOpacity: 1.0,
  },
  rainy: {
    canvasBg: '#293447',
    zenith: '#1E2B42',
    mid: '#3E5473',
    horizon: '#6E86A3',
    hemiSky: '#A6BEDB',
    hemiGround: '#6B5653',
    hemiIntensity: 0.52,
    sunPos: [1.05, 2.85, -4.4],
    sunColor: '#BED3F0',
    sunIntensity: 0.7,
    fillColor: '#F6E8DE',
    fillIntensity: 0.38,
    deskLampIntensity: 1.76,
    cloudColor: '#697F9C',
    cloudEmissive: '#324259',
    hillNear: '#33475E',
    hillFar: '#3F5570',
    foliageMain: '#385758',
    foliageAccent: '#486B6B',
    cottageWall: '#596B82',
    cottageRoof: '#3B485C',
    windowGlowOpacity: 0.92,
  },
};

function hasFreshManualSunsetOverride(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem('mochi_manual_theme_v2');
    if (!raw) return false;
    const saved = JSON.parse(raw) as { theme?: string; period?: string; ts?: number };
    return (
      Boolean(saved) &&
      saved.theme === 'sunset' &&
      saved.period === getDayPeriodByHour().period &&
      typeof saved.ts === 'number' &&
      Date.now() - saved.ts < 3 * 3600_000
    );
  } catch {
    return false;
  }
}

export function resolveSkyVisualMode(theme: RoomTheme, isNightRoutine = false): SkyVisualMode {
  switch (theme) {
    case 'sakura':
      return 'morning';
    case 'starry':
      return 'night';
    case 'rainy':
      return 'rainy';
    case 'sunset':
    default: {
      if (hasFreshManualSunsetOverride()) {
        return 'sunset';
      }
      const now = new Date();
      const decHour = now.getHours() + now.getMinutes() / 60;
      if (isNightRoutine || decHour >= 20.0 || decHour < 6.0) {
        return 'night';
      }
      if (decHour >= 6.0 && decHour < 15.5) {
        return 'morning';
      }
      return 'sunset';
    }
  }
}

/**
 * Builds a watertight 3D extruded crescent moon geometry.
 */
function createCrescentMoonGeometry(): THREE.ExtrudeGeometry {
  const r1 = 0.26;
  const r2 = 0.215;
  const cx = 0.108;
  const cy = 0.052;
  const d = Math.hypot(cx, cy);
  const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0.0001, r1 * r1 - a * a));
  const mx = (a * cx) / d;
  const my = (a * cy) / d;

  const topX = mx - (h * cy) / d;
  const topY = my + (h * cx) / d;
  const botX = mx + (h * cy) / d;
  const botY = my - (h * cx) / d;

  const outerStart = Math.atan2(topY, topX);
  let outerEnd = Math.atan2(botY, botX);
  if (outerEnd <= outerStart) outerEnd += Math.PI * 2;

  const innerStart = Math.atan2(botY - cy, botX - cx);
  let innerEnd = Math.atan2(topY - cy, topX - cx);
  if (innerEnd >= innerStart) innerEnd -= Math.PI * 2;

  const shape = new THREE.Shape();
  const segs = 40;

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = outerStart + (outerEnd - outerStart) * t;
    const px = Math.cos(ang) * r1;
    const py = Math.sin(ang) * r1;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  }

  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    const ang = innerStart + (innerEnd - innerStart) * t;
    const px = cx + Math.cos(ang) * r2;
    const py = cy + Math.sin(ang) * r2;
    shape.lineTo(px, py);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.02,
    bevelThickness: 0.02,
  });
  geo.center();
  return geo;
}

function createRadialGlowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 252, 240, 1)');
    grad.addColorStop(0.32, 'rgba(255, 232, 185, 0.52)');
    grad.addColorStop(0.68, 'rgba(255, 200, 130, 0.14)');
    grad.addColorStop(1, 'rgba(255, 190, 120, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createSoftStarDotTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
    grad.addColorStop(0.35, 'rgba(255, 250, 235, 0.85)');
    grad.addColorStop(0.7, 'rgba(220, 232, 255, 0.25)');
    grad.addColorStop(1, 'rgba(220, 232, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const COTTAGE_SPECS: {
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
}[] = [
  { x: -1.58, y: 0.34, z: -5.55, rotY: 0.22, scale: 0.92 },
  { x: -0.24, y: 0.26, z: -6.15, rotY: -0.14, scale: 0.86 },
  { x: 1.16, y: 0.36, z: -5.45, rotY: -0.25, scale: 0.96 },
  { x: 2.38, y: 0.28, z: -6.05, rotY: -0.36, scale: 0.88 },
];

const TREE_CANOPY_SPECS: {
  x: number;
  y: number;
  z: number;
  scale: number;
  hasTrunk: boolean;
}[] = [
  { x: -0.56, y: 0.78, z: -3.14, scale: 0.96, hasTrunk: true },
  { x: 0.08, y: 0.32, z: -3.08, scale: 0.68, hasTrunk: false },
  { x: 1.38, y: 0.82, z: -3.22, scale: 1.02, hasTrunk: true },
  { x: 1.96, y: 0.96, z: -3.58, scale: 1.14, hasTrunk: true },
];

export const DayNightSky3D: React.FC<DayNightSky3DProps> = ({
  theme,
  isNightRoutine = false,
  hasStarLamp = false,
  giActive = false,
}) => {
  const mode = resolveSkyVisualMode(theme, isNightRoutine);
  const palette = SKY_PALETTES[mode];
  const { scene } = useThree();

  const bgColRef = useRef<THREE.Color>(new THREE.Color(palette.canvasBg));
  const hemiRef = useRef<THREE.HemisphereLight | null>(null);
  const dirLightRef = useRef<THREE.DirectionalLight | null>(null);
  const fillLightRef = useRef<THREE.DirectionalLight | null>(null);
  const deskLampRef = useRef<THREE.PointLight | null>(null);
  const lampBulbMatRef = useRef<THREE.SpriteMaterial | null>(null);

  // Full 360-degree 22m sky dome shader uniforms
  const skyUniforms = useMemo(
    () => ({
      uZenith: { value: new THREE.Color(palette.zenith) },
      uMid: { value: new THREE.Color(palette.mid) },
      uHorizon: { value: new THREE.Color(palette.horizon) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const crescentGeo = useMemo(() => createCrescentMoonGeometry(), []);
  const glowTex = useMemo(() => createRadialGlowTexture(), []);
  const starDotTex = useMemo(() => createSoftStarDotTexture(), []);

  // Far-layer drifting 3D cloud clusters (Z = -6.8 .. -8.4)
  const cloudGroupRef = useRef<THREE.Group | null>(null);
  const cloudSeeds = useMemo(
    () => [
      { id: 0, baseX: -2.2, y: 2.35, z: -7.1, scale: 1.35, speed: 0.085 },
      { id: 1, baseX: 0.45, y: 1.88, z: -7.8, scale: 1.18, speed: 0.068 },
      { id: 2, baseX: 2.85, y: 2.25, z: -6.9, scale: 1.28, speed: 0.095 },
      { id: 3, baseX: -0.85, y: 2.75, z: -8.2, scale: 1.42, speed: 0.058 },
    ],
    [],
  );

  // Mid-near swaying tree canopy refs (Z = -3.08 .. -3.58)
  const treeGroupRef = useRef<THREE.Group | null>(null);

  // Far-layer twinkling circular 3D stars (Z = -8.5 .. -10.5)
  const starPointsRef = useRef<THREE.Points | null>(null);
  const starData = useMemo(() => {
    const count = 175;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const inWindowSight = i < 110;
      const x = inWindowSight ? -2.2 + Math.random() * 5.8 : (Math.random() - 0.45) * 14.5;
      const y = inWindowSight ? 0.85 + Math.random() * 2.9 : 0.7 + Math.random() * 5.8;
      const z = -8.5 - Math.random() * 2.0;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      colors[i * 3] = 0.96;
      colors[i * 3 + 1] = 0.97;
      colors[i * 3 + 2] = 1.0;
      phases[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return { geo, phases, count };
  }, []);

  // Floating 3D Sakura Petals outside window (Z = -2.35 .. -3.8)
  const petalsMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const petalDummy = useMemo(() => new THREE.Object3D(), []);
  const petalSeeds = useMemo(
    () =>
      Array.from({ length: 38 }, (_, i) => ({
        x: -2.0 + (i / 38) * 5.2 + (Math.random() - 0.5) * 0.4,
        y: 0.2 + Math.random() * 2.8,
        z: -2.35 - Math.random() * 1.4,
        vy: 0.24 + Math.random() * 0.22,
        vx: 0.16 + Math.random() * 0.18,
        phase: Math.random() * Math.PI * 2,
        rotSpeed: 1.2 + Math.random() * 1.6,
        scale: 0.03 + Math.random() * 0.02,
      })),
    [],
  );

  // Animated 3D Rain Streaks outside window (Z = -2.32 .. -4.3)
  const rainLinesRef = useRef<THREE.LineSegments | null>(null);
  const rainData = useMemo(() => {
    const count = 185;
    const positions = new Float32Array(count * 6);
    const speeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const x = -2.4 + Math.random() * 6.0;
      const y = -0.2 + Math.random() * 3.6;
      const z = -2.32 - Math.random() * 1.95;
      const len = 0.2 + Math.random() * 0.14;
      positions[i * 6] = x;
      positions[i * 6 + 1] = y;
      positions[i * 6 + 2] = z;
      positions[i * 6 + 3] = x - 0.045;
      positions[i * 6 + 4] = y - len;
      positions[i * 6 + 5] = z;
      speeds[i] = 5.8 + Math.random() * 2.8;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return { geo, speeds, count };
  }, []);

  const targetColors = useMemo(
    () => ({
      bg: new THREE.Color(),
      zenith: new THREE.Color(),
      mid: new THREE.Color(),
      horizon: new THREE.Color(),
      hemiSky: new THREE.Color(),
      hemiGround: new THREE.Color(),
      sun: new THREE.Color(),
      fill: new THREE.Color(),
      sunVec: new THREE.Vector3(),
    }),
    [],
  );

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.12);
    const elapsed = state.clock.elapsedTime;
    const lerpAlpha = 1 - Math.exp(-dt * 5.0);

    // 1. Smoothly transition clear background & 3D sky dome shader gradient
    targetColors.bg.set(palette.canvasBg);
    bgColRef.current.lerp(targetColors.bg, lerpAlpha);
    if (!scene.background || !(scene.background instanceof THREE.Color)) {
      scene.background = bgColRef.current.clone();
    } else {
      scene.background.copy(bgColRef.current);
    }

    targetColors.zenith.set(palette.zenith);
    targetColors.mid.set(palette.mid);
    targetColors.horizon.set(palette.horizon);
    skyUniforms.uZenith.value.lerp(targetColors.zenith, lerpAlpha);
    skyUniforms.uMid.value.lerp(targetColors.mid, lerpAlpha);
    skyUniforms.uHorizon.value.lerp(targetColors.horizon, lerpAlpha);

    // 2. Smoothly transition Three.js lights (calibrated so moonlit nights stay cozy while MToon face remains warm)
    const isDarkSky = mode === 'night' || mode === 'rainy';
    const hemiScale = giActive ? (isDarkSky ? 0.94 : 0.6) : 1.0;
    const sunScale = giActive ? (isDarkSky ? 0.88 : 0.8) : 1.0;
    const fillScale = giActive ? (isDarkSky ? 0.92 : 0.74) : 1.0;

    if (hemiRef.current) {
      targetColors.hemiSky.set(palette.hemiSky);
      targetColors.hemiGround.set(palette.hemiGround);
      hemiRef.current.color.lerp(targetColors.hemiSky, lerpAlpha);
      hemiRef.current.groundColor.lerp(targetColors.hemiGround, lerpAlpha);
      hemiRef.current.intensity = THREE.MathUtils.lerp(
        hemiRef.current.intensity,
        palette.hemiIntensity * hemiScale,
        lerpAlpha,
      );
    }

    if (dirLightRef.current) {
      targetColors.sun.set(palette.sunColor);
      targetColors.sunVec.set(...palette.sunPos);
      dirLightRef.current.color.lerp(targetColors.sun, lerpAlpha);
      dirLightRef.current.position.lerp(targetColors.sunVec, lerpAlpha);
      dirLightRef.current.intensity = THREE.MathUtils.lerp(
        dirLightRef.current.intensity,
        palette.sunIntensity * sunScale,
        lerpAlpha,
      );
    }

    if (fillLightRef.current) {
      targetColors.fill.set(palette.fillColor);
      fillLightRef.current.color.lerp(targetColors.fill, lerpAlpha);
      fillLightRef.current.intensity = THREE.MathUtils.lerp(
        fillLightRef.current.intensity,
        palette.fillIntensity * fillScale,
        lerpAlpha,
      );
    }

    if (deskLampRef.current) {
      const breath = mode === 'night' || mode === 'rainy' ? Math.sin(elapsed * 2.6) * 0.03 : 0;
      deskLampRef.current.intensity = THREE.MathUtils.lerp(
        deskLampRef.current.intensity,
        palette.deskLampIntensity + breath,
        lerpAlpha,
      );
    }

    if (lampBulbMatRef.current) {
      const targetOp = palette.deskLampIntensity > 1.0 ? 0.78 : 0.16;
      lampBulbMatRef.current.opacity = THREE.MathUtils.lerp(
        lampBulbMatRef.current.opacity,
        targetOp,
        lerpAlpha,
      );
    }

    // 3. Drift far-layer 3D clouds
    if (cloudGroupRef.current) {
      const children = cloudGroupRef.current.children;
      for (let i = 0; i < children.length; i++) {
        const seed = cloudSeeds[i];
        if (!seed) continue;
        const span = 12.0;
        const wrappedX = ((((seed.baseX + elapsed * seed.speed + 6.0) % span) + span) % span) - 6.0;
        children[i].position.set(
          wrappedX,
          seed.y + Math.sin(elapsed * 0.45 + seed.id) * 0.04,
          seed.z,
        );
      }
    }

    // 4. Sway mid-near 3D tree canopies gently in the breeze
    if (treeGroupRef.current) {
      const trees = treeGroupRef.current.children;
      for (let i = 0; i < trees.length; i++) {
        trees[i].rotation.z = Math.sin(elapsed * 1.1 + i * 1.4) * 0.025;
        trees[i].rotation.x = Math.cos(elapsed * 0.85 + i * 0.9) * 0.014;
      }
    }

    // 5. Twinkle far-layer circular night stars
    if (mode === 'night' && starPointsRef.current) {
      const colAttr = starData.geo.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < starData.count; i++) {
        const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 2.0 + starData.phases[i]);
        colAttr.setXYZ(i, twinkle * 0.96, twinkle * 0.97, twinkle);
      }
      colAttr.needsUpdate = true;
    }

    // 6. Float 3D sakura petals outside window
    if (mode === 'morning' && petalsMeshRef.current) {
      for (let i = 0; i < petalSeeds.length; i++) {
        const p = petalSeeds[i];
        p.y -= p.vy * dt;
        p.x += (p.vx + Math.sin(elapsed * 1.4 + p.phase) * 0.14) * dt;
        if (p.y < -0.25 || p.x > 3.5) {
          p.y = 2.85 + Math.random() * 0.4;
          p.x = -2.1 + Math.random() * 3.5;
        }
        petalDummy.position.set(p.x, p.y, p.z);
        petalDummy.rotation.set(
          elapsed * p.rotSpeed + p.phase,
          elapsed * p.rotSpeed * 0.7,
          Math.sin(elapsed + p.phase) * 0.8,
        );
        petalDummy.scale.set(p.scale, p.scale * 0.68, p.scale);
        petalDummy.updateMatrix();
        petalsMeshRef.current.setMatrixAt(i, petalDummy.matrix);
      }
      petalsMeshRef.current.instanceMatrix.needsUpdate = true;
    }

    // 7. Animate 3D falling rain streaks outside window
    if (mode === 'rainy' && rainLinesRef.current) {
      const posAttr = rainData.geo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let i = 0; i < rainData.count; i++) {
        const spd = rainData.speeds[i];
        const dy = spd * dt;
        const dx = spd * 0.12 * dt;
        const idx = i * 6;
        arr[idx] -= dx;
        arr[idx + 1] -= dy;
        arr[idx + 3] -= dx;
        arr[idx + 4] -= dy;

        if (arr[idx + 4] < -0.4) {
          const resetX = -2.2 + Math.random() * 5.8;
          const resetY = 3.1 + Math.random() * 0.6;
          const len = arr[idx + 1] - arr[idx + 4];
          arr[idx] = resetX;
          arr[idx + 1] = resetY;
          arr[idx + 3] = resetX - 0.045;
          arr[idx + 4] = resetY - len;
        }
      }
      posAttr.needsUpdate = true;
    }
  });

  const isWarmWindows = mode === 'night' || mode === 'rainy' || mode === 'sunset';

  return (
    <group name="DayNightSky3D">
      {/* Serene Time-of-Day Hemisphere Room Fill */}
      <hemisphereLight
        ref={hemiRef}
        args={[palette.hemiSky, palette.hemiGround, palette.hemiIntensity]}
      />

      {/* Primary Window Sun / Moon Directional Light */}
      <directionalLight
        ref={dirLightRef}
        position={palette.sunPos}
        color={palette.sunColor}
        intensity={palette.sunIntensity}
        castShadow
        shadow-mapSize-width={2048}
        shadow-mapSize-height={2048}
        shadow-bias={-0.0006}
        shadow-normalBias={0.04}
        shadow-camera-near={0.5}
        shadow-camera-far={14}
        shadow-camera-left={-3.3}
        shadow-camera-right={3.3}
        shadow-camera-top={3.3}
        shadow-camera-bottom={-3.3}
      />

      {/* Gentle Interior Fill */}
      <directionalLight
        ref={fillLightRef}
        position={[1.8, 2.0, 3.2]}
        color={palette.fillColor}
        intensity={palette.fillIntensity}
      />

      {/* Cozy Golden-Orange Desk Lamp PointLight at ROOM_BOUNDS.deskLampLightPos */}
      <pointLight
        ref={deskLampRef}
        position={ROOM_BOUNDS.deskLampLightPos}
        color="#FFA955"
        intensity={palette.deskLampIntensity}
        distance={3.4}
        decay={1.6}
        castShadow={mode === 'night' || mode === 'rainy'}
        shadow-bias={-0.0015}
        shadow-normalBias={0.04}
      />

      {/* Soft Warm Desk Lamp Emissive Halo Core */}
      <sprite position={ROOM_BOUNDS.deskLampLightPos} scale={[0.36, 0.36, 0.36]}>
        <spriteMaterial
          ref={lampBulbMatRef}
          map={glowTex}
          color="#FFD18A"
          transparent
          opacity={mode === 'night' || mode === 'rainy' ? 0.78 : 0.16}
          blending={THREE.AdditiveBlending}
          depthWrite={false}
        />
      </sprite>

      {/* Optional Placed Star Lamp Nightlight */}
      {hasStarLamp && (
        <pointLight
          position={ROOM_BOUNDS.starLampLightPos}
          color="#FFE18C"
          intensity={mode === 'night' || mode === 'rainy' ? 1.15 : 0.3}
          distance={3.0}
          decay={1.7}
        />
      )}

      {/* ================= 3-LAYER 3D EXTERIOR PARALLAX WORLD (Z < -2.0) ================= */}
      <group name="ExteriorParallaxWorld">
        {/* LAYER 1 (FAR: radius=22m Full 3D Sky Dome + Moon/Sun at Z=-7.8 + Stars Z=-8.5..-10.5) */}
        <mesh position={[0, 0.5, 0]} receiveShadow={false}>
          <sphereGeometry args={[22, 36, 24]} />
          <shaderMaterial
            uniforms={skyUniforms}
            side={THREE.BackSide}
            depthWrite={true}
            vertexShader={`
              varying vec3 vLocalPos;
              void main() {
                vLocalPos = position;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              }
            `}
            fragmentShader={`
              uniform vec3 uZenith;
              uniform vec3 uMid;
              uniform vec3 uHorizon;
              varying vec3 vLocalPos;
              void main() {
                float ny = clamp((vLocalPos.y + 1.5) / 14.0, 0.0, 1.0);
                vec3 col = ny < 0.38
                  ? mix(uHorizon, uMid, smoothstep(0.02, 0.38, ny))
                  : mix(uMid, uZenith, smoothstep(0.38, 0.95, ny));
                gl_FragColor = vec4(col, 1.0);
              }
            `}
          />
        </mesh>

        {/* Drifting Far-Layer Fluffy 3D Clouds (Z = -6.9 .. -8.2) */}
        <group ref={cloudGroupRef}>
          {cloudSeeds.map((c) => (
            <group
              key={c.id}
              position={[c.baseX, c.y, c.z]}
              scale={c.scale * (mode === 'night' ? 0.82 : 1)}
            >
              <mesh position={[0, 0, 0]} scale={[1.3, 0.72, 0.65]}>
                <sphereGeometry args={[0.36, 16, 14]} />
                <meshLambertMaterial
                  color={palette.cloudColor}
                  emissive={palette.cloudEmissive}
                  emissiveIntensity={mode === 'sunset' ? 0.38 : 0.15}
                  transparent
                  opacity={mode === 'night' ? 0.28 : 0.9}
                />
              </mesh>
              <mesh position={[-0.3, -0.05, 0.04]} scale={[1.05, 0.65, 0.6]}>
                <sphereGeometry args={[0.28, 14, 12]} />
                <meshLambertMaterial
                  color={palette.cloudColor}
                  emissive={palette.cloudEmissive}
                  emissiveIntensity={mode === 'sunset' ? 0.34 : 0.14}
                  transparent
                  opacity={mode === 'night' ? 0.25 : 0.88}
                />
              </mesh>
              <mesh position={[0.32, -0.05, 0.03]} scale={[1.08, 0.64, 0.58]}>
                <sphereGeometry args={[0.27, 14, 12]} />
                <meshLambertMaterial
                  color={palette.cloudColor}
                  emissive={palette.cloudEmissive}
                  emissiveIntensity={mode === 'sunset' ? 0.34 : 0.14}
                  transparent
                  opacity={mode === 'night' ? 0.25 : 0.88}
                />
              </mesh>
            </group>
          ))}
        </group>

        {/* LAYER 2 (MID-FAR: Z = -5.3m .. -7.1m Rolling 3D Hills & Neighboring Cottage Rooftops) */}
        <group name="MidFarTownAndHills">
          {/* Rolling 3D Hills */}
          <mesh position={[-1.85, -0.42, -6.35]} scale={[3.8, 0.95, 0.9]}>
            <sphereGeometry args={[1, 28, 18]} />
            <meshLambertMaterial color={palette.hillNear} />
          </mesh>
          <mesh position={[1.95, -0.38, -6.55]} scale={[4.2, 1.02, 0.95]}>
            <sphereGeometry args={[1, 28, 18]} />
            <meshLambertMaterial color={palette.hillFar} />
          </mesh>
          <mesh position={[0.35, -0.52, -5.85]} scale={[3.5, 0.82, 0.85]}>
            <sphereGeometry args={[1, 26, 16]} />
            <meshLambertMaterial color={palette.hillNear} />
          </mesh>

          {/* Stylized 3D Neighboring Cottage Rooftops with Chimneys & Warm Glowing Attic Windows */}
          {COTTAGE_SPECS.map((cot, idx) => (
            <group
              key={`cottage-${idx}`}
              position={[cot.x, cot.y, cot.z]}
              rotation={[0, cot.rotY, 0]}
              scale={cot.scale}
            >
              {/* Cottage Timber/Plaster Body */}
              <mesh position={[0, 0.2, 0]}>
                <boxGeometry args={[0.74, 0.56, 0.62]} />
                <meshLambertMaterial color={palette.cottageWall} />
              </mesh>
              {/* Pitched Pyramid/Gable Roof */}
              <mesh position={[0, 0.68, 0]} rotation={[0, Math.PI / 4, 0]}>
                <coneGeometry args={[0.64, 0.48, 4]} />
                <meshLambertMaterial color={palette.cottageRoof} />
              </mesh>
              {/* Cute Brick Chimney */}
              <mesh position={[0.2, 0.82, -0.08]}>
                <boxGeometry args={[0.12, 0.28, 0.12]} />
                <meshLambertMaterial color={mode === 'night' ? '#2C263E' : '#A95C4C'} />
              </mesh>
              {/* Warm Glowing Amber Attic / Upper Windows Facing Mochi's Bedroom (+Z) */}
              <mesh position={[-0.15, 0.28, 0.315]}>
                <planeGeometry args={[0.13, 0.15]} />
                <meshBasicMaterial
                  color={isWarmWindows ? '#FFD685' : '#CFE6F7'}
                />
              </mesh>
              <mesh position={[0.15, 0.28, 0.315]}>
                <planeGeometry args={[0.13, 0.15]} />
                <meshBasicMaterial
                  color={isWarmWindows ? '#FFD685' : '#CFE6F7'}
                />
              </mesh>
              {palette.windowGlowOpacity > 0.3 && (
                <sprite position={[0, 0.28, 0.35]} scale={[0.56, 0.42, 1]}>
                  <spriteMaterial
                    map={glowTex}
                    color="#FFB958"
                    transparent
                    opacity={palette.windowGlowOpacity * 0.55}
                    blending={THREE.AdditiveBlending}
                    depthWrite={false}
                  />
                </sprite>
              )}
            </group>
          ))}
        </group>

        {/* LAYER 3 (MID-NEAR: Z = -3.08m .. -3.58m Swaying 3D Tree Canopies Framing Window) */}
        <group ref={treeGroupRef} name="MidNearTreeCanopies">
          {TREE_CANOPY_SPECS.map((tr, idx) => (
            <group key={`tree-${idx}`} position={[tr.x, tr.y, tr.z]} scale={tr.scale}>
              {tr.hasTrunk && (
                <mesh position={[0, -0.45, 0]}>
                  <cylinderGeometry args={[0.055, 0.08, 0.68, 10]} />
                  <meshLambertMaterial color={mode === 'night' ? '#221C2B' : '#7C5842'} />
                </mesh>
              )}
              <mesh position={[0, 0.06, 0]}>
                <sphereGeometry args={[0.34, 16, 14]} />
                <meshLambertMaterial color={palette.foliageMain} />
              </mesh>
              <mesh position={[-0.2, -0.06, 0.08]}>
                <sphereGeometry args={[0.26, 14, 12]} />
                <meshLambertMaterial color={palette.foliageAccent} />
              </mesh>
              <mesh position={[0.22, -0.04, 0.06]}>
                <sphereGeometry args={[0.25, 14, 12]} />
                <meshLambertMaterial color={palette.foliageMain} />
              </mesh>
              <mesh position={[0.04, 0.24, 0.05]}>
                <sphereGeometry args={[0.23, 14, 12]} />
                <meshLambertMaterial color={palette.foliageAccent} />
              </mesh>
            </group>
          ))}
        </group>

        {/* MORNING / SAKURA: Warm Morning Sun Glow + Floating 3D Sakura Petals */}
        {mode === 'morning' && (
          <>
            <sprite position={[0.72, 1.92, -7.6]} scale={[3.2, 3.2, 1]}>
              <spriteMaterial
                map={glowTex}
                color="#FFF5E6"
                transparent
                opacity={0.78}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </sprite>
            <instancedMesh ref={petalsMeshRef} args={[undefined, undefined, petalSeeds.length]}>
              <circleGeometry args={[1, 6]} />
              <meshBasicMaterial
                color="#FFB8CC"
                side={THREE.DoubleSide}
                transparent
                opacity={0.88}
              />
            </instancedMesh>
          </>
        )}

        {/* SUNSET: Glowing 3D Setting Sun Disc in Far Sky Layer (Z = -7.8) */}
        {mode === 'sunset' && (
          <group position={[0.66, 1.56, -7.8]}>
            <mesh>
              <sphereGeometry args={[0.58, 28, 28]} />
              <meshBasicMaterial color="#FFE8A8" />
            </mesh>
            <sprite scale={[3.4, 3.4, 1]}>
              <spriteMaterial
                map={glowTex}
                color="#FF9E54"
                transparent
                opacity={0.85}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </sprite>
          </group>
        )}

        {/* NIGHT / STARRY: Glowing 3D Crescent Moon at [0.68, 1.72, -7.8] & Circular Starfield */}
        {mode === 'night' && (
          <>
            <group position={[0.68, 1.72, -7.8]} rotation={[0.03, -0.14, -0.22]} scale={1.95}>
              <mesh geometry={crescentGeo}>
                <meshStandardMaterial
                  color="#FFFDF0"
                  emissive="#FFE8AC"
                  emissiveIntensity={1.35}
                  roughness={0.22}
                />
              </mesh>
              <sprite position={[-0.03, -0.01, -0.04]} scale={[1.22, 1.22, 1]}>
                <spriteMaterial
                  map={glowTex}
                  color="#FFE9B0"
                  transparent
                  opacity={0.65}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                />
              </sprite>
            </group>

            <points ref={starPointsRef} geometry={starData.geo}>
              <pointsMaterial
                size={0.22}
                map={starDotTex}
                vertexColors
                transparent
                alphaTest={0.02}
                opacity={0.95}
                sizeAttenuation
                depthWrite={false}
                blending={THREE.AdditiveBlending}
              />
            </points>
          </>
        )}

        {/* RAINY: Animated 3D Falling Rain Streaks Outside Window */}
        {mode === 'rainy' && (
          <lineSegments ref={rainLinesRef} geometry={rainData.geo}>
            <lineBasicMaterial color="#D6E6FA" transparent opacity={0.48} />
          </lineSegments>
        )}
      </group>
    </group>
  );
};
