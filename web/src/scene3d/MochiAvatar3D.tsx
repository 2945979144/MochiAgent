import React, { useEffect, useMemo, useRef } from 'react';
import {
  MToonMaterial,
  VRMExpressionPresetName,
  type VRM,
} from '@pixiv/three-vrm';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HeadwearId, OutfitId, PropAccessoryId } from '../types';
import type { SkyVisualMode } from './DayNightSky3D';
import { useHotGLTF } from './gltfHotLoader';
import { findSmoothFloorPath } from './navPathfinder';
import {
  MOCHI_3D_LOCOMOTION,
  ROOM_ANCHORS,
  ROOM_BOUNDS,
  type Mochi3DFaceExpression,
  type MochiClipName,
  type RoomAnchorId,
} from './roomContract';
import {
  useVRMAnimations,
  useVRMCharacter,
  type VrmaClipId,
} from './vrmHotLoader';

export interface MochiLocomotionStatus {
  isMoving: boolean;
  arrivedAnchorId: RoomAnchorId;
  targetAnchorId: RoomAnchorId;
  isCustomFloor: boolean;
}

export interface MochiScreenProjection {
  headX: number;
  headY: number;
  mouthX: number;
  mouthY: number;
  inFrontOfCamera: boolean;
  isMoving: boolean;
  activeClip: MochiClipName;
  arrivedAnchorId: RoomAnchorId;
  targetAnchorId: RoomAnchorId;
  isCustomFloor: boolean;
  isInBed: boolean;
  isWearingHeadset: boolean;
}

export interface MochiAvatar3DProps {
  outfit: OutfitId;
  skyMode?: SkyVisualMode;
  targetAnchorId: RoomAnchorId;
  customFloorTarget: [number, number, number] | null;
  chatOpen: boolean;
  isSpeaking?: boolean;
  speechAudioLevel?: number;
  mood?: string;
  faceExpressionOverride?: Mochi3DFaceExpression | null;
  voiceCallActive?: boolean;
  wearHeadset?: boolean;
  pokeSeq?: number;
  eatSeq?: number;
  equippedHeadwear?: HeadwearId;
  equippedProp?: PropAccessoryId;
  onPokeMochi?: (clientX: number, clientY: number) => void;
  onScreenProjection?: (proj: MochiScreenProjection) => void;
}

const OUTFIT_FALLBACK_GLB_FILES: Record<OutfitId, string> = {
  classic_cream: 'mochi_classic.glb',
  berry_pink: 'mochi_berry.glb',
  lavender_night: 'mochi_lavender.glb',
};

interface MToonRimPreset {
  color: string;
  intensity: number;
  fresnelPower: number;
  lift: number;
  lightingMix: number;
}

const MTOON_RIM_BY_SKY: Record<SkyVisualMode, MToonRimPreset> = {
  morning: {
    color: '#FFF1DC',
    intensity: 0.34,
    fresnelPower: 4.2,
    lift: 0.04,
    lightingMix: 0.52,
  },
  sunset: {
    color: '#FFA85C',
    intensity: 0.48,
    fresnelPower: 3.7,
    lift: 0.06,
    lightingMix: 0.58,
  },
  night: {
    color: '#8CB8FF',
    intensity: 0.45,
    fresnelPower: 3.5,
    lift: 0.07,
    lightingMix: 0.26,
  },
  rainy: {
    color: '#9ABCE8',
    intensity: 0.34,
    fresnelPower: 3.9,
    lift: 0.05,
    lightingMix: 0.38,
  },
};

interface TunedMToonEntry {
  material: MToonMaterial;
  rimScale: number;
}

interface DestinationGoal {
  key: string;
  anchorId: RoomAnchorId;
  isCustomFloor: boolean;
  approachPos: [number, number, number];
  interactPos: [number, number, number];
  interactYaw: number;
  animation: MochiClipName;
}

type LocoPhase = 'at_dest' | 'stepping_down' | 'walking' | 'stepping_up';

function buildDestinationGoal(
  anchorId: RoomAnchorId,
  customFloorTarget: [number, number, number] | null,
): DestinationGoal {
  if (customFloorTarget) {
    const [fx, , fz] = customFloorTarget;
    const key = `floor:${fx.toFixed(2)},${fz.toFixed(2)}`;
    return {
      key,
      anchorId: 'center',
      isCustomFloor: true,
      approachPos: [fx, ROOM_BOUNDS.floorY, fz],
      interactPos: [fx, ROOM_BOUNDS.floorY, fz],
      interactYaw: 0,
      animation: 'Idle',
    };
  }

  const spec = ROOM_ANCHORS[anchorId] ?? ROOM_ANCHORS.center;
  return {
    key: `anchor:${spec.id}`,
    anchorId: spec.id,
    isCustomFloor: false,
    approachPos: spec.approachPos,
    interactPos: spec.interactPos,
    interactYaw: spec.interactYaw,
    animation: spec.animation,
  };
}

function resolveFaceExpression(
  mood: string | undefined,
  override: Mochi3DFaceExpression | null | undefined,
  effectiveClip: MochiClipName,
  allowHappyMoodSquint: boolean,
): Mochi3DFaceExpression {
  if (override) return override;
  if (effectiveClip === 'Sleep_Bed') return 'sleepy';
  if (effectiveClip === 'Wave_Happy' || effectiveClip === 'Eat_Snack') return 'happy';

  switch (mood) {
    case 'happy':
      return allowHappyMoodSquint ? 'happy' : 'neutral';
    case 'shy':
      return 'shy';
    case 'angry':
    case 'sassy':
      return 'angry_puff';
    case 'crying':
      return 'crying';
    case 'thinking':
      return 'thinking';
    case 'sleepy':
      return 'sleepy';
    case 'idle':
    default:
      return 'neutral';
  }
}

function slerpAngleRad(current: number, target: number, maxStep: number): number {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(34, 17, 8, 0.44)');
    g.addColorStop(0.5, 'rgba(38, 19, 9, 0.23)');
    g.addColorStop(0.82, 'rgba(42, 22, 10, 0.06)');
    g.addColorStop(1, 'rgba(42, 22, 10, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Ensures `MToonMaterial` shade color tint stays warm anime peach/rose/lavender
 * (never muddy grey in dark moonlit scenes) and configures balanced GI equalization.
 */
function tuneVrmMToonMaterial(
  mat: MToonMaterial,
  isFaceOrSkin: boolean,
  outfit: OutfitId,
): void {
  const lit = mat.color;
  const shade = mat.shadeColorFactor;

  const hsl = { h: 0, s: 0, l: 0 };
  shade.getHSL(hsl);

  // Lift desaturated or overly dark shade colors toward warm anime peach / rose / lavender
  if (isFaceOrSkin) {
    const warmSkinShade = new THREE.Color('#EEA89A').multiply(lit);
    if (hsl.l < 0.45 || hsl.s < 0.18) {
      shade.lerp(warmSkinShade, 0.72);
    } else {
      shade.lerp(warmSkinShade, 0.28);
    }
  } else {
    const outfitTintHex =
      outfit === 'lavender_night'
        ? '#C8B2EE'
        : outfit === 'berry_pink'
          ? '#F0A8BE'
          : '#EAC0A6';
    const warmShadeTarget = new THREE.Color(outfitTintHex).multiply(lit);
    if (hsl.l < 0.28 || hsl.s < 0.12) {
      shade.lerp(warmShadeTarget, 0.58);
    } else {
      shade.lerp(warmShadeTarget, 0.22);
    }
  }

  mat.shadeColorFactor = shade;
  mat.giEqualizationFactor = Math.max(mat.giEqualizationFactor, isFaceOrSkin ? 0.82 : 0.74);
  mat.shadingToonyFactor = THREE.MathUtils.clamp(mat.shadingToonyFactor || 0.88, 0.78, 0.94);
}

/**
 * Builds a cute pastel cat-ear gaming headset with soft LED accents attached to the VRM raw `head` bone
 * ONLY when `Headset_Prop` is not already embedded in the character model.
 */
function createRuntimeCatEarHeadset(): THREE.Group {
  const hsGroup = new THREE.Group();
  hsGroup.name = 'Headset_Prop_Runtime';
  hsGroup.visible = false;

  const bandMat = new THREE.MeshStandardMaterial({
    color: '#FFF5F8',
    roughness: 0.62,
    metalness: 0.05,
  });
  const pinkCupMat = new THREE.MeshStandardMaterial({
    color: '#F7A2BE',
    roughness: 0.55,
    metalness: 0.05,
  });
  const ledGlowMat = new THREE.MeshStandardMaterial({
    color: '#FFD6E6',
    emissive: new THREE.Color('#FF8AB8'),
    emissiveIntensity: 1.18,
    roughness: 0.35,
    metalness: 0.0,
  });

  // Headband arc around crown
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(0.142, 0.013, 12, 32, Math.PI * 0.94),
    bandMat,
  );
  band.position.set(0, 0.105, 0);
  band.rotation.set(0, 0, Math.PI * 0.03);
  hsGroup.add(band);

  // Left & Right cushioned earcups + glowing LED ring
  const cupGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.028, 20);
  cupGeo.rotateZ(Math.PI / 2);
  const cupL = new THREE.Mesh(cupGeo, pinkCupMat);
  cupL.position.set(-0.144, 0.088, 0.005);
  const cupR = new THREE.Mesh(cupGeo, pinkCupMat);
  cupR.position.set(0.144, 0.088, 0.005);
  hsGroup.add(cupL, cupR);

  const ringGeo = new THREE.TorusGeometry(0.032, 0.0045, 8, 20);
  ringGeo.rotateY(Math.PI / 2);
  const ringL = new THREE.Mesh(ringGeo, ledGlowMat);
  ringL.position.set(-0.159, 0.088, 0.005);
  const ringR = new THREE.Mesh(ringGeo, ledGlowMat);
  ringR.position.set(0.159, 0.088, 0.005);
  hsGroup.add(ringL, ringR);

  // Cute Pastel Cat Ears on top of headband
  const catEarGeo = new THREE.ConeGeometry(0.032, 0.056, 4);
  const earL = new THREE.Mesh(catEarGeo, pinkCupMat);
  earL.position.set(-0.095, 0.242, 0.006);
  earL.rotation.set(0, Math.PI / 4, 0.34);
  const earR = new THREE.Mesh(catEarGeo, pinkCupMat);
  earR.position.set(0.095, 0.242, 0.006);
  earR.rotation.set(0, Math.PI / 4, -0.34);

  const innerEarGeo = new THREE.ConeGeometry(0.018, 0.036, 4);
  const innerL = new THREE.Mesh(innerEarGeo, ledGlowMat);
  innerL.position.set(-0.093, 0.24, 0.014);
  innerL.rotation.set(0, Math.PI / 4, 0.34);
  const innerR = new THREE.Mesh(innerEarGeo, ledGlowMat);
  innerR.position.set(0.093, 0.24, 0.014);
  innerR.rotation.set(0, Math.PI / 4, -0.34);

  hsGroup.add(earL, earR, innerL, innerR);
  return hsGroup;
}

