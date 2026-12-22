import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { SkyVisualMode } from './DayNightSky3D';
import { useHotGLTF } from './gltfHotLoader';
import { clampToWalkableFloor } from './navPathfinder';
import {
  GIFT_3D_ANCHORS,
  ROOM_ANCHORS,
  ROOM_BOUNDS,
  type RoomAnchorId,
} from './roomContract';

export interface BedroomModel3DProps {
  placedGifts: string[];
  activeAnchorId: RoomAnchorId;
  skyMode?: SkyVisualMode;
  isMochiInBed?: boolean;
  isMochiGaming?: boolean;
  onGiActiveChange?: (active: boolean) => void;
  onSelectAnchor: (anchorId: RoomAnchorId) => void;
  onSelectFloorPoint: (point: [number, number, number]) => void;
  onTapWardrobe?: () => void;
  onTapGift?: (giftId: string) => void;
}

interface GroundRipple {
  id: number;
  x: number;
  y: number;
  z: number;
  bornAt: number;
}

type GiSlotKey = 'morning' | 'sunset' | 'night';

const GI_LIGHTMAP_FILES: Record<GiSlotKey, string> = {
  morning: 'lightmaps/room_gi_morning.png',
  sunset: 'lightmaps/room_gi_sunset.png',
  night: 'lightmaps/room_gi_night.png',
};

const GI_INTENSITY_BY_SKY: Record<SkyVisualMode, number> = {
  morning: 1.28,
  sunset: 1.34,
  night: 0.44,
  rainy: 0.62,
};

const GI_TINT_BY_SKY: Record<SkyVisualMode, string> = {
  morning: '#FFFFFF',
  sunset: '#FFFFFF',
  night: '#C6D0F0',
  rainy: '#DCE4F2',
};

const PNG_MAGIC_BE = 0x89504e47; // '\x89PNG'

const cachedGiTextures = new Map<GiSlotKey, THREE.Texture>();
const attemptedGiSlots = new Set<GiSlotKey>();
const inflightGiLoads = new Map<GiSlotKey, Promise<THREE.Texture | null>>();

function candidateLightmapUrls(relPath: string): string[] {
  const clean = relPath.replace(/^\.?\/?(models\/)?/, '');
  return [`./models/${clean}`, `/models/${clean}`];
}

async function decodePngBufferToTexture(buffer: ArrayBuffer): Promise<THREE.Texture | null> {
  const blob = new Blob([buffer], { type: 'image/png' });

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: 'none' });
      const tex = new THREE.Texture(bitmap);
      configureGiLightmapTexture(tex);
      return tex;
    } catch {
      // Fall through to HTMLImageElement decode fallback
    }
  }

  return await new Promise<THREE.Texture | null>((resolve) => {
    const objUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      const tex = new THREE.Texture(img);
      configureGiLightmapTexture(tex);
      resolve(tex);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };
    img.src = objUrl;
  });
}

function configureGiLightmapTexture(tex: THREE.Texture): void {
  tex.flipY = false;
  tex.channel = 1; // Bind to Three.js r170 `uv1` (`TEXCOORD_1`)
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
}

async function loadGiLightmapSlot(slot: GiSlotKey): Promise<THREE.Texture | null> {
  const existing = cachedGiTextures.get(slot);
  if (existing) return existing;
  if (attemptedGiSlots.has(slot) && !inflightGiLoads.has(slot)) {
    return null;
  }

  const inflight = inflightGiLoads.get(slot);
  if (inflight) return inflight;

  attemptedGiSlots.add(slot);

  const task = (async () => {
    const urls = candidateLightmapUrls(GI_LIGHTMAP_FILES[slot]);
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          cache: 'default',
        });
        if (!res.ok) continue;

        const buffer = await res.arrayBuffer();
        if (buffer.byteLength < 32) continue;

        // Validate PNG binary header so Vite SPA HTML fallbacks never log console errors
        const sig = new DataView(buffer).getUint32(0, false);
        if (sig !== PNG_MAGIC_BE) continue;

        const decoded = await decodePngBufferToTexture(buffer);
        if (decoded) {
          decoded.name = `CyclesGI_${slot}`;
          cachedGiTextures.set(slot, decoded);
          return decoded;
        }
      } catch {
        // Quietly continue if lightmap is unavailable
      }
    }
    return null;
  })();

  inflightGiLoads.set(slot, task);
  try {
    return await task;
  } finally {
    inflightGiLoads.delete(slot);
  }
}

