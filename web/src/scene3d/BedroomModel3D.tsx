import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { clampToWalkableFloor } from './navPathfinder';
import { useHotGLTF } from './gltfHotLoader';
import {
  GIFT_3D_ANCHORS,
  ROOM_ANCHORS,
  ROOM_BOUNDS,
  type RoomAnchorId,
} from './roomContract';

export interface BedroomModel3DProps {
  placedGifts: string[];
  activeAnchorId: RoomAnchorId;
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
    ripplePos: [-0.72, 0.01, 1.0],
  },
  {
    anchorId: 'bed',
    pos: [-1.49, 0.34, -0.9],
    size: [1.32, 0.68, 1.96],
    ripplePos: [-0.46, 0.01, -0.82],
  },
  {
    anchorId: 'window',
    pos: [0.55, 1.32, -1.82],
    size: [1.62, 1.56, 0.38],
    ripplePos: [0.55, 0.01, -1.22],
  },
  {
    anchorId: 'cushion',
    pos: [0.74, 0.14, 0.52],
    size: [0.76, 0.28, 0.76],
    ripplePos: [0.74, 0.01, 0.52],
  },
  {
    anchorId: 'wardrobe',
    pos: [1.82, 0.96, -1.44],
    size: [0.72, 1.92, 0.92],
    ripplePos: [1.26, 0.01, -1.24],
  },
];

function isTransparentGlassMesh(obj: THREE.Mesh): boolean {
  if (/glass|pane|beam|halo|glow/i.test(obj.name)) return true;
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  return mats.some((m) => Boolean(m && m.transparent && m.opacity < 0.82));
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
            <meshStandardMaterial color="#7CC6B8" emissive="#4FA898" emissiveIntensity={0.35} />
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
              emissiveIntensity={0.95}
              roughness={0.3}
            />
          </mesh>
        </group>
      )}
    </group>
  );
};

/**
 * Cozy procedural cutaway bedroom stand-in built to exact `roomContract.ts` coordinates.
 * Rendered ONLY while `/models/cozy_bedroom.glb` is not yet on disk.
 */