function resolveVrmaClipForState(
  vrmaClips: ReadonlyMap<VrmaClipId, THREE.AnimationClip>,
  desired: MochiClipName,
  idleVariant: VrmaClipId,
  reactionOverride: VrmaClipId | null,
): THREE.AnimationClip | null {
  if (vrmaClips.size === 0) return null;

  const pickFirst = (...candidates: VrmaClipId[]): THREE.AnimationClip | null => {
    for (let i = 0; i < candidates.length; i++) {
      const found = vrmaClips.get(candidates[i]);
      if (found) return found;
    }
    return null;
  };

  if (reactionOverride) {
    const reactClip = pickFirst(reactionOverride, 'Wave_Happy', 'Idle_Relax');
    if (reactClip) return reactClip;
  }

  switch (desired) {
    case 'Idle':
      return pickFirst(idleVariant, 'Idle_Relax', 'Idle_LookAround', 'Idle_Maid');
    case 'Walk':
      return pickFirst('Walk', 'Idle_Relax');
    case 'Sit_Write':
      return pickFirst('Sit_Write', 'Sit_Idle', 'Sit_Cushion', 'Idle_Relax');
    case 'Sit_PC_Game':
      return pickFirst('Sit_PC_Game', 'Sit_Write', 'Sit_Idle', 'Sit_Cushion', 'Idle_Relax');
    case 'Sit_Cushion':
      return pickFirst('Sit_Cushion', 'Sit_Idle', 'Sit_Write', 'Idle_Relax');
    case 'Lean_Window':
      return pickFirst('Lean_Window', 'Idle_LookAround', 'Idle_Relax');
    case 'Sleep_Bed':
      return pickFirst('Sleep_Bed', 'Idle_Relax');
    case 'Wave_Happy':
      return pickFirst('Wave_Happy', 'Idle_Maid', 'Idle_Relax');
    case 'Eat_Snack':
      return pickFirst('Eat_Snack', 'Wave_Happy', 'Idle_Relax');
    default:
      return pickFirst('Idle_Relax');
  }
}

function findFallbackGlbClip(
  clips: THREE.AnimationClip[],
  desired: MochiClipName,
): THREE.AnimationClip | null {
  if (clips.length === 0) return null;
  const lower = desired.toLowerCase();
  return (
    clips.find((c) => c.name === desired) ??
    clips.find((c) => c.name.toLowerCase() === lower) ??
    clips.find((c) => c.name.toLowerCase().includes(lower)) ??
    (desired === 'Sit_PC_Game'
      ? clips.find((c) => c.name.toLowerCase().includes('sit_write'))
      : undefined) ??
    clips.find((c) => c.name.toLowerCase().includes('idle')) ??
    clips[0]
  );
}

/**
 * Cute 1.22m (~4.1-head) soft anime stand-in rendered ONLY while neither `.vrm` nor `.glb` has loaded yet.
 */
const ProceduralMochiStandIn: React.FC<{
  outfit: OutfitId;
  activeClipRef: React.MutableRefObject<MochiClipName>;
}> = ({ outfit, activeClipRef }) => {
  const poseGroupRef = useRef<THREE.Group | null>(null);
  const leftLegRef = useRef<THREE.Mesh | null>(null);
  const rightLegRef = useRef<THREE.Mesh | null>(null);
  const leftArmRef = useRef<THREE.Mesh | null>(null);
  const rightArmRef = useRef<THREE.Mesh | null>(null);

  const dressColor =
    outfit === 'berry_pink'
      ? '#F6A6BC'
      : outfit === 'lavender_night'
        ? '#C5B4F0'
        : '#F7E2C6';
  const accentColor =
    outfit === 'berry_pink'
      ? '#E86F92'
      : outfit === 'lavender_night'
        ? '#957FD8'
        : '#DFA066';

  useFrame((state) => {
    const activeClip = activeClipRef.current;
    const t = state.clock.elapsedTime;
    const isWalk = activeClip === 'Walk';
    const isWave = activeClip === 'Wave_Happy';
    const isEat = activeClip === 'Eat_Snack';
    const isSit =
      activeClip === 'Sit_Write' ||
      activeClip === 'Sit_Cushion' ||
      activeClip === 'Sit_PC_Game';
    const isSleep = activeClip === 'Sleep_Bed';
    const isLean = activeClip === 'Lean_Window';

    if (poseGroupRef.current) {
      if (isSleep) {
        poseGroupRef.current.rotation.set(-Math.PI / 2.15, 0, 0);
        poseGroupRef.current.position.set(0, 0.16, 0.32);
      } else if (isSit) {
        poseGroupRef.current.rotation.set(0, 0, 0);
        poseGroupRef.current.position.set(0, -0.14, 0);
      } else if (isLean) {
        poseGroupRef.current.rotation.set(0.14, 0, 0);
        poseGroupRef.current.position.set(0, 0, 0);
      } else {
        poseGroupRef.current.rotation.set(0, 0, 0);
        poseGroupRef.current.position.set(0, isWalk ? Math.abs(Math.sin(t * 10)) * 0.028 : 0, 0);
      }
    }

    if (leftLegRef.current && rightLegRef.current) {
      if (isSit) {
        leftLegRef.current.rotation.x = -Math.PI / 2.25;
        rightLegRef.current.rotation.x = -Math.PI / 2.25;
      } else if (isWalk) {
        leftLegRef.current.rotation.x = Math.sin(t * 10) * 0.45;
        rightLegRef.current.rotation.x = -Math.sin(t * 10) * 0.45;
      } else {
        leftLegRef.current.rotation.x = 0;
        rightLegRef.current.rotation.x = 0;
      }
    }

    if (leftArmRef.current && rightArmRef.current) {
      if (isWave) {
        rightArmRef.current.rotation.z = -2.35 + Math.sin(t * 12) * 0.32;
        leftArmRef.current.rotation.z = 0.26;
      } else if (isEat) {
        rightArmRef.current.rotation.x = -1.15 + Math.sin(t * 10) * 0.14;
        rightArmRef.current.rotation.z = -0.22;
        leftArmRef.current.rotation.x = -0.9;
      } else if (isWalk) {
        leftArmRef.current.rotation.x = -Math.sin(t * 10) * 0.34;
        rightArmRef.current.rotation.x = Math.sin(t * 10) * 0.34;
      } else {
        leftArmRef.current.rotation.set(0, 0, 0.24);
        rightArmRef.current.rotation.set(0, 0, -0.24);
      }
    }
  });

  return (
    <group ref={poseGroupRef} scale={1.24}>
      <mesh ref={leftLegRef} position={[-0.075, 0.16, 0]} castShadow>
        <capsuleGeometry args={[0.042, 0.2, 8, 12]} />
        <meshStandardMaterial color="#FFE9D8" roughness={0.88} />
      </mesh>
      <mesh ref={rightLegRef} position={[0.075, 0.16, 0]} castShadow>
        <capsuleGeometry args={[0.042, 0.2, 8, 12]} />
        <meshStandardMaterial color="#FFE9D8" roughness={0.88} />
      </mesh>

      <mesh position={[0, 0.44, 0]} castShadow>
        <coneGeometry args={[0.2, 0.42, 22]} />
        <meshStandardMaterial color={dressColor} roughness={0.88} />
      </mesh>

      <mesh ref={leftArmRef} position={[-0.18, 0.5, 0]} rotation={[0, 0, 0.24]} castShadow>
        <capsuleGeometry args={[0.036, 0.18, 8, 10]} />
        <meshStandardMaterial color={dressColor} roughness={0.88} />
      </mesh>
      <mesh ref={rightArmRef} position={[0.18, 0.5, 0]} rotation={[0, 0, -0.24]} castShadow>
        <capsuleGeometry args={[0.036, 0.18, 8, 10]} />
        <meshStandardMaterial color={dressColor} roughness={0.88} />
      </mesh>

      <group position={[0, 0.78, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.185, 24, 22]} />
          <meshStandardMaterial color="#FFF0E2" roughness={0.88} />
        </mesh>
        <mesh position={[0, 0.03, -0.015]} scale={[1.04, 1.03, 1.05]} castShadow>
          <sphereGeometry args={[0.185, 24, 20, 0, Math.PI * 2, 0, Math.PI * 0.62]} />
          <meshStandardMaterial color="#7C523E" roughness={0.88} />
        </mesh>
        <mesh position={[-0.068, -0.01, 0.168]}>
          <sphereGeometry args={[0.022, 12, 12]} />
          <meshStandardMaterial color="#3B2318" roughness={0.5} />
        </mesh>
        <mesh position={[0.068, -0.01, 0.168]}>
          <sphereGeometry args={[0.022, 12, 12]} />
          <meshStandardMaterial color="#3B2318" roughness={0.5} />
        </mesh>
        <mesh position={[-0.135, 0.17, 0]} castShadow>
          <sphereGeometry args={[0.058, 14, 14]} />
          <meshStandardMaterial color={accentColor} roughness={0.88} />
        </mesh>
        <mesh position={[0.135, 0.17, 0]} castShadow>
          <sphereGeometry args={[0.058, 14, 14]} />
          <meshStandardMaterial color={accentColor} roughness={0.88} />
        </mesh>
      </group>
    </group>
  );
};

