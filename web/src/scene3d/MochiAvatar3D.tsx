import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HeadwearId, OutfitId, PropAccessoryId } from '../types';
import { useHotGLTF } from './gltfHotLoader';
import { alignFaceTextureOrientation, MochiFaceController } from './MochiFaceCanvas';
import {
  attachAnimeOutlineMeshes,
  createMochiCelToonMaterial,
  createMochiFaceMaterial,
  updateMochiFaceSceneTint,
} from './MochiToonMaterial';
import { findSmoothFloorPath } from './navPathfinder';
import {
  MOCHI_3D_LOCOMOTION,
  ROOM_ANCHORS,
  ROOM_BOUNDS,
  type Mochi3DFaceExpression,
  type MochiClipName,
  type RoomAnchorId,
} from './roomContract';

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

const OUTFIT_MODEL_FILES: Record<OutfitId, string> = {
  classic_cream: 'mochi_classic.glb',
  berry_pink: 'mochi_berry.glb',
  lavender_night: 'mochi_lavender.glb',
};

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
): Mochi3DFaceExpression {
  if (override) return override;
  if (effectiveClip === 'Sleep_Bed') return 'sleepy';
  if (effectiveClip === 'Wave_Happy' || effectiveClip === 'Eat_Snack') return 'happy';

  switch (mood) {
    case 'happy':
      // Keep big sparkling Paimon jewel eyes open during resting happy mood; closed `^ ^` crescent laugh plays on Wave_Happy / Eat_Snack / pat bursts!
      return 'neutral';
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
    g.addColorStop(0, 'rgba(34, 17, 8, 0.46)');
    g.addColorStop(0.5, 'rgba(38, 19, 9, 0.24)');
    g.addColorStop(0.82, 'rgba(42, 22, 10, 0.06)');
    g.addColorStop(1, 'rgba(42, 22, 10, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function findMatchingClip(
  clips: THREE.AnimationClip[],
  desired: MochiClipName,
): THREE.AnimationClip | null {
  if (clips.length === 0) return null;
  const exact = clips.find((c) => c.name === desired);
  if (exact) return exact;

  const lower = desired.toLowerCase();
  const fuzzy =
    clips.find((c) => c.name.toLowerCase() === lower) ??
    clips.find((c) => c.name.toLowerCase().endsWith(lower)) ??
    clips.find((c) => c.name.toLowerCase().includes(lower));
  if (fuzzy) return fuzzy;

  if (desired === 'Sit_PC_Game') {
    const sitFallback = clips.find(
      (c) => c.name === 'Sit_Write' || c.name.toLowerCase().includes('sit_write'),
    );
    if (sitFallback) return sitFallback;
  }

  if (desired !== 'Idle') {
    return (
      clips.find((c) => c.name === 'Idle' || c.name.toLowerCase().includes('idle')) ?? clips[0]
    );
  }
  return clips[0];
}

function isCanonicalDirectFaceMesh(mesh: THREE.Mesh): boolean {
  if (/FaceOverlay/i.test(mesh.name)) return false;
  if (/^Mochi_Face($|_|\.)/i.test(mesh.name)) return true;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((mat) => Boolean(mat && /Mat_MochiFace/i.test(mat.name)));
}

function isLegacyFaceOverlayMesh(mesh: THREE.Mesh): boolean {
  if (/FaceOverlay/i.test(mesh.name)) return true;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return mats.some((mat) => Boolean(mat && /Mat_FaceOverlay/i.test(mat.name)));
}

/**
 * Cute procedural 3D Chibi Mochi stand-in (~0.96m tall) rendered ONLY if the outfit `.glb`
 * has not landed on disk yet. Automatically replaced once `/models/mochi_*.glb` loads.
 */
const ProceduralMochiStandIn: React.FC<{
  outfit: OutfitId;
  activeClipRef: React.MutableRefObject<MochiClipName>;
}> = ({ outfit, activeClipRef }) => {
  const leftLegRef = useRef<THREE.Mesh | null>(null);
  const rightLegRef = useRef<THREE.Mesh | null>(null);
  const leftArmRef = useRef<THREE.Mesh | null>(null);
  const rightArmRef = useRef<THREE.Mesh | null>(null);
  const poseGroupRef = useRef<THREE.Group | null>(null);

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
        poseGroupRef.current.position.set(0, 0.14, 0.25);
      } else if (isSit) {
        poseGroupRef.current.rotation.set(0, 0, 0);
        poseGroupRef.current.position.set(0, -0.1, 0);
      } else if (isLean) {
        poseGroupRef.current.rotation.set(0.16, 0, 0);
        poseGroupRef.current.position.set(0, 0, 0);
      } else {
        poseGroupRef.current.rotation.set(0, 0, 0);
        poseGroupRef.current.position.set(0, isWalk ? Math.abs(Math.sin(t * 11)) * 0.025 : 0, 0);
      }
    }

    if (leftLegRef.current && rightLegRef.current) {
      if (isSit) {
        leftLegRef.current.rotation.x = -Math.PI / 2.3;
        rightLegRef.current.rotation.x = -Math.PI / 2.3;
      } else if (isWalk) {
        leftLegRef.current.rotation.x = Math.sin(t * 11) * 0.48;
        rightLegRef.current.rotation.x = -Math.sin(t * 11) * 0.48;
      } else {
        leftLegRef.current.rotation.x = 0;
        rightLegRef.current.rotation.x = 0;
      }
    }

    if (leftArmRef.current && rightArmRef.current) {
      if (isWave) {
        rightArmRef.current.rotation.z = -2.35 + Math.sin(t * 12) * 0.35;
        leftArmRef.current.rotation.z = 0.32;
      } else if (isEat) {
        rightArmRef.current.rotation.x = -1.15 + Math.sin(t * 10) * 0.14;
        rightArmRef.current.rotation.z = -0.25;
        leftArmRef.current.rotation.x = -0.9;
      } else if (activeClip === 'Sit_Write' || activeClip === 'Sit_PC_Game') {
        rightArmRef.current.rotation.x = -0.85;
        rightArmRef.current.rotation.z = -0.2 + Math.sin(t * 6) * 0.08;
        leftArmRef.current.rotation.x = -0.82;
      } else if (isWalk) {
        leftArmRef.current.rotation.x = -Math.sin(t * 11) * 0.35;
        rightArmRef.current.rotation.x = Math.sin(t * 11) * 0.35;
        leftArmRef.current.rotation.z = 0.28;
        rightArmRef.current.rotation.z = -0.28;
      } else {
        leftArmRef.current.rotation.set(0, 0, 0.28);
        rightArmRef.current.rotation.set(0, 0, -0.28);
      }
    }
  });

  return (
    <group ref={poseGroupRef}>
      <mesh ref={leftLegRef} position={[-0.08, 0.14, 0]} castShadow>
        <capsuleGeometry args={[0.048, 0.14, 8, 12]} />
        <meshToonMaterial color="#FFE9D8" />
      </mesh>
      <mesh ref={rightLegRef} position={[0.08, 0.14, 0]} castShadow>
        <capsuleGeometry args={[0.048, 0.14, 8, 12]} />
        <meshToonMaterial color="#FFE9D8" />
      </mesh>

      <mesh position={[0, 0.38, 0]} castShadow>
        <coneGeometry args={[0.22, 0.38, 22]} />
        <meshToonMaterial color={dressColor} />
      </mesh>

      <mesh ref={leftArmRef} position={[-0.19, 0.42, 0]} rotation={[0, 0, 0.28]} castShadow>
        <capsuleGeometry args={[0.04, 0.14, 8, 10]} />
        <meshToonMaterial color={dressColor} />
      </mesh>
      <mesh ref={rightArmRef} position={[0.19, 0.42, 0]} rotation={[0, 0, -0.28]} castShadow>
        <capsuleGeometry args={[0.04, 0.14, 8, 10]} />
        <meshToonMaterial color={dressColor} />
      </mesh>

      <group position={[0, 0.71, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.21, 24, 22]} />
          <meshBasicMaterial color="#FFF0E2" />
        </mesh>
        <mesh position={[0, 0.03, -0.02]} scale={[1.04, 1.02, 1.05]} castShadow>
          <sphereGeometry args={[0.21, 24, 20, 0, Math.PI * 2, 0, Math.PI * 0.62]} />
          <meshToonMaterial color="#7C523E" />
        </mesh>
        <mesh position={[-0.075, -0.01, 0.19]}>
          <sphereGeometry args={[0.024, 12, 12]} />
          <meshBasicMaterial color="#3B2318" />
        </mesh>
        <mesh position={[0.075, -0.01, 0.19]}>
          <sphereGeometry args={[0.024, 12, 12]} />
          <meshBasicMaterial color="#3B2318" />
        </mesh>
        <mesh position={[-0.115, -0.045, 0.175]} scale={[1.2, 0.7, 0.5]}>
          <sphereGeometry args={[0.025, 10, 10]} />
          <meshBasicMaterial color="#FCA5A5" transparent opacity={0.75} />
        </mesh>
        <mesh position={[0.115, -0.045, 0.175]} scale={[1.2, 0.7, 0.5]}>
          <sphereGeometry args={[0.025, 10, 10]} />
          <meshBasicMaterial color="#FCA5A5" transparent opacity={0.75} />
        </mesh>

        {outfit === 'berry_pink' ? (
          <>
            <mesh position={[-0.18, 0.05, 0]} rotation={[0, 0, 0.35]} scale={[0.36, 1.1, 0.45]} castShadow>
              <sphereGeometry args={[0.16, 14, 12]} />
              <meshToonMaterial color="#FAD0DC" />
            </mesh>
            <mesh position={[0.18, 0.05, 0]} rotation={[0, 0, -0.35]} scale={[0.36, 1.1, 0.45]} castShadow>
              <sphereGeometry args={[0.16, 14, 12]} />
              <meshToonMaterial color="#FAD0DC" />
            </mesh>
          </>
        ) : (
          <>
            <mesh position={[-0.15, 0.19, 0]} castShadow>
              <sphereGeometry args={[0.068, 14, 14]} />
              <meshToonMaterial color={accentColor} />
            </mesh>
            <mesh position={[0.15, 0.19, 0]} castShadow>
              <sphereGeometry args={[0.068, 14, 14]} />
              <meshToonMaterial color={accentColor} />
            </mesh>
          </>
        )}
      </group>
    </group>
  );
};