const ProceduralBedroomStandIn: React.FC = () => {
  return (
    <group name="ProceduralBedroomStandIn">
      {/* Warm Oak Diorama Floor Slab */}
      <mesh position={[0, -0.06, -0.08]} receiveShadow>
        <boxGeometry args={[4.4, 0.12, 3.88]} />
        <meshStandardMaterial color="#D9AD82" roughness={0.78} />
      </mesh>

      {/* Center Woven Cream Rug */}
      <mesh position={[0.12, 0.004, 0.22]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[1.08, 40]} />
        <meshStandardMaterial color="#FAF0E2" roughness={0.92} />
      </mesh>
      <mesh position={[0.12, 0.006, 0.22]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <ringGeometry args={[0.92, 1.04, 40]} />
        <meshStandardMaterial color="#EACCA8" roughness={0.92} />
      </mesh>

      {/* Left Cutaway Wall (X = -2.18) */}
      <mesh position={[-2.18, 1.26, -0.08]} castShadow receiveShadow>
        <boxGeometry args={[0.12, 2.64, 3.88]} />
        <meshStandardMaterial color="#F7EBDD" roughness={0.88} />
      </mesh>
      {/* Left Wall Wood Wainscot Trim */}
      <mesh position={[-2.11, 0.08, -0.08]} receiveShadow>
        <boxGeometry args={[0.03, 0.16, 3.84]} />
        <meshStandardMaterial color="#C89668" roughness={0.75} />
      </mesh>

      {/* Back Cutaway Wall (Z = -1.96) with True Open Window Cutout at [0.55, 1.4, -1.9] */}
      {/* Left of window (X: -2.24 .. -0.25) */}
      <mesh position={[-1.245, 1.26, -1.96]} castShadow receiveShadow>
        <boxGeometry args={[1.99, 2.64, 0.12]} />
        <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
      </mesh>
      {/* Right of window (X: 1.35 .. 2.20) */}
      <mesh position={[1.775, 1.26, -1.96]} castShadow receiveShadow>
        <boxGeometry args={[0.85, 2.64, 0.12]} />
        <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
      </mesh>
      {/* Below window sill (X: -0.25 .. 1.35, Y: -0.06 .. 0.66) */}
      <mesh position={[0.55, 0.3, -1.96]} castShadow receiveShadow>
        <boxGeometry args={[1.6, 0.72, 0.12]} />
        <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
      </mesh>
      {/* Above window header (X: -0.25 .. 1.35, Y: 2.14 .. 2.58) */}
      <mesh position={[0.55, 2.36, -1.96]} castShadow receiveShadow>
        <boxGeometry args={[1.6, 0.44, 0.12]} />
        <meshStandardMaterial color="#F5E7D6" roughness={0.88} />
      </mesh>

      {/* Wooden Window Frame, Sill, and Shadow-Casting Cross Mullions */}
      <group position={[0.55, 1.4, -1.92]}>
        {/* Sill */}
        <mesh position={[0, -0.74, 0.05]} castShadow receiveShadow>
          <boxGeometry args={[1.72, 0.06, 0.24]} />
          <meshStandardMaterial color="#C89263" roughness={0.68} />
        </mesh>
        {/* Top frame */}
        <mesh position={[0, 0.74, 0]} castShadow>
          <boxGeometry args={[1.66, 0.06, 0.14]} />
          <meshStandardMaterial color="#C89263" roughness={0.68} />
        </mesh>
        {/* Vertical center mullion */}
        <mesh position={[0, 0, 0]} castShadow>
          <boxGeometry args={[0.045, 1.48, 0.06]} />
          <meshStandardMaterial color="#D4A074" roughness={0.68} />
        </mesh>
        {/* Horizontal center mullion */}
        <mesh position={[0, 0.04, 0]} castShadow>
          <boxGeometry args={[1.58, 0.045, 0.06]} />
          <meshStandardMaterial color="#D4A074" roughness={0.68} />
        </mesh>
      </group>

      {/* 1. Cozy Single Bed (ROOM_OBSTACLES[0]: X -2.12..-0.86, Z -1.84..0.06, Mattress top Y = 0.39) */}
      <group name="StandIn_Bed">
        {/* Wood Frame */}
        <mesh position={[-1.49, 0.14, -0.89]} castShadow receiveShadow>
          <boxGeometry args={[1.26, 0.24, 1.9]} />
          <meshStandardMaterial color="#C99364" roughness={0.74} />
        </mesh>
        {/* Headboard */}
        <mesh position={[-1.49, 0.52, -1.81]} castShadow receiveShadow>
          <boxGeometry args={[1.26, 0.62, 0.08]} />
          <meshStandardMaterial color="#BE8758" roughness={0.74} />
        </mesh>
        {/* Cream Mattress (top at Y = 0.39) */}
        <mesh position={[-1.49, 0.32, -0.88]} castShadow receiveShadow>
          <boxGeometry args={[1.2, 0.14, 1.82]} />
          <meshStandardMaterial color="#FFF8EE" roughness={0.88} />
        </mesh>
        {/* Warm Peach Blanket */}
        <mesh position={[-1.49, 0.335, -0.62]} castShadow receiveShadow>
          <boxGeometry args={[1.22, 0.13, 1.26]} />
          <meshStandardMaterial color="#F7C7B9" roughness={0.86} />
        </mesh>
        {/* Plump Pillow */}
        <mesh position={[-1.49, 0.43, -1.52]} castShadow receiveShadow>
          <boxGeometry args={[0.76, 0.1, 0.38]} />
          <meshStandardMaterial color="#FFFDF9" roughness={0.85} />
        </mesh>
      </group>

      {/* 2. Study Desk & Stool (ROOM_OBSTACLES[1]: X -2.14..-1.38, Z 0.42..1.58; Stool top Y = 0.34 at [-1.18, 0.34, 1.0]) */}
      <group name="StandIn_Desk">
        {/* Tabletop */}
        <mesh position={[-1.76, 0.6, 1.0]} castShadow receiveShadow>
          <boxGeometry args={[0.76, 0.06, 1.16]} />
          <meshStandardMaterial color="#CA9466" roughness={0.7} />
        </mesh>
        {/* Desk Side Panels */}
        <mesh position={[-1.76, 0.3, 0.46]} castShadow receiveShadow>
          <boxGeometry args={[0.7, 0.58, 0.06]} />
          <meshStandardMaterial color="#BA8456" roughness={0.74} />
        </mesh>
        <mesh position={[-1.76, 0.3, 1.54]} castShadow receiveShadow>
          <boxGeometry args={[0.7, 0.58, 0.06]} />
          <meshStandardMaterial color="#BA8456" roughness={0.74} />
        </mesh>
        {/* Open Journal Notebook */}
        <mesh position={[-1.62, 0.64, 1.0]} rotation={[0, 0.08, 0]} castShadow receiveShadow>
          <boxGeometry args={[0.26, 0.02, 0.36]} />
          <meshStandardMaterial color="#FFF9F0" roughness={0.9} />
        </mesh>
        {/* Warm Desk Lamp matching ROOM_BOUNDS.deskLampLightPos [-1.88, 0.92, 0.62] */}
        <mesh position={[-1.92, 0.64, 0.62]} castShadow>
          <cylinderGeometry args={[0.08, 0.1, 0.03, 16]} />
          <meshStandardMaterial color="#E2A45B" roughness={0.45} />
        </mesh>
        <mesh position={[-1.92, 0.79, 0.62]} castShadow>
          <cylinderGeometry args={[0.016, 0.016, 0.28, 10]} />
          <meshStandardMaterial color="#C88A4B" roughness={0.45} />
        </mesh>
        <mesh position={[-1.88, 0.94, 0.62]} rotation={[0, 0, -0.35]} castShadow>
          <coneGeometry args={[0.11, 0.14, 18, 1, true]} />
          <meshStandardMaterial
            color="#FCE6C4"
            emissive="#FFB85C"
            emissiveIntensity={0.45}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Desk Stool centered at [-1.18, 0.34, 1.0] (seat top Y = 0.34) */}
        <group position={[-1.18, 0, 1.0]}>
          <mesh position={[0, 0.31, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.2, 0.19, 0.06, 22]} />
            <meshStandardMaterial color="#F7E4CE" roughness={0.82} />
          </mesh>
          <mesh position={[0, 0.15, 0]} castShadow receiveShadow>
            <cylinderGeometry args={[0.05, 0.09, 0.28, 14]} />
            <meshStandardMaterial color="#C48E60" roughness={0.74} />
          </mesh>
        </group>
      </group>

      {/* 3. Round Lazy Floor Cushion at [0.74, 0.06, 0.52] (top Y = 0.12) */}
      <mesh position={[0.74, 0.06, 0.52]} scale={[1, 0.36, 1]} castShadow receiveShadow>
        <sphereGeometry args={[0.34, 24, 16]} />
        <meshStandardMaterial color="#F8C8A0" roughness={0.88} />
      </mesh>

      {/* 4. Wooden Wardrobe (ROOM_OBSTACLES[2]: X 1.48..2.18, Z -1.88..-1.0) */}
      <group position={[1.82, 0.96, -1.44]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.66, 1.92, 0.86]} />
          <meshStandardMaterial color="#C68F62" roughness={0.74} />
        </mesh>
        <mesh position={[-0.335, 0.02, -0.2]} receiveShadow>
          <boxGeometry args={[0.02, 1.72, 0.36]} />
          <meshStandardMaterial color="#D9A87C" roughness={0.74} />
        </mesh>
        <mesh position={[-0.335, 0.02, 0.2]} receiveShadow>
          <boxGeometry args={[0.02, 1.72, 0.36]} />
          <meshStandardMaterial color="#D9A87C" roughness={0.74} />
        </mesh>
      </group>
    </group>
  );
};