export const MochiAvatar3D: React.FC<MochiAvatar3DProps> = ({
  outfit,
  skyMode = 'morning',
  targetAnchorId,
  customFloorTarget,
  chatOpen,
  isSpeaking = false,
  speechAudioLevel = 0,
  mood = 'idle',
  faceExpressionOverride = null,
  voiceCallActive = false,
  wearHeadset = false,
  pokeSeq = 0,
  eatSeq = 0,
  onPokeMochi,
  onScreenProjection,
}) => {
  // 1. Primary VRM 1.0/0.0 Character + `.vrma` Optical Mocap Library
  const { vrm, isFailed: vrmFailed } = useVRMCharacter(outfit);
  const { vrmaClips } = useVRMAnimations(vrm);

  // 2. Graceful `.glb` fallback ONLY if `.vrm` failed to load (zero redundant `.glb` download!)
  const fallbackGlbFile =
    OUTFIT_FALLBACK_GLB_FILES[outfit] ?? OUTFIT_FALLBACK_GLB_FILES.classic_cream;
  const { gltf: fallbackGltf } = useHotGLTF(vrmFailed ? fallbackGlbFile : '');

  const { camera, size } = useThree();

  const rootGroupRef = useRef<THREE.Group | null>(null);
  const bodyBounceRef = useRef<THREE.Group | null>(null);
  const shadowMeshRef = useRef<THREE.Mesh | null>(null);
  const shadowMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);

  const onScreenProjectionRef = useRef(onScreenProjection);
  onScreenProjectionRef.current = onScreenProjection;

  const shadowTex = useMemo(() => createSoftShadowTexture(), []);

  // Dedicated world-space 3D LookAt target object driven by camera eye-contact + organic micro-saccades
  const lookAtTargetObj = useMemo(() => {
    const obj = new THREE.Object3D();
    obj.name = 'MochiLookAtTarget';
    obj.position.set(0, 1.05, 2.0);
    return obj;
  }, []);

  // Configure active VRM: MToon cel-shader & shadow polish, SpringBone reset flag, LookAt target, & Headset_Prop
  const vrmBinding = useMemo(() => {
    if (!vrm) return null;

    const mtoonEntries: TunedMToonEntry[] = [];
    const headsetNodes: THREE.Object3D[] = [];
    const plushEarNodes: THREE.Object3D[] = [];
    const customShyExprNames: string[] = [];

    vrm.scene.traverse((obj) => {
      if (obj.name === 'Headset_Prop' || /Headset_Prop/i.test(obj.name)) {
        headsetNodes.push(obj);
      }
      if (/Mochi_PlushEars|PlushEar/i.test(obj.name)) {
        plushEarNodes.push(obj);
      }

      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const combinedNames = `${mesh.name} ${mats.map((m) => m?.name || '').join(' ')}`;

        const isFaceOrSkin = /face|skin|head|cheek/i.test(combinedNames);
        const isEyeOrFacialDetail =
          /eye|iris|highlight|brow|lash|mouth|teeth|tongue|blush|line/i.test(combinedNames);

        // Cast crisp character shadow onto room floor/furniture; disable receiveShadow on anime skin/clothes to prevent shadow-map acne
        mesh.castShadow = !isEyeOrFacialDetail;
        mesh.receiveShadow = false;

        for (const m of mats) {
          if (m && (m as MToonMaterial).isMToonMaterial) {
            const mtoon = m as MToonMaterial;
            if (!mtoonEntries.some((e) => e.material === mtoon)) {
              tuneVrmMToonMaterial(mtoon, isFaceOrSkin || isEyeOrFacialDetail, outfit);
              mtoonEntries.push({
                material: mtoon,
                rimScale: isFaceOrSkin || isEyeOrFacialDetail ? 0.34 : 1.0,
              });
            }
          }
        }
      }
    });

    // Discover any custom blush/shy expression defined in the VRM
    if (vrm.expressionManager) {
      for (const exprName of Object.keys(vrm.expressionManager.customExpressionMap)) {
        if (/shy|blush|cheek|embarrass/i.test(exprName)) {
          customShyExprNames.push(exprName);
        }
      }
    }

    // Bind LookAt target object for smooth eye tracking & micro-saccades
    if (vrm.lookAt) {
      vrm.lookAt.target = lookAtTargetObj;
      vrm.lookAt.autoUpdate = true;
    }

    const rawHeadBone = vrm.humanoid.getRawBoneNode('head');
    const normHeadBone = vrm.humanoid.getNormalizedBoneNode('head');
    const normNeckBone = vrm.humanoid.getNormalizedBoneNode('neck');
    const normLeftArm = vrm.humanoid.getNormalizedBoneNode('leftUpperArm');
    const normRightArm = vrm.humanoid.getNormalizedBoneNode('rightUpperArm');

    let runtimeHeadset: THREE.Group | null = null;
    if (headsetNodes.length === 0 && rawHeadBone) {
      runtimeHeadset = createRuntimeCatEarHeadset();
      rawHeadBone.add(runtimeHeadset);
      headsetNodes.push(runtimeHeadset);
    }

    return {
      vrm,
      mtoonEntries,
      headsetNodes,
      plushEarNodes,
      runtimeHeadset,
      rawHeadBone,
      normHeadBone,
      normNeckBone,
      normLeftArm,
      normRightArm,
      customShyExprNames,
      springInitialized: false,
    };
  }, [vrm, outfit, lookAtTargetObj]);

  // Clean up runtime fallback headset node if VRM switches
  useEffect(() => {
    return () => {
      if (vrmBinding?.runtimeHeadset && vrmBinding.runtimeHeadset.parent) {
        vrmBinding.runtimeHeadset.parent.remove(vrmBinding.runtimeHeadset);
      }
    };
  }, [vrmBinding]);

  // Clone legacy `.glb` ONLY when `vrm === null`
  const fallbackGlbBinding = useMemo(() => {
    if (vrm || !fallbackGltf) return null;

    const cloned = cloneSkeleton(fallbackGltf.scene);
    let headBone: THREE.Object3D | null = null;
    const headsetNodes: THREE.Object3D[] = [];
    const plushEarNodes: THREE.Object3D[] = [];

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        if (/FaceOverlay/i.test(m.name)) {
          m.visible = false;
          return;
        }
        m.castShadow = !/FacePlate|^Mochi_Face/i.test(m.name);
        m.receiveShadow = false;
        if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
          m.frustumCulled = false;
        }
      }
      if (obj.name === 'Headset_Prop' || /Headset_Prop/i.test(obj.name)) {
        headsetNodes.push(obj);
      }
      if (/Mochi_PlushEars|PlushEar/i.test(obj.name)) {
        plushEarNodes.push(obj);
      }
      if (!headBone && /^head$/i.test(obj.name)) {
        headBone = obj;
      }
    });

    return {
      scene: cloned,
      headBone,
      headsetNodes,
      plushEarNodes,
      animations: fallbackGltf.animations ?? [],
    };
  }, [vrm, fallbackGltf]);

  // AnimationMixer + smooth cross-fade controller (drives VRM normalized skeleton or fallback GLB)
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const activePlayingClipRef = useRef<THREE.AnimationClip | null>(null);
  const activeClipNameRef = useRef<MochiClipName>('Idle');

  // Varied organic idle cycling state (`idle_relax` <-> `idle_look_around` / `idle_maid` every 11-17s)
  const idleCycleRef = useRef<{
    variant: VrmaClipId;
    nextSwitchAt: number;
    returnToRelaxAt: number;
    altToggle: number;
  }>({
    variant: 'Idle_Relax',
    nextSwitchAt: 11 + Math.random() * 6,
    returnToRelaxAt: -1,
    altToggle: 0,
  });

  useEffect(() => {
    const animRoot = vrmBinding ? vrmBinding.vrm.scene : fallbackGlbBinding?.scene ?? null;
    if (!animRoot) {
      mixerRef.current = null;
      activeActionRef.current = null;
      activePlayingClipRef.current = null;
      return;
    }

    const mixer = new THREE.AnimationMixer(animRoot);
    mixerRef.current = mixer;
    activeActionRef.current = null;
    activePlayingClipRef.current = null;

    return () => {
      mixer.stopAllAction();
      mixerRef.current = null;
      activeActionRef.current = null;
      activePlayingClipRef.current = null;
    };
  }, [vrmBinding, fallbackGlbBinding]);

  const playResolvedAnimationClip = (clip: THREE.AnimationClip | null, fadeSec = 0.3) => {
    const mixer = mixerRef.current;
    if (!mixer || !clip) return;
    if (activePlayingClipRef.current === clip && activeActionRef.current) return;

    const nextAction = mixer.clipAction(clip);
    const prevAction = activeActionRef.current;
    if (prevAction === nextAction) return;

    if (prevAction) {
      prevAction.fadeOut(fadeSec);
    }
    nextAction.reset();
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    nextAction.fadeIn(prevAction ? fadeSec : 0.08);
    nextAction.play();

    activeActionRef.current = nextAction;
    activePlayingClipRef.current = clip;
  };

  // Locomotion & Physical Reaction State Machine Ref
  const initialGoal = useMemo(
    () => buildDestinationGoal(targetAnchorId, customFloorTarget),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const locoRef = useRef<{
    phase: LocoPhase;
    pos: THREE.Vector3;
    yaw: number;
    currentGoal: DestinationGoal;
    pendingGoal: DestinationGoal | null;
    activeGoalKey: string;
    arrivedAnchorId: RoomAnchorId;
    waypoints: [number, number, number][];
    wpIndex: number;
    stepFrom: THREE.Vector3;
    stepTo: THREE.Vector3;
    stepElapsed: number;
    steppingDownFromBed: boolean;
    walkStartPerf: number;
    progressCheckPerf: number;
    progressCheckX: number;
    progressCheckZ: number;
    reactionClip: MochiClipName | null;
    reactionVrma: VrmaClipId | null;
    reactionUntil: number;
    bounceImpulse: number;
    pokeJiggleElapsed: number;
    gazeYaw: number;
    gazePitch: number;
  }>({
    phase: 'at_dest',
    pos: new THREE.Vector3(...initialGoal.interactPos),
    yaw: initialGoal.interactYaw,
    currentGoal: initialGoal,
    pendingGoal: null,
    activeGoalKey: initialGoal.key,
    arrivedAnchorId: initialGoal.anchorId,
    waypoints: [],
    wpIndex: 0,
    stepFrom: new THREE.Vector3(),
    stepTo: new THREE.Vector3(),
    stepElapsed: 0,
    steppingDownFromBed: false,
    walkStartPerf: 0,
    progressCheckPerf: 0,
    progressCheckX: initialGoal.interactPos[0],
    progressCheckZ: initialGoal.interactPos[2],
    reactionClip: null,
    reactionVrma: null,
    reactionUntil: 0,
    bounceImpulse: 0,
    pokeJiggleElapsed: -1,
    gazeYaw: 0,
    gazePitch: 0,
  });

  // Smoothed 3D VRM BlendShape Expression, 5-Viseme Lip-Sync, Blink & Eye Micro-Saccade State
  const facialStateRef = useRef({
    happy: 0,
    angry: 0,
    sad: 0,
    relaxed: 0,
    surprised: 0,
    customShy: 0,
    aa: 0,
    ih: 0,
    ou: 0,
    ee: 0,
    oh: 0,
    talkEnvelope: 0,
    nextBlinkAt: 2.8 + Math.random() * 2.0,
    blinkElapsed: -1,
    pendingDoubleBlink: false,
    nextSaccadeAt: 1.8 + Math.random() * 1.5,
    saccadeTargetYaw: 0,
    saccadeTargetPitch: 0,
    saccadeYaw: 0,
    saccadePitch: 0,
    lastExpression: 'neutral' as Mochi3DFaceExpression,
  });

  const startWalkingToGoal = (nextGoal: DestinationGoal) => {
    const loco = locoRef.current;
    const nowPerf = performance.now();
    loco.currentGoal = nextGoal;
    loco.pendingGoal = null;
    loco.reactionVrma = null;
    loco.pos.y = ROOM_BOUNDS.floorY;
    loco.waypoints = findSmoothFloorPath(
      [loco.pos.x, loco.pos.z],
      [nextGoal.approachPos[0], nextGoal.approachPos[2]],
    );
    loco.wpIndex = 0;
    loco.walkStartPerf = nowPerf;
    loco.progressCheckPerf = nowPerf;
    loco.progressCheckX = loco.pos.x;
    loco.progressCheckZ = loco.pos.z;
    loco.phase = 'walking';
  };

  useEffect(() => {
    const nextGoal = buildDestinationGoal(targetAnchorId, customFloorTarget);
    const loco = locoRef.current;
    if (nextGoal.key === loco.activeGoalKey) return;

    loco.activeGoalKey = nextGoal.key;

    if (loco.phase === 'walking') {
      startWalkingToGoal(nextGoal);
      return;
    }

    if (loco.phase === 'stepping_down') {
      loco.pendingGoal = nextGoal;
      return;
    }

    if (loco.phase === 'stepping_up') {
      loco.pendingGoal = nextGoal;
      loco.stepFrom.copy(loco.pos);
      loco.stepTo.set(
        loco.currentGoal.approachPos[0],
        ROOM_BOUNDS.floorY,
        loco.currentGoal.approachPos[2],
      );
      loco.stepElapsed = 0;
      loco.steppingDownFromBed =
        loco.currentGoal.anchorId === 'bed' || activeClipNameRef.current === 'Sleep_Bed';
      loco.phase = 'stepping_down';
      return;
    }

    const distFromApproachXZ = Math.hypot(
      loco.pos.x - loco.currentGoal.approachPos[0],
      loco.pos.z - loco.currentGoal.approachPos[2],
    );
    const isRaisedOrOffset = loco.pos.y > 0.005 || distFromApproachXZ > 0.04;

    if (isRaisedOrOffset) {
      loco.pendingGoal = nextGoal;
      loco.stepFrom.copy(loco.pos);
      loco.stepTo.set(
        loco.currentGoal.approachPos[0],
        ROOM_BOUNDS.floorY,
        loco.currentGoal.approachPos[2],
      );
      loco.stepElapsed = 0;
      loco.steppingDownFromBed =
        loco.arrivedAnchorId === 'bed' ||
        loco.currentGoal.anchorId === 'bed' ||
        activeClipNameRef.current === 'Sleep_Bed';
      loco.phase = 'stepping_down';

      // Immediately cross-fade out of horizontal `Sleep_Bed` / seated `Sit_*` into upright `Idle`
      // so she never slides diagonally off the bed or chair while still lying horizontal!
      if (vrmBinding) {
        const wakeClip = resolveVrmaClipForState(vrmaClips, 'Idle', 'Idle_Relax', null);
        playResolvedAnimationClip(wakeClip, 0.16);
      } else if (fallbackGlbBinding) {
        const wakeFb = findFallbackGlbClip(fallbackGlbBinding.animations, 'Idle');
        playResolvedAnimationClip(wakeFb, 0.16);
      }
      activeClipNameRef.current = 'Idle';
    } else {
      startWalkingToGoal(nextGoal);
    }
  }, [targetAnchorId, customFloorTarget, vrmBinding, vrmaClips, fallbackGlbBinding]);

  // Transient `happy` squint-smile timer so persistent `mood === 'happy'` or `voiceCallActive`
  // relaxes back to open-eyed sparkling 3D amber gaze after an initial 2.5s greeting smile!
  const happyMoodBurstUntilRef = useRef<number>(0);
  const prevMoodPropRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (mood === 'happy' && prevMoodPropRef.current !== 'happy') {
      happyMoodBurstUntilRef.current = performance.now() + 2500;
    }
    prevMoodPropRef.current = mood;
  }, [mood]);

  const prevVoiceCallRef = useRef(voiceCallActive);
  useEffect(() => {
    if (voiceCallActive && !prevVoiceCallRef.current) {
      const now = performance.now();
      happyMoodBurstUntilRef.current = now + 2400;
      const loco = locoRef.current;
      if (loco.phase === 'at_dest' && loco.pos.y < 0.05) {
        loco.reactionClip = 'Wave_Happy';
        loco.reactionVrma = 'Wave_Happy';
        loco.reactionUntil = now + 2100;
      }
    }
    prevVoiceCallRef.current = voiceCallActive;
  }, [voiceCallActive]);

  const triggerPokeReaction = (exprHint: Mochi3DFaceExpression) => {
    const loco = locoRef.current;
    loco.reactionClip = 'Wave_Happy';
    loco.reactionVrma =
      exprHint === 'crying'
        ? 'React_Sad'
        : exprHint === 'angry_puff'
          ? 'React_Angry'
          : exprHint === 'shy'
            ? 'React_Shy'
            : 'Wave_Happy';
    loco.reactionUntil = performance.now() + 2200;
    loco.bounceImpulse = 1.0;
    loco.pokeJiggleElapsed = 0;
  };

  const prevPokeRef = useRef(pokeSeq);
  useEffect(() => {
    if (pokeSeq !== prevPokeRef.current) {
      prevPokeRef.current = pokeSeq;
      const resolved = resolveFaceExpression(
        mood,
        faceExpressionOverride,
        activeClipNameRef.current,
        performance.now() < happyMoodBurstUntilRef.current,
      );
      triggerPokeReaction(resolved === 'neutral' ? 'shy' : resolved);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pokeSeq]);

  const prevEatRef = useRef(eatSeq);
  useEffect(() => {
    if (eatSeq !== prevEatRef.current) {
      prevEatRef.current = eatSeq;
      const loco = locoRef.current;
      loco.reactionClip = 'Eat_Snack';
      loco.reactionVrma = 'Eat_Snack';
      loco.reactionUntil = performance.now() + 1950;
      loco.bounceImpulse = 0.72;
      loco.pokeJiggleElapsed = 0;
    }
  }, [eatSeq]);

  const scratch = useMemo(
    () => ({
      headOrigin: new THREE.Vector3(),
      headUp: new THREE.Vector3(),
      headWorld: new THREE.Vector3(),
      mouthWorld: new THREE.Vector3(),
      forwardWorld: new THREE.Vector3(),
      rightWorld: new THREE.Vector3(),
      lookAtWorld: new THREE.Vector3(),
      ndc: new THREE.Vector3(),
      camLocal: new THREE.Vector3(),
      neckEuler: new THREE.Euler(0, 0, 0, 'YXZ'),
      headEuler: new THREE.Euler(0, 0, 0, 'YXZ'),
      addonQuat: new THREE.Quaternion(),
      rootWorldQuat: new THREE.Quaternion(),
      headWorldQuat: new THREE.Quaternion(),
      rimTargetColor: new THREE.Color(),
    }),
    [],
  );

  useFrame((state, rawDelta) => {
    const locoDt = Math.min(rawDelta, 0.22);
    const animDt = Math.min(rawDelta, 0.08);
    const physicsDt = Math.min(rawDelta, 0.05);
    const elapsed = state.clock.elapsedTime;
    const nowPerf = performance.now();
    const loco = locoRef.current;
    const facial = facialStateRef.current;

    let baseClip: MochiClipName = loco.currentGoal.animation;

    // ================= 1. 4-PHASE GROUNDED LOCOMOTION =================
    if (loco.phase === 'stepping_down') {
      const dur = loco.steppingDownFromBed ? 0.38 : 0.26;
      loco.stepElapsed += locoDt;
      const t = Math.min(1, loco.stepElapsed / dur);

      // When waking from bed, upright in-place during the first 36% before stepping off onto the floor
      const movePhase = loco.steppingDownFromBed
        ? THREE.MathUtils.clamp((t - 0.36) / 0.64, 0, 1)
        : t;
      const smooth = movePhase * movePhase * (3 - 2 * movePhase);
      loco.pos.lerpVectors(loco.stepFrom, loco.stepTo, smooth);

      const dx = loco.stepTo.x - loco.stepFrom.x;
      const dz = loco.stepTo.z - loco.stepFrom.z;
      if (Math.hypot(dx, dz) > 0.02) {
        loco.yaw = slerpAngleRad(
          loco.yaw,
          Math.atan2(dx, dz),
          MOCHI_3D_LOCOMOTION.turnSpeedRadPerSec * locoDt,
        );
      }
      baseClip = movePhase > 0.25 ? 'Walk' : 'Idle';

      if (t >= 1) {
        loco.steppingDownFromBed = false;
        loco.pos.set(loco.stepTo.x, ROOM_BOUNDS.floorY, loco.stepTo.z);
        const nextGoal = loco.pendingGoal ?? loco.currentGoal;
        startWalkingToGoal(nextGoal);
      }
    } else if (loco.phase === 'walking') {
      loco.pos.y = ROOM_BOUNDS.floorY;
      let moveBudget = MOCHI_3D_LOCOMOTION.walkSpeedMps * locoDt;

      while (moveBudget > 0 && loco.wpIndex < loco.waypoints.length) {
        const [wx, , wz] = loco.waypoints[loco.wpIndex];
        const dx = wx - loco.pos.x;
        const dz = wz - loco.pos.z;
        const dist = Math.hypot(dx, dz);

        if (dist <= moveBudget || dist < 0.008) {
          loco.pos.x = wx;
          loco.pos.z = wz;
          moveBudget -= dist;
          loco.wpIndex++;
        } else {
          loco.pos.x += (dx / dist) * moveBudget;
          loco.pos.z += (dz / dist) * moveBudget;
          loco.yaw = slerpAngleRad(
            loco.yaw,
            Math.atan2(dx, dz),
            MOCHI_3D_LOCOMOTION.turnSpeedRadPerSec * locoDt,
          );
          moveBudget = 0;
        }
      }

      // Anti-stall watchdog
      let stalled = nowPerf - loco.walkStartPerf > 3400;
      if (!stalled && nowPerf - loco.progressCheckPerf >= 450) {
        const moved = Math.hypot(
          loco.pos.x - loco.progressCheckX,
          loco.pos.z - loco.progressCheckZ,
        );
        if (moved < 0.02) {
          stalled = true;
        } else {
          loco.progressCheckPerf = nowPerf;
          loco.progressCheckX = loco.pos.x;
          loco.progressCheckZ = loco.pos.z;
        }
      }

      if (stalled) {
        const g = loco.currentGoal;
        loco.pos.set(g.approachPos[0], ROOM_BOUNDS.floorY, g.approachPos[2]);
        loco.wpIndex = loco.waypoints.length;
      }

      baseClip = 'Walk';

      if (loco.wpIndex >= loco.waypoints.length) {
        const g = loco.currentGoal;
        const stepDist = Math.hypot(
          g.interactPos[0] - loco.pos.x,
          g.interactPos[1] - loco.pos.y,
          g.interactPos[2] - loco.pos.z,
        );

        if (stepDist < 0.025) {
          loco.pos.set(...g.interactPos);
          loco.arrivedAnchorId = g.anchorId;
          loco.phase = 'at_dest';
          baseClip = g.animation;
        } else {
          loco.stepFrom.copy(loco.pos);
          loco.stepTo.set(...g.interactPos);
          loco.stepElapsed = 0;
          loco.phase = 'stepping_up';
        }
      }
    } else if (loco.phase === 'stepping_up') {
      const dur = 0.32;
      loco.stepElapsed += locoDt;
      const t = Math.min(1, loco.stepElapsed / dur);
      const smooth = t * t * (3 - 2 * t);
      loco.pos.lerpVectors(loco.stepFrom, loco.stepTo, smooth);

      if (loco.stepTo.y > 0.06) {
        loco.pos.y += Math.sin(Math.PI * t) * 0.035;
      }

      loco.yaw = slerpAngleRad(
        loco.yaw,
        loco.currentGoal.interactYaw,
        MOCHI_3D_LOCOMOTION.turnSpeedRadPerSec * locoDt,
      );
      baseClip = t > 0.42 ? loco.currentGoal.animation : 'Idle';

      if (t >= 1) {
        loco.pos.copy(loco.stepTo);
        loco.arrivedAnchorId = loco.currentGoal.anchorId;
        loco.phase = 'at_dest';
        baseClip = loco.currentGoal.animation;
      }
    } else {
      loco.pos.set(...loco.currentGoal.interactPos);
      loco.arrivedAnchorId = loco.currentGoal.anchorId;

      const shouldFaceCamera =
        loco.currentGoal.isCustomFloor ||
        loco.currentGoal.anchorId === 'center' ||
        ((chatOpen || voiceCallActive) &&
          loco.currentGoal.anchorId !== 'bed' &&
          loco.currentGoal.anchorId !== 'pc_desk' &&
          loco.currentGoal.anchorId !== 'desk') ||
        (loco.reactionClip !== null &&
          nowPerf < loco.reactionUntil &&
          loco.pos.y < 0.05);

      const desiredYaw = shouldFaceCamera
        ? Math.atan2(camera.position.x - loco.pos.x, camera.position.z - loco.pos.z)
        : loco.currentGoal.interactYaw;

      loco.yaw = slerpAngleRad(
        loco.yaw,
        desiredYaw,
        MOCHI_3D_LOCOMOTION.turnSpeedRadPerSec * 0.75 * locoDt,
      );
      baseClip = loco.currentGoal.animation;
    }

    // Apply root transform (NEVER touch `vrm.scene.rotation.y` so `VRMUtils.rotateVRM0` stays intact!)
    if (rootGroupRef.current) {
      rootGroupRef.current.position.copy(loco.pos);
      rootGroupRef.current.rotation.set(0, loco.yaw, 0);
    }

    // ================= 2. RESOLVE EMOTION, REACTION GESTURES & VARIED IDLES =================
    if (loco.reactionClip && nowPerf >= loco.reactionUntil) {
      loco.reactionClip = null;
      loco.reactionVrma = null;
    }

    const effectiveClip: MochiClipName =
      loco.phase === 'at_dest' && loco.reactionClip && baseClip !== 'Sleep_Bed'
        ? loco.reactionClip
        : baseClip;
    activeClipNameRef.current = effectiveClip;

    const allowHappySquint = nowPerf < happyMoodBurstUntilRef.current;
    const resolvedExpr = resolveFaceExpression(
      mood,
      faceExpressionOverride,
      effectiveClip,
      allowHappySquint,
    );

    // Trigger natural `.vrma` emotional reaction gesture on mood/expression shifts while standing
    if (resolvedExpr !== facial.lastExpression) {
      facial.lastExpression = resolvedExpr;
      const isStandingFree =
        loco.phase === 'at_dest' && loco.pos.y < 0.05 && baseClip !== 'Sleep_Bed';
      if (isStandingFree && !loco.reactionVrma) {
        if (resolvedExpr === 'shy') {
          loco.reactionVrma = 'React_Shy';
          loco.reactionUntil = nowPerf + 2400;
        } else if (resolvedExpr === 'angry_puff') {
          loco.reactionVrma = 'React_Angry';
          loco.reactionUntil = nowPerf + 2600;
        } else if (resolvedExpr === 'crying') {
          loco.reactionVrma = 'React_Sad';
          loco.reactionUntil = nowPerf + 2900;
        } else if (resolvedExpr === 'thinking') {
          loco.reactionVrma = 'Thinking';
          loco.reactionUntil = nowPerf + 3400;
        }
      }
    }

    // Organic 11-17s Varied Idle Cycle (`Idle_Relax` <-> `Idle_LookAround` / `Idle_Maid`)
    const idleCycle = idleCycleRef.current;
    if (effectiveClip === 'Idle' && !loco.reactionVrma) {
      if (idleCycle.variant === 'Idle_Relax' && elapsed >= idleCycle.nextSwitchAt) {
        idleCycle.altToggle = (idleCycle.altToggle + 1) % 2;
        const nextVar: VrmaClipId =
          idleCycle.altToggle === 0 ? 'Idle_LookAround' : 'Idle_Maid';
        idleCycle.variant = vrmaClips.has(nextVar) ? nextVar : 'Idle_LookAround';
        const clipDur = vrmaClips.get(idleCycle.variant)?.duration ?? 4.8;
        idleCycle.returnToRelaxAt = elapsed + Math.min(6.4, Math.max(3.6, clipDur - 0.25));
      } else if (
        idleCycle.variant !== 'Idle_Relax' &&
        idleCycle.returnToRelaxAt > 0 &&
        elapsed >= idleCycle.returnToRelaxAt
      ) {
        idleCycle.variant = 'Idle_Relax';
        idleCycle.returnToRelaxAt = -1;
        idleCycle.nextSwitchAt = elapsed + 11 + Math.random() * 6;
      }
    } else if (idleCycle.variant !== 'Idle_Relax') {
      idleCycle.variant = 'Idle_Relax';
      idleCycle.returnToRelaxAt = -1;
      idleCycle.nextSwitchAt = elapsed + 11 + Math.random() * 6;
    }

    // Step `.vrma` or fallback `.glb` AnimationMixer
    if (vrmBinding) {
      const activeReaction =
        loco.phase === 'at_dest' && baseClip !== 'Sleep_Bed' && nowPerf < loco.reactionUntil
          ? loco.reactionVrma ??
            (resolvedExpr === 'thinking' && loco.pos.y < 0.05 ? 'Thinking' : null)
          : null;

      const targetVrmaClip = resolveVrmaClipForState(
        vrmaClips,
        effectiveClip,
        idleCycle.variant,
        activeReaction,
      );
      if (targetVrmaClip) {
        const wakingFromSleep =
          activePlayingClipRef.current?.name === 'Sleep_Bed' &&
          targetVrmaClip.name !== 'Sleep_Bed';
        const fadeSec = wakingFromSleep ? 0.16 : effectiveClip === 'Idle' ? 0.36 : 0.26;
        playResolvedAnimationClip(targetVrmaClip, fadeSec);
      }
    } else if (fallbackGlbBinding) {
      const fbClip = findFallbackGlbClip(fallbackGlbBinding.animations, effectiveClip);
      playResolvedAnimationClip(fbClip, 0.28);
    }

    if (mixerRef.current) {
      mixerRef.current.update(animDt);
    }

    // Gentle relaxed A-pose breathing ONLY if VRM loaded while `.vrma` files are still downloading
    if (vrmBinding && vrmaClips.size === 0) {
      vrmBinding.vrm.humanoid.resetNormalizedPose();
      const armSway = Math.sin(elapsed * 2.1) * 0.025;
      if (vrmBinding.normLeftArm) {
        vrmBinding.normLeftArm.rotation.set(0.06, 0, -1.06 + armSway);
      }
      if (vrmBinding.normRightArm) {
        vrmBinding.normRightArm.rotation.set(0.06, 0, 1.06 - armSway);
      }
    }

    // ================= 3. HEADSET PROP TOGGLE & AUTO-HIDE PLUSH EARS =================
    const isAtPcDesk = loco.arrivedAnchorId === 'pc_desk' && loco.phase === 'at_dest';
    const effectiveWearHeadset = Boolean(wearHeadset || isAtPcDesk);
    const activeHeadsets = vrmBinding
      ? vrmBinding.headsetNodes
      : fallbackGlbBinding?.headsetNodes ?? [];
    for (let i = 0; i < activeHeadsets.length; i++) {
      activeHeadsets[i].visible = effectiveWearHeadset;
    }
    const activePlushEars = vrmBinding
      ? vrmBinding.plushEarNodes
      : fallbackGlbBinding?.plushEarNodes ?? [];
    for (let i = 0; i < activePlushEars.length; i++) {
      activePlushEars[i].visible = !effectiveWearHeadset;
    }

    // ================= 4. EYE MICRO-SACCADES, CAMERA GAZE & POKE SPRINGBONE IMPULSE =================
    if (elapsed >= facial.nextSaccadeAt) {
      facial.nextSaccadeAt = elapsed + 1.8 + Math.random() * 1.7;
      // Human eye micro-saccade: 0.8deg - 1.8deg (0.014 - 0.031 rad)
      const mag = THREE.MathUtils.degToRad(0.8 + Math.random() * 1.0);
      const ang = Math.random() * Math.PI * 2;
      facial.saccadeTargetYaw = Math.cos(ang) * mag;
      facial.saccadeTargetPitch = Math.sin(ang) * mag * 0.72;
    }
    const saccadeAlpha = 1 - Math.exp(-animDt * 18.0);
    facial.saccadeYaw = THREE.MathUtils.lerp(
      facial.saccadeYaw,
      facial.saccadeTargetYaw,
      saccadeAlpha,
    );
    facial.saccadePitch = THREE.MathUtils.lerp(
      facial.saccadePitch,
      facial.saccadeTargetPitch,
      saccadeAlpha,
    );

    // Expression-driven gaze bias (bashful downward/sideways for `shy`, upward thoughtful for `thinking`)
    let exprYawBias = 0;
    let exprPitchBias = 0;
    if (resolvedExpr === 'shy') {
      const shyPeek = Math.sin(elapsed * 1.4) > 0.72 ? 0.35 : 1.0;
      exprYawBias = 0.16 * shyPeek;
      exprPitchBias = -0.11 * shyPeek;
    } else if (resolvedExpr === 'thinking') {
      exprYawBias = -0.14;
      exprPitchBias = 0.14;
    }

    let targetGazeYaw = 0;
    let targetGazePitch = 0;
    const isSleeping = effectiveClip === 'Sleep_Bed';
    const wantsEyeContact =
      !isSleeping &&
      (voiceCallActive ||
        chatOpen ||
        loco.currentGoal.anchorId === 'center' ||
        loco.currentGoal.isCustomFloor);

    if (wantsEyeContact && rootGroupRef.current) {
      rootGroupRef.current.updateWorldMatrix(true, false);
      scratch.camLocal.copy(camera.position);
      rootGroupRef.current.worldToLocal(scratch.camLocal);

      const rawYaw = Math.atan2(scratch.camLocal.x, scratch.camLocal.z);
      const horizDist = Math.max(0.35, Math.hypot(scratch.camLocal.x, scratch.camLocal.z));
      const eyeElev = loco.pos.y > 0.1 ? 0.76 : 1.04;
      const rawPitch = Math.atan2(scratch.camLocal.y - eyeElev, horizDist);

      if (Math.abs(rawYaw) < 1.42) {
        targetGazeYaw = THREE.MathUtils.clamp(rawYaw * 0.65, -0.36, 0.36);
        targetGazePitch = THREE.MathUtils.clamp(rawPitch * 0.52, -0.2, 0.22);
      }
    }

    const gazeAlpha = 1 - Math.exp(-animDt * 6.5);
    loco.gazeYaw = THREE.MathUtils.lerp(loco.gazeYaw, targetGazeYaw, gazeAlpha);
    loco.gazePitch = THREE.MathUtils.lerp(loco.gazePitch, targetGazePitch, gazeAlpha);

    // Damped harmonic head jiggle on poke -> physically excites VRMSpringBone hair locks & plush ears!
    let pokeHeadYaw = 0;
    let pokeHeadRoll = 0;
    if (loco.pokeJiggleElapsed >= 0) {
      loco.pokeJiggleElapsed += animDt;
      if (loco.pokeJiggleElapsed > 0.72) {
        loco.pokeJiggleElapsed = -1;
      } else {
        const j = loco.pokeJiggleElapsed;
        const env = Math.exp(-j * 5.6);
        pokeHeadYaw = Math.sin(j * 26.0) * env * 0.085;
        pokeHeadRoll = Math.cos(j * 22.0) * env * 0.065;
      }
    }

    // Apply additive Neck (35%) + Head (65%) rotation onto VRM NORMALIZED humanoid bones BEFORE `vrm.update()`
    if (vrmBinding) {
      const totalHeadYaw = loco.gazeYaw + exprYawBias * 0.45 + pokeHeadYaw;
      const totalHeadPitch = -loco.gazePitch - exprPitchBias * 0.4;

      if (
        vrmBinding.normNeckBone &&
        (Math.abs(totalHeadYaw) > 0.002 || Math.abs(totalHeadPitch) > 0.002)
      ) {
        scratch.neckEuler.set(totalHeadPitch * 0.35, totalHeadYaw * 0.35, 0, 'YXZ');
        scratch.addonQuat.setFromEuler(scratch.neckEuler);
        vrmBinding.normNeckBone.quaternion.multiply(scratch.addonQuat);
      }

      if (
        vrmBinding.normHeadBone &&
        (Math.abs(totalHeadYaw) > 0.002 ||
          Math.abs(totalHeadPitch) > 0.002 ||
          Math.abs(pokeHeadRoll) > 0.002)
      ) {
        scratch.headEuler.set(totalHeadPitch * 0.65, totalHeadYaw * 0.65, pokeHeadRoll, 'YXZ');
        scratch.addonQuat.setFromEuler(scratch.headEuler);
        vrmBinding.normHeadBone.quaternion.multiply(scratch.addonQuat);
      }

      // Position 3D LookAt target in world space (camera eye-contact or forward activity + micro-saccades)
      if (rootGroupRef.current) {
        rootGroupRef.current.getWorldQuaternion(scratch.rootWorldQuat);
        scratch.forwardWorld.set(0, 0, 1).applyQuaternion(scratch.rootWorldQuat);
        scratch.rightWorld.set(1, 0, 0).applyQuaternion(scratch.rootWorldQuat);

        const eyeWorldY = loco.pos.y + (loco.pos.y > 0.1 ? 0.78 : 1.04);
        if (wantsEyeContact) {
          scratch.lookAtWorld.copy(camera.position);
        } else {
          scratch.lookAtWorld
            .set(loco.pos.x, eyeWorldY, loco.pos.z)
            .addScaledVector(scratch.forwardWorld, 1.85);
        }

        const gazeDist = Math.max(
          0.9,
          scratch.lookAtWorld.distanceTo(loco.pos),
        );
        const combinedEyeYaw = facial.saccadeYaw + exprYawBias;
        const combinedEyePitch = facial.saccadePitch + exprPitchBias;

        scratch.lookAtWorld.addScaledVector(
          scratch.rightWorld,
          Math.tan(combinedEyeYaw) * gazeDist,
        );
        scratch.lookAtWorld.y += Math.tan(combinedEyePitch) * gazeDist;
        lookAtTargetObj.position.copy(scratch.lookAtWorld);
        lookAtTargetObj.updateMatrixWorld();
      }
    }

    // ================= 5. VRM 3D BLENDSHAPE EMOTIONS, 5-VISEME LIP-SYNC, BLINK & MTOON RIM =================
    if (vrmBinding) {
      const exprMgr = vrmBinding.vrm.expressionManager;
      if (exprMgr) {
        const isAsleep = resolvedExpr === 'sleepy' || isSleeping;

        // 5a. Smooth Base Emotion Targets
        const tgtHappy = resolvedExpr === 'happy' ? 1.0 : 0.0;
        const tgtAngry = resolvedExpr === 'angry_puff' ? 1.0 : 0.0;
        const tgtSad = resolvedExpr === 'crying' ? 1.0 : 0.0;
        const tgtRelaxed =
          resolvedExpr === 'shy'
            ? 0.72
            : isAsleep
              ? 0.35
              : resolvedExpr === 'thinking'
                ? 0.25
                : 0.0;
        const tgtSurprised = resolvedExpr === 'thinking' ? 0.15 : 0.0;
        const tgtCustomShy = resolvedExpr === 'shy' ? 1.0 : 0.0;

        const emoAlpha = 1 - Math.exp(-animDt * 9.5);
        facial.happy = THREE.MathUtils.lerp(facial.happy, tgtHappy, emoAlpha);
        facial.angry = THREE.MathUtils.lerp(facial.angry, tgtAngry, emoAlpha);
        facial.sad = THREE.MathUtils.lerp(facial.sad, tgtSad, emoAlpha);
        facial.relaxed = THREE.MathUtils.lerp(facial.relaxed, tgtRelaxed, emoAlpha);
        facial.surprised = THREE.MathUtils.lerp(facial.surprised, tgtSurprised, emoAlpha);
        facial.customShy = THREE.MathUtils.lerp(facial.customShy, tgtCustomShy, emoAlpha);

        exprMgr.setValue(VRMExpressionPresetName.Happy, facial.happy);
        exprMgr.setValue(VRMExpressionPresetName.Angry, facial.angry);
        exprMgr.setValue(VRMExpressionPresetName.Sad, facial.sad);
        exprMgr.setValue(VRMExpressionPresetName.Relaxed, facial.relaxed);
        exprMgr.setValue(VRMExpressionPresetName.Surprised, facial.surprised);

        for (let i = 0; i < vrmBinding.customShyExprNames.length; i++) {
          exprMgr.setValue(vrmBinding.customShyExprNames[i], facial.customShy);
        }

        // 5b. Organic Async 140ms 3D Eyelid Blink every 3.0 - 5.4s (with occasional double-blink)
        if (facial.blinkElapsed < 0 && elapsed >= facial.nextBlinkAt) {
          facial.blinkElapsed = 0;
          if (!facial.pendingDoubleBlink && Math.random() < 0.16) {
            facial.pendingDoubleBlink = true;
          } else {
            facial.pendingDoubleBlink = false;
          }
        }

        let blinkCurve = 0;
        if (facial.blinkElapsed >= 0) {
          facial.blinkElapsed += animDt;
          if (facial.blinkElapsed <= 0.052) {
            blinkCurve = facial.blinkElapsed / 0.052;
          } else if (facial.blinkElapsed <= 0.14) {
            const openT = (facial.blinkElapsed - 0.052) / 0.088;
            blinkCurve = 1 - openT * openT;
          } else {
            facial.blinkElapsed = -1;
            facial.nextBlinkAt = facial.pendingDoubleBlink
              ? elapsed + 0.11
              : elapsed + 3.0 + Math.random() * 2.4;
          }
        }

        // Suppress blink when happy/relaxed already curves eyes closed; hold 1.0 when asleep
        const blinkSuppression = THREE.MathUtils.clamp(
          1 - facial.happy * 1.25 - facial.relaxed * 0.92,
          0,
          1,
        );
        const finalBlink = isAsleep ? 1.0 : blinkCurve * blinkSuppression;
        exprMgr.setValue(VRMExpressionPresetName.Blink, finalBlink);

        // 5c. 5-Viseme Real 3D Mouth Lip-Sync (`aa`, `oh`, `ih`, `ou`, `ee`)
        let targetTalkAmp = 0;
        const hasAudioSpeech = speechAudioLevel > 0.02;
        if (!isAsleep && (hasAudioSpeech || isSpeaking)) {
          if (hasAudioSpeech) {
            targetTalkAmp = THREE.MathUtils.clamp((speechAudioLevel - 0.018) * 1.92, 0, 1.0);
          } else {
            const breathPause = Math.sin(elapsed * 3.3) < -0.78 ? 0.08 : 1.0;
            const cadence =
              0.46 +
              Math.sin(elapsed * 11.8) * 0.34 +
              Math.sin(elapsed * 18.6 + 0.85) * 0.24;
            targetTalkAmp = THREE.MathUtils.clamp(cadence * breathPause, 0.04, 0.88);
          }
        }

        const envRate = targetTalkAmp > facial.talkEnvelope ? 24.0 : 15.0;
        facial.talkEnvelope = THREE.MathUtils.lerp(
          facial.talkEnvelope,
          targetTalkAmp,
          1 - Math.exp(-animDt * envRate),
        );

        // Clamp total mouth openness slightly lower when `happy` is active so `happy + aa` never over-deforms
        const mouthGain = facial.talkEnvelope * (1.0 - facial.happy * 0.38);

        let tgtAa = 0;
        let tgtOh = 0;
        let tgtIh = 0;
        let tgtOu = !isAsleep && resolvedExpr === 'angry_puff' && mouthGain < 0.05 ? 0.22 : 0;
        let tgtEe = 0;

        if (mouthGain > 0.015) {
          const p1 = 0.5 + 0.5 * Math.sin(elapsed * 9.6);
          const p2 = 0.5 + 0.5 * Math.sin(elapsed * 13.9 + 1.65);
          const p3 = 0.5 + 0.5 * Math.cos(elapsed * 16.4 + 0.55);

          const rawAa = (0.34 + 0.66 * p1) * (0.38 + 0.62 * facial.talkEnvelope);
          const rawOh = (0.22 + 0.78 * p2 * (1 - p1 * 0.45)) * (0.35 + 0.65 * facial.talkEnvelope);
          const rawEe = 0.62 * p3 * (1 - facial.talkEnvelope * 0.32);
          const rawIh = 0.54 * (1 - p2) * p3;
          const rawOu = 0.48 * (1 - p1) * (1 - p3);
          const normSum = rawAa + rawOh + rawEe + rawIh + rawOu + 0.001;

          const totalBudget = Math.min(0.92, mouthGain * 1.12);
          tgtAa = (rawAa / normSum) * totalBudget;
          tgtOh = (rawOh / normSum) * totalBudget;
          tgtIh = (rawIh / normSum) * totalBudget;
          tgtOu = Math.max(tgtOu, (rawOu / normSum) * totalBudget);
          tgtEe = (rawEe / normSum) * totalBudget;
        }

        const visemeAlpha = 1 - Math.exp(-animDt * 22.0);
        facial.aa = THREE.MathUtils.lerp(facial.aa, tgtAa, visemeAlpha);
        facial.oh = THREE.MathUtils.lerp(facial.oh, tgtOh, visemeAlpha);
        facial.ih = THREE.MathUtils.lerp(facial.ih, tgtIh, visemeAlpha);
        facial.ou = THREE.MathUtils.lerp(facial.ou, tgtOu, visemeAlpha);
        facial.ee = THREE.MathUtils.lerp(facial.ee, tgtEe, visemeAlpha);

        exprMgr.setValue(VRMExpressionPresetName.Aa, facial.aa);
        exprMgr.setValue(VRMExpressionPresetName.Oh, facial.oh);
        exprMgr.setValue(VRMExpressionPresetName.Ih, facial.ih);
        exprMgr.setValue(VRMExpressionPresetName.Ou, facial.ou);
        exprMgr.setValue(VRMExpressionPresetName.Ee, facial.ee);
      }

      // 5d. Time-of-Day Adaptive MToon Fresnel Rim Light
      const rimSpec = MTOON_RIM_BY_SKY[skyMode];
      const rimLerp = 1 - Math.exp(-animDt * 4.5);
      for (let i = 0; i < vrmBinding.mtoonEntries.length; i++) {
        const entry = vrmBinding.mtoonEntries[i];
        const m = entry.material;
        scratch.rimTargetColor
          .set(rimSpec.color)
          .multiplyScalar(rimSpec.intensity * entry.rimScale);
        m.parametricRimColorFactor.lerp(scratch.rimTargetColor, rimLerp);
        m.parametricRimFresnelPowerFactor = THREE.MathUtils.lerp(
          m.parametricRimFresnelPowerFactor,
          rimSpec.fresnelPower,
          rimLerp,
        );
        m.parametricRimLiftFactor = THREE.MathUtils.lerp(
          m.parametricRimLiftFactor,
          rimSpec.lift * entry.rimScale,
          rimLerp,
        );
        m.rimLightingMixFactor = THREE.MathUtils.lerp(
          m.rimLightingMixFactor,
          rimSpec.lightingMix,
          rimLerp,
        );
      }
    }

    // ================= 6. SECONDARY BODY BOUNCE & REAL-TIME VRM SPRINGBONE PHYSICS =================
    if (loco.bounceImpulse > 0.001) {
      loco.bounceImpulse = Math.max(0, loco.bounceImpulse - animDt * 2.5);
    }

    if (bodyBounceRef.current) {
      const subtleBreath = vrmBinding ? 0 : Math.sin(elapsed * 2.3) * 0.006;
      const b = loco.bounceImpulse;
      const bounceWave = b > 0 ? Math.sin(b * Math.PI * 2.4) * b * 0.045 : 0;
      bodyBounceRef.current.scale.set(
        1 - bounceWave * 0.38,
        1 + subtleBreath + bounceWave,
        1 - bounceWave * 0.38,
      );
      bodyBounceRef.current.position.y = b > 0 ? Math.max(0, Math.sin(b * Math.PI) * 0.018) : 0;
    }

    if (vrmBinding) {
      if (!vrmBinding.springInitialized) {
        if (rootGroupRef.current) {
          rootGroupRef.current.updateMatrixWorld(true);
        }
        vrmBinding.vrm.update(0);
        vrmBinding.vrm.springBoneManager?.reset();
        vrmBinding.springInitialized = true;
      } else {
        // Updates humanoid (normalized -> raw), lookAt, expressionManager, springBoneManager, & MToon materials!
        vrmBinding.vrm.update(physicsDt);
      }
    }

    // ================= 7. GROUNDED CONTACT SHADOW DISC =================
    const isInBed = loco.arrivedAnchorId === 'bed' && loco.phase === 'at_dest';

    if (shadowMeshRef.current && shadowMatRef.current) {
      const surfaceY =
        loco.phase === 'walking'
          ? 0.008
          : Math.max(0.008, Math.min(loco.pos.y + 0.006, loco.stepTo.y + 0.006));
      const shadowZ = isSleeping ? loco.pos.z - 0.08 : loco.pos.z;
      shadowMeshRef.current.position.set(loco.pos.x, surfaceY, shadowZ);

      const baseScale = isSleeping ? 1.18 : 0.96;
      const pulse = 1 - Math.sin(elapsed * 2.2) * 0.02;
      shadowMeshRef.current.scale.set(
        baseScale * pulse,
        isSleeping ? 1.48 : baseScale * pulse,
        1,
      );
      shadowMatRef.current.opacity = isSleeping ? 0.2 : 0.78;
    }

    // ================= 8. ACCURATE 3D HEAD & MOUTH SCREEN PROJECTION =================
    if (onScreenProjectionRef.current && size.width > 0 && size.height > 0) {
      const trackedHeadBone =
        vrmBinding?.rawHeadBone ??
        vrmBinding?.normHeadBone ??
        fallbackGlbBinding?.headBone ??
        null;

      if (trackedHeadBone && rootGroupRef.current) {
        trackedHeadBone.updateWorldMatrix(true, false);
        trackedHeadBone.getWorldPosition(scratch.headOrigin);
        trackedHeadBone.getWorldQuaternion(scratch.headWorldQuat);
        rootGroupRef.current.getWorldQuaternion(scratch.rootWorldQuat);

        // Head-up direction blended gently with world +Y so speech bubbles always float cleanly above her ears/pillow
        scratch.headUp.set(0, 1, 0).applyQuaternion(scratch.headWorldQuat);
        scratch.headUp.y = Math.max(0.35, scratch.headUp.y);
        scratch.headUp.normalize();

        // True face-forward direction (+Z in character root space rotated by head gaze)
        scratch.forwardWorld.set(0, 0, 1).applyQuaternion(scratch.rootWorldQuat);
        scratch.forwardWorld.applyAxisAngle(
          new THREE.Vector3(0, 1, 0),
          loco.gazeYaw * 0.75,
        );

        const crownOffset = vrmBinding ? 0.31 : 0.39;
        scratch.headWorld
          .copy(scratch.headOrigin)
          .addScaledVector(scratch.headUp, crownOffset);
        scratch.headWorld.y += 0.03;

        scratch.mouthWorld
          .copy(scratch.headOrigin)
          .addScaledVector(scratch.headUp, vrmBinding ? 0.068 : 0.11)
          .addScaledVector(scratch.forwardWorld, vrmBinding ? 0.105 : 0.14);
      } else {
        const headOffset =
          effectiveClip === 'Sleep_Bed'
            ? 0.42
            : effectiveClip === 'Sit_Write' ||
                effectiveClip === 'Sit_Cushion' ||
                effectiveClip === 'Sit_PC_Game'
              ? 1.02
              : MOCHI_3D_LOCOMOTION.standingHeight + 0.08;
        scratch.headWorld.set(loco.pos.x, loco.pos.y + headOffset, loco.pos.z);
        scratch.mouthWorld.copy(scratch.headWorld);
        scratch.mouthWorld.y -= 0.25;
      }

      scratch.ndc.copy(scratch.headWorld).project(camera);
      const inFront = scratch.ndc.z < 1.0;
      const headX = (scratch.ndc.x * 0.5 + 0.5) * size.width;
      const headY = (-scratch.ndc.y * 0.5 + 0.5) * size.height;

      scratch.ndc.copy(scratch.mouthWorld).project(camera);
      const mouthX = (scratch.ndc.x * 0.5 + 0.5) * size.width;
      const mouthY = (-scratch.ndc.y * 0.5 + 0.5) * size.height;

      const activeTargetGoal = loco.pendingGoal ?? loco.currentGoal;

      onScreenProjectionRef.current({
        headX,
        headY,
        mouthX,
        mouthY,
        inFrontOfCamera: inFront,
        isMoving: loco.phase !== 'at_dest',
        activeClip: effectiveClip,
        arrivedAnchorId: loco.arrivedAnchorId,
        targetAnchorId: activeTargetGoal.anchorId,
        isCustomFloor: activeTargetGoal.isCustomFloor,
        isInBed,
        isWearingHeadset: effectiveWearHeadset,
      });
    }
  });

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    pointerDownRef.current = { x: e.nativeEvent.clientX, y: e.nativeEvent.clientY };
  };

  const handlePokeClick = (e: ThreeEvent<MouseEvent>) => {
    const start = pointerDownRef.current;
    if (!start) return;
    if (Math.hypot(e.nativeEvent.clientX - start.x, e.nativeEvent.clientY - start.y) >= 8) {
      return;
    }
    e.stopPropagation();
    const resolved = resolveFaceExpression(
      mood,
      faceExpressionOverride,
      activeClipNameRef.current,
      performance.now() < happyMoodBurstUntilRef.current,
    );
    triggerPokeReaction(resolved === 'neutral' ? 'shy' : resolved);
    onPokeMochi?.(e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  return (
    <group name="MochiAvatar3DSystem">
      {/* World-space 3D gaze target node for `vrm.lookAt` */}
      <primitive object={lookAtTargetObj} />

      {/* Grounded Soft Dark-Warm Contact Shadow Disc */}
      <mesh
        ref={shadowMeshRef}
        position={[
          initialGoal.interactPos[0],
          initialGoal.interactPos[1] + 0.008,
          initialGoal.interactPos[2],
        ]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={3}
      >
        <planeGeometry args={[0.64, 0.64]} />
        <meshBasicMaterial
          ref={shadowMatRef}
          map={shadowTex}
          transparent
          opacity={0.78}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Character Root Group (`loco.yaw` applied ONLY here; `vrm.scene.rotation.y` inside `bodyBounceRef` is untouched!) */}
      <group
        ref={rootGroupRef}
        position={initialGoal.interactPos}
        rotation={[0, initialGoal.interactYaw, 0]}
      >
        <group ref={bodyBounceRef}>
          {vrmBinding ? (
            <primitive object={vrmBinding.vrm.scene} />
          ) : fallbackGlbBinding ? (
            <primitive object={fallbackGlbBinding.scene} />
          ) : (
            <ProceduralMochiStandIn outfit={outfit} activeClipRef={activeClipNameRef} />
          )}
        </group>

        {/* Ergonomic 1.22m 3D Tap Collider for Direct Character Poke (SpringBone Jiggle + Reaction Gesture + Hearts) */}
        <mesh
          position={[0, 0.62, 0]}
          onPointerDown={handlePointerDown}
          onClick={handlePokeClick}
        >
          <cylinderGeometry args={[0.28, 0.28, 1.26, 12]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>
    </group>
  );
};
