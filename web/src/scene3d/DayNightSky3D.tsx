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
}

const SKY_PALETTES: Record<SkyVisualMode, SkyPalette> = {
  morning: {
    canvasBg: '#F6E8DE',
    zenith: '#93CCF2',
    mid: '#FBD7E0',
    horizon: '#FFF4E4',
    hemiSky: '#FFF6FA',
    hemiGround: '#DFBE9F',
    hemiIntensity: 0.94,
    sunPos: [1.18, 2.75, -4.2],
    sunColor: '#FFF1DE',
    sunIntensity: 1.88,
    fillColor: '#FFF7EF',
    fillIntensity: 0.5,
    deskLampIntensity: 0.12,
    cloudColor: '#FFFFFF',
    cloudEmissive: '#FFE8EE',
  },
  sunset: {
    canvasBg: '#F1DDC7',
    zenith: '#7A63A3',
    mid: '#F48C64',
    horizon: '#FFD686',
    hemiSky: '#FFE2BA',
    hemiGround: '#C99066',
    hemiIntensity: 0.84,
    sunPos: [1.32, 2.08, -4.45],
    sunColor: '#FFB765',
    sunIntensity: 2.25,
    fillColor: '#FFEAD2',
    fillIntensity: 0.46,
    deskLampIntensity: 0.45,
    cloudColor: '#FFD6B8',
    cloudEmissive: '#F78D5C',
  },
  night: {
    canvasBg: '#171B32',
    zenith: '#090E24',
    mid: '#162047',
    horizon: '#283668',
    hemiSky: '#8FA8E8',
    hemiGround: '#3D314A',
    hemiIntensity: 0.52,
    sunPos: [1.12, 2.55, -4.2],
    sunColor: '#9AB8F5',
    sunIntensity: 0.66,
    fillColor: '#8CA2DC',
    fillIntensity: 0.24,
    deskLampIntensity: 1.8,
    cloudColor: '#313E6E',
    cloudEmissive: '#141C3B',
  },
  rainy: {
    canvasBg: '#293447',
    zenith: '#1E2B42',
    mid: '#3E5473',
    horizon: '#6E86A3',
    hemiSky: '#94AECB',
    hemiGround: '#4C3A38',
    hemiIntensity: 0.56,
    sunPos: [1.05, 2.85, -4.2],
    sunColor: '#BED3F0',
    sunIntensity: 0.68,
    fillColor: '#B5C8E4',
    fillIntensity: 0.28,
    deskLampIntensity: 1.75,
    cloudColor: '#697F9C',
    cloudEmissive: '#324259',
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

export const DayNightSky3D: React.FC<DayNightSky3DProps> = ({
  theme,
  isNightRoutine = false,
  hasStarLamp = false,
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

  const skyUniforms = useMemo(
    () => ({
      uZenith: { value: new THREE.Color(palette.zenith) },
      uMid: { value: new THREE.Color(palette.mid) },
      uHorizon: { value: new THREE.Color(palette.horizon) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Curved exterior sky vista geometry situated strictly at Z < -2.45
  const vistaGeometry = useMemo(() => {
    const widthSegs = 32;
    const heightSegs = 16;
    const geo = new THREE.PlaneGeometry(14.5, 7.6, widthSegs, heightSegs);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const normX = x / 7.25;
      const curveZ = -5.6 + normX * normX * 2.6;
      pos.setZ(i, curveZ);
    }
    geo.computeVertexNormals();
    return geo;
  }, []);

  const crescentGeo = useMemo(() => createCrescentMoonGeometry(), []);
  const glowTex = useMemo(() => createRadialGlowTexture(), []);
  const starDotTex = useMemo(() => createSoftStarDotTexture(), []);

  // Fluffy 3D cloud clusters (Z = -3.6 .. -4.8)
  const cloudGroupRef = useRef<THREE.Group | null>(null);
  const cloudSeeds = useMemo(
    () => [
      { id: 0, baseX: -1.4, y: 2.05, z: -4.15, scale: 0.88, speed: 0.075 },
      { id: 1, baseX: 0.35, y: 1.32, z: -4.45, scale: 0.76, speed: 0.062 },
      { id: 2, baseX: 2.15, y: 1.82, z: -3.85, scale: 0.82, speed: 0.088 },
    ],
    [],
  );

  // Soft circular twinkling 3D stars for Night mode (Z = -3.5 .. -5.2)
  const starPointsRef = useRef<THREE.Points | null>(null);
  const starData = useMemo(() => {
    const count = 145;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      // Bound stars behind Wall_Back (Y <= 2.42, X in [-1.5, 2.05]) so they shine exclusively through the window panes
      const inWindowBand = i < 105;
      const x = inWindowBand ? -0.45 + Math.random() * 2.05 : -1.45 + Math.random() * 3.45;
      const y = inWindowBand ? 0.62 + Math.random() * 1.62 : 0.56 + Math.random() * 1.84;
      const normX = Math.min(1, Math.abs(x) / 6.2);
      const z = (inWindowBand ? -3.65 : -4.6) + normX * normX * 0.8 - Math.random() * 0.45;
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

  // Floating 3D Sakura Petals for Morning / Sakura mode (Z = -2.35 .. -3.5)
  const petalsMeshRef = useRef<THREE.InstancedMesh | null>(null);
  const petalDummy = useMemo(() => new THREE.Object3D(), []);
  const petalSeeds = useMemo(
    () =>
      Array.from({ length: 36 }, (_, i) => ({
        x: -1.1 + (i / 36) * 2.9 + (Math.random() - 0.5) * 0.25,
        y: 0.45 + Math.random() * 1.95,
        z: -2.36 - Math.random() * 1.15,
        vy: 0.24 + Math.random() * 0.22,
        vx: 0.16 + Math.random() * 0.18,
        phase: Math.random() * Math.PI * 2,
        rotSpeed: 1.2 + Math.random() * 1.6,
        scale: 0.03 + Math.random() * 0.02,
      })),
    [],
  );

  // Animated 3D Rain Streaks outside window for Rainy mode (Z = -2.34 .. -4.1)
  const rainLinesRef = useRef<THREE.LineSegments | null>(null);
  const rainData = useMemo(() => {
    const count = 175;
    const positions = new Float32Array(count * 6);
    const speeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const x = -1.25 + Math.random() * 3.15;
      const y = 0.4 + Math.random() * 2.12;
      const z = -2.35 - Math.random() * 1.55;
      const len = 0.2 + Math.random() * 0.14;
      positions[i * 6] = x;
      positions[i * 6 + 1] = y;
      positions[i * 6 + 2] = z;
      positions[i * 6 + 3] = x - 0.045;
      positions[i * 6 + 4] = y - len;
      positions[i * 6 + 5] = z;
      speeds[i] = 5.6 + Math.random() * 2.8;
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

    // 1. Smoothly transition scene clear background & sky shader gradient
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

    // 2. Smoothly transition Three.js lights
    if (hemiRef.current) {
      targetColors.hemiSky.set(palette.hemiSky);
      targetColors.hemiGround.set(palette.hemiGround);
      hemiRef.current.color.lerp(targetColors.hemiSky, lerpAlpha);
      hemiRef.current.groundColor.lerp(targetColors.hemiGround, lerpAlpha);
      hemiRef.current.intensity = THREE.MathUtils.lerp(
        hemiRef.current.intensity,
        palette.hemiIntensity,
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
        palette.sunIntensity,
        lerpAlpha,
      );
    }

    if (fillLightRef.current) {
      targetColors.fill.set(palette.fillColor);
      fillLightRef.current.color.lerp(targetColors.fill, lerpAlpha);
      fillLightRef.current.intensity = THREE.MathUtils.lerp(
        fillLightRef.current.intensity,
        palette.fillIntensity,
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

    // 3. Drift 3D exterior clouds
    if (cloudGroupRef.current) {
      const children = cloudGroupRef.current.children;
      for (let i = 0; i < children.length; i++) {
        const seed = cloudSeeds[i];
        if (!seed) continue;
        const span = 8.2;
        const wrappedX = ((((seed.baseX + elapsed * seed.speed + 4.1) % span) + span) % span) - 4.1;
        children[i].position.set(
          wrappedX,
          seed.y + Math.sin(elapsed * 0.5 + seed.id) * 0.035,
          seed.z,
        );
      }
    }

    // 4. Twinkle soft circular night stars
    if (mode === 'night' && starPointsRef.current) {
      const colAttr = starData.geo.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < starData.count; i++) {
        const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 2.0 + starData.phases[i]);
        colAttr.setXYZ(i, twinkle * 0.96, twinkle * 0.97, twinkle);
      }
      colAttr.needsUpdate = true;
    }

    // 5. Float 3D sakura petals outside window
    if (mode === 'morning' && petalsMeshRef.current) {
      for (let i = 0; i < petalSeeds.length; i++) {
        const p = petalSeeds[i];
        p.y -= p.vy * dt;
        p.x += (p.vx + Math.sin(elapsed * 1.4 + p.phase) * 0.14) * dt;
        if (p.y < 0.35 || p.x > 2.05) {
          p.y = 2.34 + Math.random() * 0.2;
          p.x = -1.15 + Math.random() * 2.5;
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

    // 6. Animate 3D falling rain streaks outside window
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

        if (arr[idx + 4] < 0.32) {
          const resetX = -1.15 + Math.random() * 3.05;
          const resetY = 2.36 + Math.random() * 0.2;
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

  return (
    <group name="DayNightSky3D">
      {/* Serene Time-of-Day Hemisphere Room Fill */}
      <hemisphereLight
        ref={hemiRef}
        args={[palette.hemiSky, palette.hemiGround, palette.hemiIntensity]}
      />

      {/* Primary Window Sun / Moon Directional Light (normalBias=0.04 eliminates hood self-shadow striping!) */}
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
        shadow-camera-far={13}
        shadow-camera-left={-3.3}
        shadow-camera-right={3.3}
        shadow-camera-top={3.3}
        shadow-camera-bottom={-3.3}
      />

      {/* Gentle Cutaway Fill */}
      <directionalLight
        ref={fillLightRef}
        position={[2.8, 2.15, 3.6]}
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

      {/* ================= 3D EXTERIOR SKY VISTA (Strictly Z < -2.3) ================= */}
      <group name="ExteriorWindowVista">
        {/* Curved Panoramic Gradient Sky Dome */}
        <mesh geometry={vistaGeometry} position={[0.55, 1.55, 0]} receiveShadow={false}>
          <shaderMaterial
            uniforms={skyUniforms}
            side={THREE.DoubleSide}
            depthWrite={true}
            vertexShader={`
              varying vec2 vUv;
              void main() {
                vUv = uv;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
              }
            `}
            fragmentShader={`
              uniform vec3 uZenith;
              uniform vec3 uMid;
              uniform vec3 uHorizon;
              varying vec2 vUv;
              void main() {
                float h = clamp(vUv.y, 0.0, 1.0);
                vec3 col = h < 0.48
                  ? mix(uHorizon, uMid, smoothstep(0.05, 0.48, h))
                  : mix(uMid, uZenith, smoothstep(0.48, 0.96, h));
                gl_FragColor = vec4(col, 1.0);
              }
            `}
          />
        </mesh>

        {/* Soft Distant Horizon Hills Outside Window */}
        <group position={[0.55, -0.28, -4.95]}>
          <mesh position={[-1.4, 0.12, 0]} scale={[2.6, 0.62, 0.4]}>
            <sphereGeometry args={[1, 24, 16]} />
            <meshBasicMaterial
              color={
                mode === 'night'
                  ? '#111834'
                  : mode === 'rainy'
                    ? '#354863'
                    : mode === 'sunset'
                      ? '#B86A6B'
                      : '#B9D6CC'
              }
            />
          </mesh>
          <mesh position={[1.55, 0.08, -0.15]} scale={[2.9, 0.58, 0.4]}>
            <sphereGeometry args={[1, 24, 16]} />
            <meshBasicMaterial
              color={
                mode === 'night'
                  ? '#0E142D'
                  : mode === 'rainy'
                    ? '#2E3F58'
                    : mode === 'sunset'
                      ? '#9E5968'
                      : '#A9C8C2'
              }
            />
          </mesh>
        </group>

        {/* Drifting 3D Fluffy Clouds */}
        <group ref={cloudGroupRef}>
          {cloudSeeds.map((c) => (
            <group
              key={c.id}
              position={[c.baseX, c.y, c.z]}
              scale={c.scale * (mode === 'night' ? 0.78 : 1)}
            >
              <mesh position={[0, 0, 0]} scale={[1.25, 0.72, 0.65]}>
                <sphereGeometry args={[0.32, 16, 14]} />
                <meshLambertMaterial
                  color={palette.cloudColor}
                  emissive={palette.cloudEmissive}
                  emissiveIntensity={mode === 'sunset' ? 0.38 : 0.15}
                  transparent
                  opacity={mode === 'night' ? 0.28 : 0.9}
                />
              </mesh>
              <mesh position={[-0.26, -0.05, 0.04]} scale={[1.0, 0.65, 0.6]}>
                <sphereGeometry args={[0.25, 14, 12]} />
                <meshLambertMaterial
                  color={palette.cloudColor}
                  emissive={palette.cloudEmissive}
                  emissiveIntensity={mode === 'sunset' ? 0.34 : 0.14}
                  transparent
                  opacity={mode === 'night' ? 0.25 : 0.88}
                />
              </mesh>
              <mesh position={[0.28, -0.05, 0.03]} scale={[1.05, 0.64, 0.58]}>
                <sphereGeometry args={[0.24, 14, 12]} />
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

        {/* MORNING / SAKURA: Warm Morning Sun Glow + Floating 3D Sakura Petals */}
        {mode === 'morning' && (
          <>
            <sprite position={[0.85, 1.85, -3.65]} scale={[1.55, 1.55, 1]}>
              <spriteMaterial
                map={glowTex}
                color="#FFF5E6"
                transparent
                opacity={0.75}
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

        {/* SUNSET: Glowing 3D Setting Sun Disc Framed Through Window */}
        {mode === 'sunset' && (
          <group position={[0.74, 1.46, -3.6]}>
            <mesh>
              <sphereGeometry args={[0.32, 28, 28]} />
              <meshBasicMaterial color="#FFE8A8" />
            </mesh>
            <sprite scale={[1.85, 1.85, 1]}>
              <spriteMaterial
                map={glowTex}
                color="#FF9E54"
                transparent
                opacity={0.82}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
              />
            </sprite>
          </group>
        )}

        {/* NIGHT / STARRY: Visible Glowing 3D Crescent Moon at [0.72, 1.62, -3.15] & Soft Circular Stars */}
        {mode === 'night' && (
          <>
            <group position={[0.72, 1.62, -3.15]} rotation={[0.03, -0.14, -0.22]}>
              <mesh geometry={crescentGeo}>
                <meshStandardMaterial
                  color="#FFFDF0"
                  emissive="#FFE8AC"
                  emissiveIntensity={1.35}
                  roughness={0.22}
                />
              </mesh>
              <sprite position={[-0.03, -0.01, -0.04]} scale={[1.18, 1.18, 1]}>
                <spriteMaterial
                  map={glowTex}
                  color="#FFE9B0"
                  transparent
                  opacity={0.62}
                  blending={THREE.AdditiveBlending}
                  depthWrite={false}
                />
              </sprite>
            </group>

            <points ref={starPointsRef} geometry={starData.geo}>
              <pointsMaterial
                size={0.115}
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