export const BedroomModel3D: React.FC<BedroomModel3DProps> = ({
  placedGifts,
  onSelectAnchor,
  onSelectFloorPoint,
  onTapWardrobe,
  onTapGift,
}) => {
  const { gltf } = useHotGLTF('cozy_bedroom.glb');
  const [ripples, setRipples] = useState<GroundRipple[]>([]);
  const rippleIdRef = useRef(0);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);

  // Clone and configure shadows on `cozy_bedroom.glb` once loaded
  const { roomScene, embeddedGiftIds } = useMemo(() => {
    if (!gltf) {
      return { roomScene: null, embeddedGiftIds: new Set<string>() };
    }

    const cloned = gltf.scene.clone(true);
    const foundGifts = new Set<string>();

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.receiveShadow = true;
        mesh.castShadow = !isTransparentGlassMesh(mesh);
      }

      for (const [giftId, nodeName] of Object.entries(GIFT_NODE_MAP)) {
        if (
          obj.name === nodeName ||
          obj.name.startsWith(`${nodeName}.`) ||
          obj.name.toLowerCase() === nodeName.toLowerCase()
        ) {
          foundGifts.add(giftId);
        }
      }
    });

    return { roomScene: cloned, embeddedGiftIds: foundGifts };
  }, [gltf]);

  // Dynamically toggle embedded `Gift_*` node visibility whenever `placedGifts` changes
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

    // Snap gently if user tapped right on a furniture approach spot
    for (const key of ['cushion', 'window', 'desk', 'bed', 'wardrobe'] as const) {
      const spec = ROOM_ANCHORS[key];
      if (Math.hypot(tx - spec.approachPos[0], tz - spec.approachPos[2]) < 0.24) {
        spawnRipple(spec.approachPos[0], 0.01, spec.approachPos[2]);
        onSelectAnchor(key);
        if (key === 'wardrobe') onTapWardrobe?.();
        return;
      }
    }

    spawnRipple(tx, 0.01, tz);
    onSelectFloorPoint([tx, ROOM_BOUNDS.floorY, tz]);
  };

  return (
    <group name="BedroomModel3D">
      {/* Primary Bedroom Mesh: Hot-loads `/models/cozy_bedroom.glb`, with procedural fallback while building */}
      {roomScene ? <primitive object={roomScene} /> : <ProceduralBedroomStandIn />}

      {/* Render any placed gifts not already embedded as `Gift_*` nodes inside `cozy_bedroom.glb` */}
      {placedGifts.map((giftId) => {
        if (roomScene && embeddedGiftIds.has(giftId)) {
          // Invisible hit box over embedded gift so tapping it still triggers `onTapGift`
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

      {/* 5 Invisible Interactive 3D Furniture Hit Zones (`desk`, `bed`, `window`, `cushion`, `wardrobe`) */}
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
        position={[0, 0.003, 0.015]}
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