export const MochiAvatar3D: React.FC<MochiAvatar3DProps> = ({
  outfit,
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
  const modelFile = OUTFIT_MODEL_FILES[outfit] ?? OUTFIT_MODEL_FILES.classic_cream;
  const { gltf } = useHotGLTF(modelFile);
  const { camera, size } = useThree();

  const rootGroupRef = useRef<THREE.Group | null>(null);
  const bodyBounceRef = useRef<THREE.Group | null>(null);
  const shadowMeshRef = useRef<THREE.Mesh | null>(null);
  const shadowMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const faceMatRef = useRef<THREE.MeshBasicMaterial | null>(null);

  const onScreenProjectionRef = useRef(onScreenProjection);
  onScreenProjectionRef.current = onScreenProjection;

  const shadowTex = useMemo(() => createSoftShadowTexture(), []);

  // 1024x1024 Paimon-Style Jewel-Eye & Multi-Expression Face Canvas Controller
  const faceController = useMemo(() => new MochiFaceController(), []);
  useEffect(() => {
    return () => {
      faceController.dispose();
    };
  }, [faceController]);

  // Clone SkinnedMesh hierarchy, upgrade materials to Genshin/Paimon Cel-Toon + Direct Face + Cocoa Outlines
  const {
    avatarScene,
    headBone,
    earLBone,
    earRBone,
    morphMeshes,
    hasEarDroopMorph,
    headsetNodes,
    tearDropL,
    tearDropR,
    animations,
  } = useMemo(() => {
    faceMatRef.current = null;

    if (!gltf) {
      return {
        avatarScene: null,
        headBone: null as THREE.Object3D | null,
        earLBone: null as THREE.Object3D | null,
        earRBone: null as THREE.Object3D | null,
        morphMeshes: [] as THREE.Mesh[],
        hasEarDroopMorph: false,
        headsetNodes: [] as THREE.Object3D[],
        tearDropL: null as THREE.Mesh | null,
        tearDropR: null as THREE.Mesh | null,
        animations: [] as THREE.AnimationClip[],
      };
    }

    const cloned = cloneSkeleton(gltf.scene);
    let foundHead: THREE.Object3D | null = null;
    let foundEarL: THREE.Object3D | null = null;
    let foundEarR: THREE.Object3D | null = null;
    const foundMorphMeshes: THREE.Mesh[] = [];
    let foundEarDroopShapeKey = false;
    const foundHeadsets: THREE.Object3D[] = [];

    // Pre-pass: check whether canonical opaque `Mochi_Face` / `Mat_MochiFace` exists on this GLB
    let hasDirectFace = false;
    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh && isCanonicalDirectFaceMesh(obj as THREE.Mesh)) {
        hasDirectFace = true;
      }
    });

    faceController.setLegacyOverlayFeather(!hasDirectFace);
    const directOrOverlayFaceMat = createMochiFaceMaterial(
      faceController.texture,
      !hasDirectFace,
    );
    faceMatRef.current = directOrOverlayFaceMat;

    const convertedToonCache = new Map<THREE.Material, THREE.Material>();
    const convertToToonCached = (srcMat: THREE.Material): THREE.Material => {
      if (/Mat_MochiFace/i.test(srcMat.name)) {
        return directOrOverlayFaceMat;
      }
      const existing = convertedToonCache.get(srcMat);
      if (existing) return existing;
      const toon = createMochiCelToonMaterial(srcMat);
      convertedToonCache.set(srcMat, toon);
      return toon;
    };

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        const isDirectFace = isCanonicalDirectFaceMesh(m);
        const isLegacyOverlay = isLegacyFaceOverlayMesh(m);

        if (isDirectFace) {
          alignFaceTextureOrientation(m, faceController.texture);
          m.castShadow = false;
          m.receiveShadow = false;
          if (Array.isArray(m.material)) {
            m.material = m.material.map((subMat) =>
              /Mat_MochiFace/i.test(subMat.name)
                ? directOrOverlayFaceMat
                : convertToToonCached(subMat),
            );
          } else {
            m.material = directOrOverlayFaceMat;
          }
        } else if (isLegacyOverlay) {
          if (hasDirectFace) {
            // Canonical direct face mesh is present; hide any legacy overlay mesh
            m.visible = false;
          } else {
            alignFaceTextureOrientation(m, faceController.texture);
            m.castShadow = false;
            m.receiveShadow = false;
            m.renderOrder = 4;
            m.material = directOrOverlayFaceMat;
          }
        } else {
          // Genshin / Paimon character shadow rule: cast shadows onto room, zero shadow-map acne on character!
          m.castShadow = true;
          m.receiveShadow = false;
          if (Array.isArray(m.material)) {
            m.material = m.material.map((subMat) => convertToToonCached(subMat));
          } else if (m.material) {
            m.material = convertToToonCached(m.material);
          }
        }

        if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
          m.frustumCulled = false;
        }

        if (m.morphTargetDictionary && m.morphTargetInfluences) {
          foundMorphMeshes.push(m);
          if ('ear_droop' in m.morphTargetDictionary) {
            foundEarDroopShapeKey = true;
          }
        }
      }

      if (obj.name === 'Headset_Prop' || /Headset_Prop/i.test(obj.name)) {
        foundHeadsets.push(obj);
      }

      if (!foundHead && /^head$/i.test(obj.name)) {
        foundHead = obj;
      }
      if (!foundEarL && /^ear_l$/i.test(obj.name)) {
        foundEarL = obj;
      }
      if (!foundEarR && /^ear_r$/i.test(obj.name)) {
        foundEarR = obj;
      }
    });

    if (!foundHead) {
      cloned.traverse((obj) => {
        if (!foundHead && /head/i.test(obj.name) && !/headset/i.test(obj.name)) {
          foundHead = obj;
        }
      });
    }

    // Attach delicate BackSide warm-cocoa (#6B4232) anime ink outlines to body & hair
    attachAnimeOutlineMeshes(cloned);

    // Attach 2 glistening 3D teardrop spheres + fallback 3D pastel headset to Head bone
    let tdL: THREE.Mesh | null = null;
    let tdR: THREE.Mesh | null = null;

    if (foundHead) {
      const headObj = foundHead as THREE.Object3D;
      headObj.updateWorldMatrix(true, false);

      const probeFront = new THREE.Vector3(0, 0.7, 0.25);
      cloned.localToWorld(probeFront);
      headObj.worldToLocal(probeFront);
      const frontZSign = probeFront.z >= 0 ? 1 : -1;

      const tearGeo = new THREE.SphereGeometry(0.011, 10, 10);
      tearGeo.scale(0.82, 1.35, 0.75);
      const tearMat = new THREE.MeshBasicMaterial({
        color: '#B8ECFF',
        transparent: true,
        opacity: 0.86,
      });

      tdL = new THREE.Mesh(tearGeo, tearMat);
      tdL.name = 'Mochi_TearDrop_L';
      tdL.visible = false;
      tdL.userData.frontZSign = frontZSign;
      headObj.add(tdL);

      tdR = new THREE.Mesh(tearGeo, tearMat);
      tdR.name = 'Mochi_TearDrop_R';
      tdR.visible = false;
      tdR.userData.frontZSign = frontZSign;
      headObj.add(tdR);

      if (foundHeadsets.length === 0) {
        const hsGroup = new THREE.Group();
        hsGroup.name = 'Headset_Prop_Runtime';
        hsGroup.visible = false;

        const bandMat = createMochiCelToonMaterial(
          new THREE.MeshStandardMaterial({ color: '#FFF4F7' }),
        );
        const pinkMat = createMochiCelToonMaterial(
          new THREE.MeshStandardMaterial({
            color: '#F79BB6',
            emissive: new THREE.Color('#F48FB1'),
            emissiveIntensity: 0.16,
          }),
        );

        const band = new THREE.Mesh(
          new THREE.TorusGeometry(0.182, 0.016, 12, 28, Math.PI * 0.92),
          bandMat,
        );
        band.position.set(0, 0.17, 0);
        band.rotation.set(0, 0, Math.PI * 0.04);
        hsGroup.add(band);

        const cupGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.036, 18);
        cupGeo.rotateZ(Math.PI / 2);
        const cupL = new THREE.Mesh(cupGeo, pinkMat);
        cupL.position.set(-0.182, 0.15, 0);
        const cupR = new THREE.Mesh(cupGeo, pinkMat);
        cupR.position.set(0.182, 0.15, 0);
        hsGroup.add(cupL, cupR);

        headObj.add(hsGroup);
        foundHeadsets.push(hsGroup);
      }
    }

    return {
      avatarScene: cloned,
      headBone: foundHead,
      earLBone: foundEarL,
      earRBone: foundEarR,
      morphMeshes: foundMorphMeshes,
      hasEarDroopMorph: foundEarDroopShapeKey,
      headsetNodes: foundHeadsets,
      tearDropL: tdL,
      tearDropR: tdR,
      animations: gltf.animations ?? [],
    };
  }, [gltf, faceController]);

  // AnimationMixer + 0.28s cross-fade controller
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const activeClipNameRef = useRef<MochiClipName>('Idle');

  useEffect(() => {
    if (!avatarScene || animations.length === 0) {
      mixerRef.current = null;
      activeActionRef.current = null;
      return;
    }

    const mixer = new THREE.AnimationMixer(avatarScene);
    mixerRef.current = mixer;
    activeActionRef.current = null;

    const initClip = findMatchingClip(animations, activeClipNameRef.current);
    if (initClip) {
      const action = mixer.clipAction(initClip);
      action.reset().setEffectiveWeight(1).play();
      activeActionRef.current = action;
    }

    return () => {
      mixer.stopAllAction();
      mixerRef.current = null;
      activeActionRef.current = null;
    };
  }, [avatarScene, animations]);

  const crossFadeToClip = (nextClipName: MochiClipName) => {
    if (activeClipNameRef.current === nextClipName && activeActionRef.current) return;
    activeClipNameRef.current = nextClipName;

    const mixer = mixerRef.current;
    if (!mixer || animations.length === 0) return;

    const clip = findMatchingClip(animations, nextClipName);
    if (!clip) return;

    const nextAction = mixer.clipAction(clip);
    const prevAction = activeActionRef.current;
    if (prevAction === nextAction) return;

    if (prevAction) {
      prevAction.fadeOut(0.28);
    }
    nextAction.reset();
    nextAction.setEffectiveTimeScale(1);
    nextAction.setEffectiveWeight(1);
    nextAction.fadeIn(prevAction ? 0.28 : 0.06);
    nextAction.play();
    activeActionRef.current = nextAction;
  };

  // Locomotion State Machine Ref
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
    walkStartPerf: number;
    progressCheckPerf: number;
    progressCheckX: number;
    progressCheckZ: number;
    reactionClip: MochiClipName | null;
    reactionUntil: number;
    bounceImpulse: number;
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
    walkStartPerf: 0,
    progressCheckPerf: 0,
    progressCheckX: initialGoal.interactPos[0],
    progressCheckZ: initialGoal.interactPos[2],
    reactionClip: null,
    reactionUntil: 0,
    bounceImpulse: 0,
    gazeYaw: 0,
    gazePitch: 0,
  });

  const startWalkingToGoal = (nextGoal: DestinationGoal) => {
    const loco = locoRef.current;
    const nowPerf = performance.now();
    loco.currentGoal = nextGoal;
    loco.pendingGoal = null;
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
      loco.phase = 'stepping_down';
    } else {
      startWalkingToGoal(nextGoal);
    }
  }, [targetAnchorId, customFloorTarget]);

  const prevPokeRef = useRef(pokeSeq);
  useEffect(() => {
    if (pokeSeq !== prevPokeRef.current) {
      prevPokeRef.current = pokeSeq;
      const loco = locoRef.current;
      loco.reactionClip = 'Wave_Happy';
      loco.reactionUntil = performance.now() + 1850;
      loco.bounceImpulse = 1.0;
    }
  }, [pokeSeq]);

  const prevEatRef = useRef(eatSeq);
  useEffect(() => {
    if (eatSeq !== prevEatRef.current) {
      prevEatRef.current = eatSeq;
      const loco = locoRef.current;
      loco.reactionClip = 'Eat_Snack';
      loco.reactionUntil = performance.now() + 1850;
      loco.bounceImpulse = 0.75;
    }
  }, [eatSeq]);

  const scratch = useMemo(
    () => ({
      headWorld: new THREE.Vector3(),
      mouthWorld: new THREE.Vector3(),
      ndc: new THREE.Vector3(),
      camLocal: new THREE.Vector3(),
      gazeEuler: new THREE.Euler(0, 0, 0, 'YXZ'),
      gazeQuatRoot: new THREE.Quaternion(),
      parentWorldQuat: new THREE.Quaternion(),
      rootWorldQuat: new THREE.Quaternion(),
      parentRelQuat: new THREE.Quaternion(),
      parentRelInv: new THREE.Quaternion(),
    }),
    [],
  );

  useFrame((state, rawDelta) => {
    const locoDt = Math.min(rawDelta, 0.22);
    const animDt = Math.min(rawDelta, 0.08);
    const elapsed = state.clock.elapsedTime;
    const nowPerf = performance.now();
    const loco = locoRef.current;

    let baseClip: MochiClipName = loco.currentGoal.animation;

    // 1. 4-Phase Grounded Locomotion
    if (loco.phase === 'stepping_down') {
      const dur = 0.28;
      loco.stepElapsed += locoDt;
      const t = Math.min(1, loco.stepElapsed / dur);
      const smooth = t * t * (3 - 2 * t);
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
      baseClip = t > 0.45 ? 'Walk' : 'Idle';

      if (t >= 1) {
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
      let stalled = nowPerf - loco.walkStartPerf > 3200;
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

    // 2. Resolve active animation clip
    if (loco.reactionClip && nowPerf >= loco.reactionUntil) {
      loco.reactionClip = null;
    }
    const effectiveClip: MochiClipName =
      loco.phase === 'at_dest' && loco.reactionClip && baseClip !== 'Sleep_Bed'
        ? loco.reactionClip
        : baseClip;

    crossFadeToClip(effectiveClip);

    // 3. Step THREE.AnimationMixer
    if (mixerRef.current) {
      mixerRef.current.update(animDt);
    }

    // 4. Apply root transform
    if (rootGroupRef.current) {
      rootGroupRef.current.position.copy(loco.pos);
      rootGroupRef.current.rotation.set(0, loco.yaw, 0);
    }

    // 5. Update 1024x1024 Paimon Jewel-Eye Face Canvas + Scene-Aware Luminous Tint + 3D Morphs
    const resolvedExpr = resolveFaceExpression(mood, faceExpressionOverride, effectiveClip);
    const morphs = faceController.update({
      dt: animDt,
      elapsed,
      expression: resolvedExpr,
      isSpeaking,
      speechAudioLevel,
    });
    updateMochiFaceSceneTint(faceMatRef.current, state.scene, animDt);

    for (let i = 0; i < morphMeshes.length; i++) {
      const m = morphMeshes[i];
      const dict = m.morphTargetDictionary;
      const infl = m.morphTargetInfluences;
      if (!dict || !infl) continue;

      if (dict.mouth_open !== undefined) infl[dict.mouth_open] = morphs.mouthOpen;
      if (dict.cheek_puff !== undefined) infl[dict.cheek_puff] = morphs.cheekPuff;
      if (dict.ear_droop !== undefined) infl[dict.ear_droop] = morphs.earDroop;
    }

    if (!hasEarDroopMorph && morphs.earDroop > 0.01) {
      if (earLBone) earLBone.rotation.z += morphs.earDroop * 0.28;
      if (earRBone) earRBone.rotation.z -= morphs.earDroop * 0.28;
    }

    // 6. Animate 3D Teardrop Spheres on `crying`
    const show3DTears = resolvedExpr === 'crying';
    if (tearDropL && tearDropR) {
      tearDropL.visible = show3DTears;
      tearDropR.visible = show3DTears;
      if (show3DTears) {
        const fz = (tearDropL.userData.frontZSign as number) || -1;
        const pL = ((elapsed * 0.85) % 1 + 1) % 1;
        const pR = ((elapsed * 0.85 + 0.45) % 1 + 1) % 1;
        tearDropL.position.set(-0.072, 0.155 - pL * 0.085, fz * 0.182);
        tearDropR.position.set(0.072, 0.155 - pR * 0.085, fz * 0.182);
        const sL = Math.sin(pL * Math.PI);
        const sR = Math.sin(pR * Math.PI);
        tearDropL.scale.setScalar(0.55 + sL * 0.65);
        tearDropR.scale.setScalar(0.55 + sR * 0.65);
      }
    }

    // 7. Toggle 3D Gaming Headset (`Headset_Prop`)
    const isAtPcDesk =
      loco.arrivedAnchorId === 'pc_desk' && loco.phase === 'at_dest';
    const effectiveWearHeadset = Boolean(wearHeadset || isAtPcDesk);
    for (let i = 0; i < headsetNodes.length; i++) {
      headsetNodes[i].visible = effectiveWearHeadset;
    }

    // 8. Eye-Contact Head Gaze Tracking Toward Camera During Voice Call / Co-Frame Chat
    let targetGazeYaw = 0;
    let targetGazePitch = 0;
    if (
      (voiceCallActive || chatOpen) &&
      effectiveClip !== 'Sleep_Bed' &&
      rootGroupRef.current
    ) {
      rootGroupRef.current.updateWorldMatrix(true, false);
      scratch.camLocal.copy(camera.position);
      rootGroupRef.current.worldToLocal(scratch.camLocal);

      const rawYaw = Math.atan2(scratch.camLocal.x, scratch.camLocal.z);
      const horizDist = Math.max(0.25, Math.hypot(scratch.camLocal.x, scratch.camLocal.z));
      const headElev = loco.pos.y > 0.1 ? 0.56 : 0.72;
      const rawPitch = -Math.atan2(scratch.camLocal.y - headElev, horizDist);

      if (Math.abs(rawYaw) < 1.35) {
        targetGazeYaw = THREE.MathUtils.clamp(rawYaw * 0.68, -0.32, 0.32);
        targetGazePitch = THREE.MathUtils.clamp(rawPitch * 0.55, -0.16, 0.16);
      }
    }

    const gazeAlpha = 1 - Math.exp(-animDt * 6.5);
    loco.gazeYaw = THREE.MathUtils.lerp(loco.gazeYaw, targetGazeYaw, gazeAlpha);
    loco.gazePitch = THREE.MathUtils.lerp(loco.gazePitch, targetGazePitch, gazeAlpha);

    if (
      headBone &&
      headBone.parent &&
      rootGroupRef.current &&
      (Math.abs(loco.gazeYaw) > 0.003 || Math.abs(loco.gazePitch) > 0.003)
    ) {
      scratch.gazeEuler.set(loco.gazePitch, loco.gazeYaw, 0, 'YXZ');
      scratch.gazeQuatRoot.setFromEuler(scratch.gazeEuler);

      rootGroupRef.current.getWorldQuaternion(scratch.rootWorldQuat);
      headBone.parent.getWorldQuaternion(scratch.parentWorldQuat);
      scratch.parentRelQuat
        .copy(scratch.rootWorldQuat)
        .invert()
        .multiply(scratch.parentWorldQuat);
      scratch.parentRelInv.copy(scratch.parentRelQuat).invert();

      scratch.parentRelInv
        .multiply(scratch.gazeQuatRoot)
        .multiply(scratch.parentRelQuat);
      headBone.quaternion.premultiply(scratch.parentRelInv);
    }

    // 9. Secondary body breathing & poke squash-and-stretch
    if (loco.bounceImpulse > 0.001) {
      loco.bounceImpulse = Math.max(0, loco.bounceImpulse - animDt * 2.4);
    }

    if (bodyBounceRef.current) {
      const breathe = Math.sin(elapsed * 2.3) * 0.007;
      const talkPulse = isSpeaking ? Math.sin(elapsed * 13.5) * 0.01 : 0;
      const b = loco.bounceImpulse;
      const bounceSquash = b > 0 ? Math.sin(b * Math.PI * 2.5) * b * 0.075 : 0;
      bodyBounceRef.current.scale.set(
        1 - bounceSquash * 0.45,
        1 + breathe + talkPulse + bounceSquash,
        1 - bounceSquash * 0.45,
      );
    }

    // 10. Grounded Contact Shadow Disc
    const isSleeping = effectiveClip === 'Sleep_Bed';
    const isInBed = loco.arrivedAnchorId === 'bed' && loco.phase === 'at_dest';

    if (shadowMeshRef.current && shadowMatRef.current) {
      const surfaceY =
        loco.phase === 'walking'
          ? 0.008
          : Math.max(0.008, Math.min(loco.pos.y + 0.006, loco.stepTo.y + 0.006));
      const shadowZ = isSleeping ? loco.pos.z - 0.08 : loco.pos.z;
      shadowMeshRef.current.position.set(loco.pos.x, surfaceY, shadowZ);

      const baseScale = isSleeping ? 1.15 : 1.0;
      const pulse = 1 - Math.sin(elapsed * 2.3) * 0.025;
      shadowMeshRef.current.scale.set(baseScale * pulse, isSleeping ? 1.45 : baseScale * pulse, 1);
      shadowMatRef.current.opacity = isSleeping ? 0.22 : 0.85;
    }

    // 11. Project Mochi's 3D Head & Mouth World Coordinates + Live Status
    if (onScreenProjectionRef.current && size.width > 0 && size.height > 0) {
      if (headBone) {
        headBone.updateWorldMatrix(true, false);
        scratch.headWorld.set(0, 0.37, 0);
        headBone.localToWorld(scratch.headWorld);
        scratch.headWorld.y += 0.05;

        scratch.mouthWorld.set(0, 0.11, 0);
        headBone.localToWorld(scratch.mouthWorld);
      } else {
        const headOffset =
          effectiveClip === 'Sleep_Bed'
            ? 0.36
            : effectiveClip === 'Sit_Write' ||
                effectiveClip === 'Sit_Cushion' ||
                effectiveClip === 'Sit_PC_Game'
              ? 0.86
              : MOCHI_3D_LOCOMOTION.standingHeight + 0.08;
        scratch.headWorld.set(loco.pos.x, loco.pos.y + headOffset, loco.pos.z);
        scratch.mouthWorld.copy(scratch.headWorld);
        scratch.mouthWorld.y -= 0.24;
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
    const loco = locoRef.current;
    loco.reactionClip = 'Wave_Happy';
    loco.reactionUntil = performance.now() + 1850;
    loco.bounceImpulse = 1.0;
    onPokeMochi?.(e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  return (
    <group name="MochiAvatar3DSystem">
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
        <planeGeometry args={[0.66, 0.66]} />
        <meshBasicMaterial
          ref={shadowMatRef}
          map={shadowTex}
          transparent
          opacity={0.85}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
        />
      </mesh>

      {/* Character Root Group */}
      <group
        ref={rootGroupRef}
        position={initialGoal.interactPos}
        rotation={[0, initialGoal.interactYaw, 0]}
      >
        <group ref={bodyBounceRef}>
          {avatarScene ? (
            <primitive object={avatarScene} />
          ) : (
            <ProceduralMochiStandIn outfit={outfit} activeClipRef={activeClipNameRef} />
          )}
        </group>

        {/* Friendly 3D Tap Collider for Direct Character Poke (`Wave_Happy` + Floating Hearts) */}
        <mesh
          position={[0, 0.5, 0]}
          onPointerDown={handlePointerDown}
          onClick={handlePokeClick}
        >
          <cylinderGeometry args={[0.27, 0.27, 1.02, 12]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
      </group>
    </group>
  );
};