function useHotGiLightmaps(): Record<GiSlotKey, THREE.Texture | null> {
  const [, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const allSlots: GiSlotKey[] = ['morning', 'sunset', 'night'];
    const missing = allSlots.filter(
      (s) => !cachedGiTextures.has(s) && !attemptedGiSlots.has(s),
    );
    if (missing.length === 0) return;

    void Promise.all(missing.map((s) => loadGiLightmapSlot(s))).then((loaded) => {
      if (cancelled) return;
      if (loaded.some((tex) => tex !== null)) {
        setVersion((v) => v + 1);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  return {
    morning: cachedGiTextures.get('morning') ?? null,
    sunset: cachedGiTextures.get('sunset') ?? null,
    night: cachedGiTextures.get('night') ?? null,
  };
}

const GIFT_NODE_MAP: Record<string, string> = {
  teddy_bear: 'Gift_teddy_bear',
  lop_bunny: 'Gift_lop_bunny',
  retro_console: 'Gift_retro_console',
  star_lamp: 'Gift_star_lamp',
};

const FURNITURE_HIT_ZONES: {
  anchorId: Exclude<RoomAnchorId, 'center'>;
  pos: [number, number, number];
  size: [number, number, number];
  ripplePos: [number, number, number];
}[] = [
  {
    anchorId: 'desk',
    pos: [-1.62, 0.46, 1.0],
    size: [1.05, 0.92, 1.24],
    ripplePos: [-0.74, 0.01, 1.0],
  },
  {
    anchorId: 'pc_desk',
    pos: [1.72, 0.62, 0.55],
    size: [0.95, 1.15, 1.35],
    ripplePos: [0.68, 0.01, 0.55],
  },
  {
    anchorId: 'bed',
    pos: [-1.49, 0.34, -0.9],
    size: [1.32, 0.68, 1.96],
    ripplePos: [-0.48, 0.01, -0.82],
  },
  {
    anchorId: 'window',
    pos: [0.55, 1.32, -1.82],
    size: [1.62, 1.56, 0.38],
    ripplePos: [0.55, 0.01, -1.18],
  },
  {
    anchorId: 'cushion',
    pos: [0.36, 0.14, 0.52],
    size: [0.76, 0.28, 0.76],
    ripplePos: [0.12, 0.01, 0.48],
  },
  {
    anchorId: 'wardrobe',
    pos: [1.82, 0.96, -1.44],
    size: [0.72, 1.92, 0.92],
    ripplePos: [1.18, 0.01, -1.24],
  },
];

function isTransparentGlassMesh(obj: THREE.Mesh): boolean {
  if (/glass|pane|beam|halo|glow/i.test(obj.name)) return true;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  return mats.some((m) => Boolean(m && m.transparent && m.opacity < 0.82));
}

function isDynamicToggleRoomProp(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    const n = cur.name || '';
    if (
      /^Bed_Quilt/i.test(n) ||
      /^PC_Headset_OnStand/i.test(n) ||
      /^PC_Monitor_Screen/i.test(n) ||
      /^Gift_/i.test(n)
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

const GroundRippleEffect: React.FC<{
  ripple: GroundRipple;
  onDone: (id: number) => void;
}> = ({ ripple, onDone }) => {
  const outerRef = useRef<THREE.Mesh | null>(null);
  const innerRef = useRef<THREE.Mesh | null>(null);
  const outerMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const innerMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const elapsedRef = useRef(0);
  const doneRef = useRef(false);

  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05);
    elapsedRef.current += dt;
    const duration = 0.72;
    const t = Math.min(1, elapsedRef.current / duration);
    const ease = 1 - Math.pow(1 - t, 3);

    if (outerRef.current && outerMatRef.current) {
      const s = 0.35 + ease * 1.15;
      outerRef.current.scale.set(s, s, 1);
      outerMatRef.current.opacity = (1 - t) * 0.82;
    }

    if (innerRef.current && innerMatRef.current) {
      const s2 = 0.2 + ease * 0.72;
      innerRef.current.scale.set(s2, s2, 1);
      innerMatRef.current.opacity = (1 - t) * 0.55;
    }

    if (t >= 1 && !doneRef.current) {
      doneRef.current = true;
      onDone(ripple.id);
    }
  });

  return (
    <group position={[ripple.x, ripple.y, ripple.z]}>
      <mesh ref={outerRef} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5}>
        <ringGeometry args={[0.26, 0.34, 36]} />
        <meshBasicMaterial
          ref={outerMatRef}
          color="#F6A94B"
          transparent
          opacity={0.82}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh ref={innerRef} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5}>
        <circleGeometry args={[0.22, 28]} />
        <meshBasicMaterial
          ref={innerMatRef}
          color="#FFF2D6"
          transparent
          opacity={0.5}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};

/**
 * Miniature 3D placed gift props used in procedural stand-in or if not embedded in `cozy_bedroom.glb`.
 */
const ProceduralGiftProp3D: React.FC<{
  giftId: string;
  onTap?: () => void;
  onRecordDown: (e: ThreeEvent<PointerEvent>) => void;
  isTapGesture: (e: ThreeEvent<MouseEvent>) => boolean;
}> = ({ giftId, onTap, onRecordDown, isTapGesture }) => {
  const spec = GIFT_3D_ANCHORS[giftId];
  if (!spec) return null;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (!isTapGesture(e)) return;
    e.stopPropagation();
    onTap?.();
  };

  return (
    <group
      position={spec.pos}
      rotation={[0, spec.rotY, 0]}
      scale={spec.scale}
      onPointerDown={onRecordDown}
      onClick={handleClick}
    >
      {giftId === 'teddy_bear' && (
        <group>
          <mesh position={[0, 0.28, 0]} castShadow receiveShadow>
            <sphereGeometry args={[0.28, 18, 16]} />
            <meshStandardMaterial color="#C88B5A" roughness={0.85} />
          </mesh>
          <mesh position={[0, 0.66, 0.02]} castShadow receiveShadow>
            <sphereGeometry args={[0.23, 18, 16]} />
            <meshStandardMaterial color="#D29664" roughness={0.85} />
          </mesh>
          <mesh position={[-0.17, 0.84, 0]} castShadow>
            <sphereGeometry args={[0.085, 12, 12]} />
            <meshStandardMaterial color="#B87A4B" roughness={0.85} />
          </mesh>
          <mesh position={[0.17, 0.84, 0]} castShadow>
            <sphereGeometry args={[0.085, 12, 12]} />
            <meshStandardMaterial color="#B87A4B" roughness={0.85} />
          </mesh>
          <mesh position={[0, 0.63, 0.21]}>
            <sphereGeometry args={[0.08, 12, 12]} />
            <meshStandardMaterial color="#F7E3CC" roughness={0.75} />
          </mesh>
        </group>
      )}

      {giftId === 'lop_bunny' && (
        <group>
          <mesh position={[0, 0.26, 0]} castShadow receiveShadow>
            <sphereGeometry args={[0.26, 18, 16]} />
            <meshStandardMaterial color="#FCEEF2" roughness={0.82} />
          </mesh>
          <mesh position={[0, 0.62, 0.02]} castShadow receiveShadow>
            <sphereGeometry args={[0.22, 18, 16]} />
            <meshStandardMaterial color="#FFF5F7" roughness={0.82} />
          </mesh>
          <mesh position={[-0.22, 0.56, 0.02]} rotation={[0, 0, 0.28]} scale={[0.35, 1, 0.45]} castShadow>
            <sphereGeometry args={[0.22, 12, 12]} />
            <meshStandardMaterial color="#FAD2DC" roughness={0.82} />
          </mesh>
          <mesh position={[0.22, 0.56, 0.02]} rotation={[0, 0, -0.28]} scale={[0.35, 1, 0.45]} castShadow>
            <sphereGeometry args={[0.22, 12, 12]} />
            <meshStandardMaterial color="#FAD2DC" roughness={0.82} />
          </mesh>
        </group>
      )}

      {giftId === 'retro_console' && (
        <group>
          <mesh position={[0, 0.08, 0]} rotation={[-0.35, 0, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.56, 0.14, 0.82]} />
            <meshStandardMaterial color="#F5B86E" roughness={0.5} />
          </mesh>
          <mesh position={[0, 0.15, -0.1]} rotation={[-0.35, 0, 0]}>
            <boxGeometry args={[0.42, 0.03, 0.36]} />
            <meshStandardMaterial color="#7CC6B8" emissive="#4FA898" emissiveIntensity={0.45} />
          </mesh>
        </group>
      )}

      {giftId === 'star_lamp' && (
        <group>
          <mesh position={[0, 0.2, 0]} castShadow>
            <octahedronGeometry args={[0.32, 0]} />
            <meshStandardMaterial
              color="#FFE89C"
              emissive="#FFCA58"
              emissiveIntensity={1.25}
              roughness={0.3}
            />
          </mesh>
        </group>
      )}
    </group>
  );
};

/**
 * Cozy procedural 4-wall + ceiling bedroom stand-in built to exact `roomContract.ts` coordinates.
 * Rendered ONLY while `/models/cozy_bedroom.glb` is not yet on disk.
 */
const ProceduralBedroomStandIn: React.FC<{
  isMochiInBed: boolean;
  isMochiGaming: boolean;
}> = ({ isMochiInBed, isMochiGaming }) => {
  const wallLeftRef = useRef<THREE.Group | null>(null);
  const wallRightRef = useRef<THREE.Group | null>(null);
  const wallFrontRef = useRef<THREE.Group | null>(null);
  const wallBackRef = useRef<THREE.Group | null>(null);
  const ceilingRef = useRef<THREE.Group | null>(null);

  useFrame(({ camera }) => {
    if (wallFrontRef.current) wallFrontRef.current.visible = camera.position.z < 0.45;
    if (wallRightRef.current) wallRightRef.current.visible = camera.position.x < 1.55;
    if (wallLeftRef.current) wallLeftRef.current.visible = camera.position.x > -1.55;
    if (wallBackRef.current) wallBackRef.current.visible = camera.position.z > -1.35;
    if (ceilingRef.current) ceilingRef.current.visible = camera.position.y < 2.42;
  });

  return (
    <group name="ProceduralBedroomStandIn">
      {/* Warm Oak Diorama Floor Slab */}
      <mesh position={[0, -0.06, 0]} receiveShadow>
        <boxGeometry args={[4.52, 0.12, 3.96]} />
        <meshStandardMaterial color="#D9AD82" roughness={0.78} />
      </mesh>

      {/* Center Woven Cream Rug */}
      <mesh position={[0.05, 0.004, 0.22]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[1.08, 40]} />
        <meshStandardMaterial color="#FAF0E2" roughness={0.92} />
      </mesh>

      {/* Left Wall (X = -2.2) */}
      <group ref={wallLeftRef}>
        <mesh position={[-2.2, 1.32, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.12, 2.66, 3.92]} />
          <meshStandardMaterial color="#F7EBDD" roughness={0.88} />
        </mesh>
        <mesh position={[-2.13, 0.08, 0]} receiveShadow>
          <boxGeometry args={[0.03, 0.16, 3.84]} />
          <meshStandardMaterial color="#C89668" roughness={0.75} />
        </mesh>
      </group>

      {/* Right Wall (X = +2.2) */}
      <group ref={wallRightRef}>
        <mesh position={[2.2, 1.32, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.12, 2.66, 3.92]} />
          <meshStandardMaterial color="#F7EBDD" roughness={0.88} />
        </mesh>
        <mesh position={[2.13, 0.08, 0]} receiveShadow>
          <boxGeometry args={[0.03, 0.16, 3.84]} />
          <meshStandardMaterial color="#C89668" roughness={0.75} />
        </mesh>
      </group>

      {/* Front Wall (Z = +1.9) */}
      <group ref={wallFrontRef}>
        <mesh position={[0, 1.32, 1.92]} castShadow receiveShadow>
          <boxGeometry args={[4.52, 2.66, 0.12]} />
          <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
        </mesh>
      </group>

      {/* Wood-Beam Ceiling (Y = 2.65) */}
      <group ref={ceilingRef}>
        <mesh position={[0, 2.68, 0]} receiveShadow>
          <boxGeometry args={[4.52, 0.1, 3.96]} />
          <meshStandardMaterial color="#FAF1E6" roughness={0.9} />
        </mesh>
        {[-1.2, 0, 1.2].map((bx) => (
          <mesh key={bx} position={[bx, 2.59, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.12, 0.1, 3.86]} />
            <meshStandardMaterial color="#C89668" roughness={0.76} />
          </mesh>
        ))}
      </group>

      {/* Back Wall (Z = -1.94) with Open Window Cutout at [0.55, 1.4, -1.9] */}
      <group ref={wallBackRef}>
        <mesh position={[-1.25, 1.32, -1.94]} castShadow receiveShadow>
          <boxGeometry args={[2.0, 2.66, 0.12]} />
          <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
        </mesh>
        <mesh position={[1.8, 1.32, -1.94]} castShadow receiveShadow>
          <boxGeometry args={[0.9, 2.66, 0.12]} />
          <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
        </mesh>
        <mesh position={[0.55, 0.3, -1.94]} castShadow receiveShadow>
          <boxGeometry args={[1.62, 0.72, 0.12]} />
          <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
        </mesh>
        <mesh position={[0.55, 2.4, -1.94]} castShadow receiveShadow>
          <boxGeometry args={[1.62, 0.5, 0.12]} />
          <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
        </mesh>

        {/* Wooden Window Frame & Mullions */}
        <group position={[0.55, 1.4, -1.9]}>
          <mesh position={[0, -0.74, 0.05]} castShadow receiveShadow>
            <boxGeometry args={[1.72, 0.06, 0.24]} />
            <meshStandardMaterial color="#C89263" roughness={0.68} />
          </mesh>
          <mesh position={[0, 0, 0]} castShadow>
            <boxGeometry args={[0.045, 1.48, 0.06]} />
            <meshStandardMaterial color="#D4A074" roughness={0.68} />
          </mesh>
          <mesh position={[0, 0.04, 0]} castShadow>
            <boxGeometry args={[1.58, 0.045, 0.06]} />
            <meshStandardMaterial color="#D4A074" roughness={0.68} />
          </mesh>
        </group>
      </group>

      {/* 1. Cozy Single Bed with Dual-State Quilt */}
      <group name="StandIn_Bed">
        <mesh position={[-1.49, 0.14, -0.89]} castShadow receiveShadow>
          <boxGeometry args={[1.26, 0.24, 1.9]} />
          <meshStandardMaterial color="#C99364" roughness={0.74} />
        </mesh>
        <mesh position={[-1.49, 0.52, -1.81]} castShadow receiveShadow>
          <boxGeometry args={[1.26, 0.62, 0.08]} />
          <meshStandardMaterial color="#BE8758" roughness={0.74} />
        </mesh>
        <mesh position={[-1.49, 0.32, -0.88]} castShadow receiveShadow>
          <boxGeometry args={[1.2, 0.14, 1.82]} />
          <meshStandardMaterial color="#FFF8EE" roughness={0.88} />
        </mesh>
        {isMochiInBed ? (
          <mesh position={[-1.49, 0.48, -0.74]} castShadow receiveShadow>
            <boxGeometry args={[1.22, 0.24, 1.38]} />
            <meshStandardMaterial color="#F7C7B9" roughness={0.86} />
          </mesh>
        ) : (
          <mesh position={[-1.49, 0.34, -0.34]} castShadow receiveShadow>
            <boxGeometry args={[1.22, 0.13, 0.72]} />
            <meshStandardMaterial color="#F7C7B9" roughness={0.86} />
          </mesh>
        )}
        <mesh position={[-1.49, 0.43, -1.52]} castShadow receiveShadow>
          <boxGeometry args={[0.76, 0.1, 0.38]} />
          <meshStandardMaterial color="#FFFDF9" roughness={0.85} />
        </mesh>
      </group>

      {/* 2. Study Desk & Stool */}
      <group name="StandIn_Desk">
        <mesh position={[-1.76, 0.6, 1.0]} castShadow receiveShadow>
          <boxGeometry args={[0.76, 0.06, 1.16]} />
          <meshStandardMaterial color="#CA9466" roughness={0.7} />
        </mesh>
        <mesh position={[-1.18, 0.31, 1.0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.2, 0.19, 0.06, 22]} />
          <meshStandardMaterial color="#F7E4CE" roughness={0.82} />
        </mesh>
      </group>

      {/* 3. Pastel PC Gaming Station (`pc_desk` on Right Wall X = 1.4..2.12, Z = 0.55) */}
      <group name="StandIn_PCDesk">
        <mesh position={[1.76, 0.62, 0.55]} castShadow receiveShadow>
          <boxGeometry args={[0.72, 0.06, 1.32]} />
          <meshStandardMaterial color="#FFF3EB" roughness={0.65} />
        </mesh>
        <mesh position={[1.86, 0.96, 0.55]} rotation={[0, -Math.PI / 2, 0]} castShadow>
          <boxGeometry args={[0.76, 0.44, 0.04]} />
          <meshStandardMaterial
            color="#FCEBF2"
            emissive="#A8D8FF"
            emissiveIntensity={isMochiGaming ? 0.95 : 0.26}
          />
        </mesh>
        {!isMochiGaming && (
          <mesh position={[1.74, 0.78, 1.02]} castShadow>
            <torusGeometry args={[0.09, 0.022, 10, 20, Math.PI]} />
            <meshStandardMaterial color="#F6B0C6" roughness={0.45} />
          </mesh>
        )}
        <mesh position={[1.16, 0.33, 0.55]} castShadow receiveShadow>
          <cylinderGeometry args={[0.23, 0.22, 0.07, 22]} />
          <meshStandardMaterial color="#FAD4E0" roughness={0.78} />
        </mesh>
      </group>

      {/* 4. Round Lazy Floor Cushion at [0.36, 0.06, 0.52] */}
      <mesh position={[0.36, 0.06, 0.52]} scale={[1, 0.36, 1]} castShadow receiveShadow>
        <sphereGeometry args={[0.34, 24, 16]} />
        <meshStandardMaterial color="#F8C8A0" roughness={0.88} />
      </mesh>

      {/* 5. Wooden Wardrobe */}
      <mesh position={[1.82, 0.96, -1.44]} castShadow receiveShadow>
        <boxGeometry args={[0.66, 1.92, 0.86]} />
        <meshStandardMaterial color="#C68F62" roughness={0.74} />
      </mesh>
    </group>
  );
};

interface CutawayNodeRefs {
  wallFront: THREE.Object3D[];
  wallRight: THREE.Object3D[];
  wallLeft: THREE.Object3D[];
  wallBack: THREE.Object3D[];
  ceiling: THREE.Object3D[];
  quiltCovered: THREE.Object3D[];
  quiltFolded: THREE.Object3D[];
  quiltLegacy: THREE.Object3D[];
  headsetOnStand: THREE.Object3D[];
  pcMonitorScreens: THREE.Mesh[];
}

export const BedroomModel3D: React.FC<BedroomModel3DProps> = ({
  placedGifts,
  skyMode = 'morning',
  isMochiInBed = false,
  isMochiGaming = false,
  onGiActiveChange,
  onSelectAnchor,
  onSelectFloorPoint,
  onTapWardrobe,
  onTapGift,
}) => {
  const { gltf } = useHotGLTF('cozy_bedroom.glb');
  const giLightmaps = useHotGiLightmaps();
  const [ripples, setRipples] = useState<GroundRipple[]>([]);
  const rippleIdRef = useRef(0);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const pcLightRef = useRef<THREE.PointLight | null>(null);
  const ceilingFillRef = useRef<THREE.PointLight | null>(null);

  // Supplementary enclosing walls refs (only rendered if an older cached GLB lacks right/front/ceiling)
  const suppRightRef = useRef<THREE.Group | null>(null);
  const suppFrontRef = useRef<THREE.Group | null>(null);
  const suppCeilingRef = useRef<THREE.Group | null>(null);

  // Clone and index `cozy_bedroom.glb` walls, ceiling, dual quilts, PC headset stand, gifts, & `uv1` GI static materials
  const { roomScene, embeddedGiftIds, nodeRefs, staticGiMaterials } = useMemo(() => {
    const emptyRefs: CutawayNodeRefs = {
      wallFront: [],
      wallRight: [],
      wallLeft: [],
      wallBack: [],
      ceiling: [],
      quiltCovered: [],
      quiltFolded: [],
      quiltLegacy: [],
      headsetOnStand: [],
      pcMonitorScreens: [],
    };

    if (!gltf) {
      return {
        roomScene: null,
        embeddedGiftIds: new Set<string>(),
        nodeRefs: emptyRefs,
        staticGiMaterials: [] as THREE.MeshStandardMaterial[],
      };
    }

    const cloned = gltf.scene.clone(true);
    const foundGifts = new Set<string>();
    const giMatCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const giMatList: THREE.MeshStandardMaterial[] = [];

    const cloneForStaticGi = (srcMat: THREE.Material): THREE.Material => {
      if (!(srcMat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        return srcMat;
      }
      const cached = giMatCache.get(srcMat);
      if (cached) return cached;

      const stdClone = (srcMat as THREE.MeshStandardMaterial).clone();
      stdClone.userData.baseColor = stdClone.color.clone();
      if (stdClone.map) {
        stdClone.map.colorSpace = THREE.SRGBColorSpace;
      }
      giMatCache.set(srcMat, stdClone);
      giMatList.push(stdClone);
      return stdClone;
    };

    cloned.traverse((obj) => {
      const n = obj.name;
      if (n === 'Wall_Front' || n.startsWith('Wall_Front')) {
        emptyRefs.wallFront.push(obj);
      } else if (
        n === 'Wall_Right' ||
        n.startsWith('Wall_Right') ||
        n === 'Decor_GamingNeon' ||
        n.startsWith('Decor_GamingNeon')
      ) {
        emptyRefs.wallRight.push(obj);
      } else if (n === 'Wall_Left' || n.startsWith('Wall_Left')) {
        emptyRefs.wallLeft.push(obj);
      } else if (
        n === 'Wall_Back' ||
        n.startsWith('Wall_Back') ||
        n === 'Window_Group'
      ) {
        emptyRefs.wallBack.push(obj);
      } else if (n === 'Ceiling_Group' || n.startsWith('Ceiling_')) {
        emptyRefs.ceiling.push(obj);
      } else if (n === 'Bed_Quilt_Covered' || n.startsWith('Bed_Quilt_Covered')) {
        emptyRefs.quiltCovered.push(obj);
      } else if (n === 'Bed_Quilt_Folded' || n.startsWith('Bed_Quilt_Folded')) {
        emptyRefs.quiltFolded.push(obj);
      } else if (n === 'Bed_Quilt') {
        emptyRefs.quiltLegacy.push(obj);
      } else if (n === 'PC_Headset_OnStand' || n.startsWith('PC_Headset_OnStand')) {
        emptyRefs.headsetOnStand.push(obj);
      }

      for (const [giftId, nodeName] of Object.entries(GIFT_NODE_MAP)) {
        if (
          n === nodeName ||
          n.startsWith(`${nodeName}.`) ||
          n.toLowerCase() === nodeName.toLowerCase()
        ) {
          foundGifts.add(giftId);
        }
      }

      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const isGlass = isTransparentGlassMesh(mesh);
        mesh.receiveShadow = true;
        mesh.castShadow = !isGlass;

        if (/^PC_Monitor_Screen/i.test(mesh.name)) {
          emptyRefs.pcMonitorScreens.push(mesh);
        }

        // Bind Dual-UV (`uv1` / `TEXCOORD_1`) Cycles Ray-Traced GI slot on static room geometry
        const attrs = mesh.geometry?.attributes;
        if (attrs && !isGlass && !isDynamicToggleRoomProp(mesh)) {
          if (!attrs.uv1 && attrs.uv2) {
            mesh.geometry.setAttribute('uv1', attrs.uv2);
          }
          if (mesh.geometry.attributes.uv1) {
            if (Array.isArray(mesh.material)) {
              mesh.material = mesh.material.map((m) => cloneForStaticGi(m));
            } else if (mesh.material) {
              mesh.material = cloneForStaticGi(mesh.material);
            }
          }
        }
      }
    });

    return {
      roomScene: cloned,
      embeddedGiftIds: foundGifts,
      nodeRefs: emptyRefs,
      staticGiMaterials: giMatList,
    };
  }, [gltf]);

  // Select active time-of-day Cycles Ray-Traced GI Lightmap (`morning`, `sunset`, `night`/`rainy`)
  const activeGiSlot: GiSlotKey =
    skyMode === 'morning' ? 'morning' : skyMode === 'sunset' ? 'sunset' : 'night';
  const activeGiTexture = giLightmaps[activeGiSlot];
  const targetGiIntensity = GI_INTENSITY_BY_SKY[skyMode];
  const targetGiTintHex = GI_TINT_BY_SKY[skyMode];
  const isGiBound = Boolean(activeGiTexture && staticGiMaterials.length > 0);

  useEffect(() => {
    const skyTint = new THREE.Color(targetGiTintHex);
    for (let i = 0; i < staticGiMaterials.length; i++) {
      const mat = staticGiMaterials[i];
      const baseColor =
        (mat.userData.baseColor as THREE.Color | undefined) ?? new THREE.Color('#FFFFFF');
      const hadMap = mat.lightMap !== null;
      const hasMap = activeGiTexture !== null;
      if (activeGiTexture) {
        activeGiTexture.channel = 1;
      }
      mat.lightMap = activeGiTexture;
      mat.lightMapIntensity = hasMap ? targetGiIntensity : 0;
      mat.envMapIntensity = hasMap ? 0.68 : 1.0;
      if (hasMap) {
        mat.color.copy(baseColor).multiply(skyTint);
      } else {
        mat.color.copy(baseColor);
      }
      if (hadMap !== hasMap) {
        mat.needsUpdate = true;
      }
    }
    onGiActiveChange?.(isGiBound);
  }, [
    staticGiMaterials,
    activeGiTexture,
    targetGiIntensity,
    targetGiTintHex,
    isGiBound,
    onGiActiveChange,
  ]);

  // Boost PC Monitor Screen emissive subtly during gaming so UnrealBloomPass emits a soft pastel glow
  useEffect(() => {
    for (const screenMesh of nodeRefs.pcMonitorScreens) {
      const mats = Array.isArray(screenMesh.material)
        ? screenMesh.material
        : [screenMesh.material];
      for (const m of mats) {
        const std = m as THREE.MeshStandardMaterial;
        if (std && std.isMeshStandardMaterial) {
          std.emissiveIntensity = isMochiGaming ? 1.08 : 0.35;
        }
      }
    }
  }, [nodeRefs, isMochiGaming]);

  // Dynamically toggle embedded `Gift_*` visibility
  useEffect(() => {
    if (!roomScene) return;
    roomScene.traverse((obj) => {
      for (const [giftId, nodeName] of Object.entries(GIFT_NODE_MAP)) {
        if (
          obj.name === nodeName ||
          obj.name.startsWith(`${nodeName}.`) ||
          obj.name.toLowerCase() === nodeName.toLowerCase()
        ) {
          obj.visible = placedGifts.includes(giftId);
        }
      }
    });
  }, [roomScene, placedGifts]);

  // Dynamically toggle Dual-State Bed Quilt (`Bed_Quilt_Covered` vs `Bed_Quilt_Folded`)
  useEffect(() => {
    for (const obj of nodeRefs.quiltCovered) {
      obj.visible = Boolean(isMochiInBed);
    }
    for (const obj of nodeRefs.quiltFolded) {
      obj.visible = !isMochiInBed;
    }
    if (nodeRefs.quiltCovered.length === 0 && nodeRefs.quiltLegacy.length > 0) {
      for (const obj of nodeRefs.quiltLegacy) {
        obj.visible = !isMochiInBed;
      }
    }
  }, [nodeRefs, isMochiInBed]);

  // Dynamically toggle PC Headset on Desk Stand (`PC_Headset_OnStand`)
  useEffect(() => {
    for (const obj of nodeRefs.headsetOnStand) {
      obj.visible = !isMochiGaming;
    }
  }, [nodeRefs, isMochiGaming]);

  // Smart 60fps Interior 4-Wall & Ceiling Auto-Cutaway + Pastel PC Monitor Light Lerp
  useFrame(({ camera }, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    const showFront = camera.position.z < 0.45;
    const showRight = camera.position.x < 1.55;
    const showLeft = camera.position.x > -1.55;
    const showBack = camera.position.z > -1.35;
    const showCeiling = camera.position.y < 2.42;

    for (let i = 0; i < nodeRefs.wallFront.length; i++) {
      nodeRefs.wallFront[i].visible = showFront;
    }
    for (let i = 0; i < nodeRefs.wallRight.length; i++) {
      nodeRefs.wallRight[i].visible = showRight;
    }
    for (let i = 0; i < nodeRefs.wallLeft.length; i++) {
      nodeRefs.wallLeft[i].visible = showLeft;
    }
    for (let i = 0; i < nodeRefs.wallBack.length; i++) {
      nodeRefs.wallBack[i].visible = showBack;
    }
    for (let i = 0; i < nodeRefs.ceiling.length; i++) {
      nodeRefs.ceiling[i].visible = showCeiling;
    }

    if (suppRightRef.current) suppRightRef.current.visible = showRight;
    if (suppFrontRef.current) suppFrontRef.current.visible = showFront;
    if (suppCeilingRef.current) suppCeilingRef.current.visible = showCeiling;

    if (pcLightRef.current) {
      const targetIntensity = isMochiGaming ? 0.98 : 0.25;
      pcLightRef.current.intensity = THREE.MathUtils.lerp(
        pcLightRef.current.intensity,
        targetIntensity,
        1 - Math.exp(-dt * 6.0),
      );
    }

    if (ceilingFillRef.current) {
      const isNightLike = skyMode === 'night' || skyMode === 'rainy';
      const targetFill = isNightLike
        ? isGiBound
          ? 0.05
          : 0.14
        : isGiBound
          ? 0.18
          : 0.42;
      ceilingFillRef.current.intensity = THREE.MathUtils.lerp(
        ceilingFillRef.current.intensity,
        targetFill,
        1 - Math.exp(-dt * 4.5),
      );
    }
  });

  const spawnRipple = (x: number, y: number, z: number) => {
    const id = ++rippleIdRef.current;
    setRipples((prev) => [...prev.slice(-4), { id, x, y, z, bornAt: performance.now() }]);
  };

  const removeRipple = (id: number) => {
    setRipples((prev) => prev.filter((r) => r.id !== id));
  };

  const recordPointerDown = (e: ThreeEvent<PointerEvent>) => {
    pointerDownRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
  };

  const isCleanTap = (e: ThreeEvent<MouseEvent>): boolean => {
    const start = pointerDownRef.current;
    if (!start) return false;
    const dist = Math.hypot(e.nativeEvent.clientX - start.x, e.nativeEvent.clientY - start.y);
    return dist < 8;
  };

  const handleFurnitureClick = (
    anchorId: Exclude<RoomAnchorId, 'center'>,
    ripplePos: [number, number, number],
    e: ThreeEvent<MouseEvent>,
  ) => {
    if (!isCleanTap(e)) return;
    e.stopPropagation();
    spawnRipple(ripplePos[0], ripplePos[1], ripplePos[2]);
    onSelectAnchor(anchorId);
    if (anchorId === 'wardrobe') {
      onTapWardrobe?.();
    }
  };

  const handleFloorClick = (e: ThreeEvent<MouseEvent>) => {
    if (!isCleanTap(e)) return;
    e.stopPropagation();
    const [tx, tz] = clampToWalkableFloor(e.point.x, e.point.z);

    for (const key of ['cushion', 'pc_desk', 'window', 'desk', 'bed', 'wardrobe'] as const) {
      const spec = ROOM_ANCHORS[key];
      if (Math.hypot(tx - spec.approachPos[0], tz - spec.approachPos[2]) < 0.25) {
        spawnRipple(spec.approachPos[0], 0.01, spec.approachPos[2]);
        onSelectAnchor(key);
        if (key === 'wardrobe') onTapWardrobe?.();
        return;
      }
    }

    spawnRipple(tx, 0.01, tz);
    onSelectFloorPoint([tx, ROOM_BOUNDS.floorY, tz]);
  };

  const needsSuppRightWall = Boolean(roomScene && nodeRefs.wallRight.length === 0);
  const needsSuppFrontWall = Boolean(roomScene && nodeRefs.wallFront.length === 0);
  const needsSuppCeiling = Boolean(roomScene && nodeRefs.ceiling.length === 0);
  const needsSuppCoveredQuilt = Boolean(
    roomScene && isMochiInBed && nodeRefs.quiltCovered.length === 0,
  );

  return (
    <group name="BedroomModel3D">
      {/* Pastel PC Gaming Monitor Glow PointLight */}
      <pointLight
        ref={pcLightRef}
        position={ROOM_BOUNDS.pcMonitorLightPos}
        color="#C2D4FF"
        intensity={isMochiGaming ? 0.98 : 0.25}
        distance={2.2}
        decay={1.6}
      />

      {/* Gentle Warm Overhead Ceiling PointLight (automatically softened once Cycles GI lightmaps bind) */}
      <pointLight
        ref={ceilingFillRef}
        position={[0, 2.42, 0]}
        color="#FFE6C8"
        intensity={isGiBound ? 0.18 : 0.42}
        distance={5.5}
        decay={1.35}
      />

      {/* Primary Bedroom Mesh: Hot-loads `/models/cozy_bedroom.glb` + Cycles GI lightmaps */}
      {roomScene ? (
        <>
          <primitive object={roomScene} />

          {needsSuppRightWall && (
            <group ref={suppRightRef}>
              <mesh position={[2.22, 1.32, 0]} receiveShadow>
                <boxGeometry args={[0.1, 2.66, 3.96]} />
                <meshStandardMaterial color="#F6E8D8" roughness={0.88} />
              </mesh>
              <mesh position={[2.16, 0.08, 0]} receiveShadow>
                <boxGeometry args={[0.03, 0.16, 3.88]} />
                <meshStandardMaterial color="#C89668" roughness={0.76} />
              </mesh>
            </group>
          )}

          {needsSuppFrontWall && (
            <group ref={suppFrontRef}>
              <mesh position={[0, 1.32, 1.94]} receiveShadow>
                <boxGeometry args={[4.52, 2.66, 0.1]} />
                <meshStandardMaterial color="#F6E8D8" roughness={0.88} />
              </mesh>
            </group>
          )}

          {needsSuppCeiling && (
            <group ref={suppCeilingRef}>
              <mesh position={[0, 2.68, 0]} receiveShadow>
                <boxGeometry args={[4.52, 0.08, 3.98]} />
                <meshStandardMaterial color="#FAF1E6" roughness={0.9} />
              </mesh>
              {[-1.25, 0, 1.25].map((bx) => (
                <mesh key={bx} position={[bx, 2.6, 0]} receiveShadow>
                  <boxGeometry args={[0.11, 0.09, 3.88]} />
                  <meshStandardMaterial color="#C89668" roughness={0.78} />
                </mesh>
              ))}
            </group>
          )}

          {needsSuppCoveredQuilt && (
            <mesh position={[-1.48, 0.49, -0.75]} castShadow receiveShadow>
              <boxGeometry args={[1.2, 0.24, 1.34]} />
              <meshStandardMaterial color="#F7DFD0" roughness={0.9} />
            </mesh>
          )}
        </>
      ) : (
        <ProceduralBedroomStandIn
          isMochiInBed={isMochiInBed}
          isMochiGaming={isMochiGaming}
        />
      )}

      {/* Render any placed gifts not already embedded as `Gift_*` nodes inside `cozy_bedroom.glb` */}
      {placedGifts.map((giftId) => {
        if (roomScene && embeddedGiftIds.has(giftId)) {
          const spec = GIFT_3D_ANCHORS[giftId];
          if (!spec) return null;
          return (
            <mesh
              key={`gift-hit-${giftId}`}
              position={[spec.pos[0], spec.pos[1] + 0.14, spec.pos[2]]}
              onPointerDown={recordPointerDown}
              onClick={(e) => {
                if (!isCleanTap(e)) return;
                e.stopPropagation();
                onTapGift?.(giftId);
              }}
            >
              <sphereGeometry args={[0.24, 8, 8]} />
              <meshBasicMaterial transparent opacity={0} depthWrite={false} />
            </mesh>
          );
        }

        return (
          <ProceduralGiftProp3D
            key={`gift-prop-${giftId}`}
            giftId={giftId}
            onRecordDown={recordPointerDown}
            isTapGesture={isCleanTap}
            onTap={() => onTapGift?.(giftId)}
          />
        );
      })}

      {/* 6 Invisible Interactive 3D Furniture Hit Zones (`desk`, `pc_desk`, `bed`, `window`, `cushion`, `wardrobe`) */}
      {FURNITURE_HIT_ZONES.map((zone) => (
        <mesh
          key={zone.anchorId}
          position={zone.pos}
          onPointerDown={recordPointerDown}
          onClick={(e) => handleFurnitureClick(zone.anchorId, zone.ripplePos, e)}
        >
          <boxGeometry args={zone.size} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      ))}

      {/* Clickable Walkable Floor Plane */}
      <mesh
        position={[0, 0.003, 0.01]}
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerDown={recordPointerDown}
        onClick={handleFloorClick}
      >
        <planeGeometry
          args={[
            ROOM_BOUNDS.maxX - ROOM_BOUNDS.minX,
            ROOM_BOUNDS.maxZ - ROOM_BOUNDS.minZ,
          ]}
        />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Warm Ground Ripple Feedback Rings */}
      {ripples.map((r) => (
        <GroundRippleEffect key={r.id} ripple={r} onDone={removeRipple} />
      ))}
    </group>
  );
};
