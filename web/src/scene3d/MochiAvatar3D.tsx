import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { HeadwearId, OutfitId, PropAccessoryId } from '../types';
import { useHotGLTF } from './gltfHotLoader';
import { findSmoothFloorPath } from './navPathfinder';
import {
  MOCHI_3D_LOCOMOTION,
  ROOM_ANCHORS,
  ROOM_BOUNDS,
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
}

export interface MochiAvatar3DProps {
  outfit: OutfitId;
  targetAnchorId: RoomAnchorId;
  customFloorTarget: [number, number, number] | null;
  chatOpen: boolean;
  isSpeaking?: boolean;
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

  if (desired !== 'Idle') {
    return (
      clips.find((c) => c.name === 'Idle' || c.name.toLowerCase().includes('idle')) ?? clips[0]
    );
  }
  return clips[0];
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
    const isSit = activeClip === 'Sit_Write' || activeClip === 'Sit_Cushion';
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
      } else if (activeClip === 'Sit_Write') {
        rightArmRef.current.rotation.x = -0.85;
        rightArmRef.current.rotation.z = -0.2 + Math.sin(t * 6) * 0.08;
        leftArmRef.current.rotation.x = -0.75;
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
        <meshStandardMaterial color="#FFE9D8" roughness={0.75} />
      </mesh>
      <mesh ref={rightLegRef} position={[0.08, 0.14, 0]} castShadow>
        <capsuleGeometry args={[0.048, 0.14, 8, 12]} />
        <meshStandardMaterial color="#FFE9D8" roughness={0.75} />
      </mesh>

      <mesh position={[0, 0.38, 0]} castShadow receiveShadow>
        <coneGeometry args={[0.22, 0.38, 22]} />
        <meshStandardMaterial color={dressColor} roughness={0.82} />
      </mesh>

      <mesh ref={leftArmRef} position={[-0.19, 0.42, 0]} rotation={[0, 0, 0.28]} castShadow>
        <capsuleGeometry args={[0.04, 0.14, 8, 10]} />
        <meshStandardMaterial color={dressColor} roughness={0.82} />
      </mesh>
      <mesh ref={rightArmRef} position={[0.19, 0.42, 0]} rotation={[0, 0, -0.28]} castShadow>
        <capsuleGeometry args={[0.04, 0.14, 8, 10]} />
        <meshStandardMaterial color={dressColor} roughness={0.82} />
      </mesh>

      <group position={[0, 0.71, 0]}>
        <mesh castShadow receiveShadow>
          <sphereGeometry args={[0.21, 24, 22]} />
          <meshStandardMaterial color="#FFF0E3" roughness={0.72} />
        </mesh>
        <mesh position={[0, 0.03, -0.02]} scale={[1.04, 1.02, 1.05]} castShadow>
          <sphereGeometry args={[0.21, 24, 20, 0, Math.PI * 2, 0, Math.PI * 0.62]} />
          <meshStandardMaterial color="#7C523E" roughness={0.8} />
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
              <meshStandardMaterial color="#FAD0DC" roughness={0.8} />
            </mesh>
            <mesh position={[0.18, 0.05, 0]} rotation={[0, 0, -0.35]} scale={[0.36, 1.1, 0.45]} castShadow>
              <sphereGeometry args={[0.16, 14, 12]} />
              <meshStandardMaterial color="#FAD0DC" roughness={0.8} />
            </mesh>
          </>
        ) : (
          <>
            <mesh position={[-0.15, 0.19, 0]} castShadow>
              <sphereGeometry args={[0.068, 14, 14]} />
              <meshStandardMaterial color={accentColor} roughness={0.8} />
            </mesh>
            <mesh position={[0.15, 0.19, 0]} castShadow>
              <sphereGeometry args={[0.068, 14, 14]} />
              <meshStandardMaterial color={accentColor} roughness={0.8} />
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

  const onScreenProjectionRef = useRef(onScreenProjection);
  onScreenProjectionRef.current = onScreenProjection;

  const shadowTex = useMemo(() => createSoftShadowTexture(), []);

  // Clone SkinnedMesh hierarchy safely via SkeletonUtils.clone and locate Head bone
  const { avatarScene, headBone, animations } = useMemo(() => {
    if (!gltf) {
      return {
        avatarScene: null,
        headBone: null as THREE.Object3D | null,
        animations: [] as THREE.AnimationClip[],
      };
    }

    const cloned = cloneSkeleton(gltf.scene);
    let foundHead: THREE.Object3D | null = null;

    cloned.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const m = obj as THREE.Mesh;
        m.castShadow = true;
        m.receiveShadow = true;
        if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
          m.frustumCulled = false;
        }
      }
      if (!foundHead && /^head$/i.test(obj.name)) {
        foundHead = obj;
      }
    });

    if (!foundHead) {
      cloned.traverse((obj) => {
        if (!foundHead && /head/i.test(obj.name)) {
          foundHead = obj;
        }
      });
    }

    return {
      avatarScene: cloned,
      headBone: foundHead,
      animations: gltf.animations ?? [],
    };
  }, [gltf]);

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

  // Update destination whenever DailyRoutineBrain or user tap commands a new anchor / floor spot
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

    // Currently `at_dest`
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

  // Trigger transient Wave_Happy reaction on poke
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

  // Trigger transient Eat_Snack reaction on snack chomp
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

  const projScratch = useMemo(
    () => ({
      headWorld: new THREE.Vector3(),
      mouthWorld: new THREE.Vector3(),
      ndc: new THREE.Vector3(),
    }),
    [],
  );

  useFrame((state, rawDelta) => {
    // Allow up to 0.22s locoDelta so software-rendered low-FPS headless browsers walk at true 1.38 m/s wall-clock speed
    const locoDt = Math.min(rawDelta, 0.22);
    const animDt = Math.min(rawDelta, 0.08);
    const elapsed = state.clock.elapsedTime;
    const nowPerf = performance.now();
    const loco = locoRef.current;

    let baseClip: MochiClipName = loco.currentGoal.animation;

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

      // Anti-stall watchdog: if walking > 3.2s total OR < 0.02m progress over 0.45s, advance cleanly to approachPos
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
      // `at_dest`
      loco.pos.set(...loco.currentGoal.interactPos);
      loco.arrivedAnchorId = loco.currentGoal.anchorId;

      const shouldFaceCamera =
        loco.currentGoal.isCustomFloor ||
        loco.currentGoal.anchorId === 'center' ||
        (chatOpen && loco.currentGoal.anchorId !== 'bed') ||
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

    // 4. Apply root transform + subtle breathing & poke squash-and-stretch
    if (rootGroupRef.current) {
      rootGroupRef.current.position.copy(loco.pos);
      rootGroupRef.current.rotation.set(0, loco.yaw, 0);
    }

    if (loco.bounceImpulse > 0.001) {
      loco.bounceImpulse = Math.max(0, loco.bounceImpulse - animDt * 2.4);
    }

    if (bodyBounceRef.current) {
      const breathe = Math.sin(elapsed * 2.3) * 0.007;
      const talkPulse = isSpeaking ? Math.sin(elapsed * 13.5) * 0.012 : 0;
      const b = loco.bounceImpulse;
      const bounceSquash = b > 0 ? Math.sin(b * Math.PI * 2.5) * b * 0.075 : 0;
      bodyBounceRef.current.scale.set(
        1 - bounceSquash * 0.45,
        1 + breathe + talkPulse + bounceSquash,
        1 - bounceSquash * 0.45,
      );
    }

    // 5. Update grounded contact shadow disc right on supporting surface under Mochi
    if (shadowMeshRef.current && shadowMatRef.current) {
      const surfaceY =
        loco.phase === 'walking'
          ? 0.008
          : Math.max(0.008, Math.min(loco.pos.y + 0.006, loco.stepTo.y + 0.006));
      const isSleeping = effectiveClip === 'Sleep_Bed';
      const shadowZ = isSleeping ? loco.pos.z - 0.08 : loco.pos.z;
      shadowMeshRef.current.position.set(loco.pos.x, surfaceY, shadowZ);

      const baseScale = isSleeping ? 1.15 : 1.0;
      const pulse = 1 - Math.sin(elapsed * 2.3) * 0.025;
      shadowMeshRef.current.scale.set(baseScale * pulse, isSleeping ? 1.45 : baseScale * pulse, 1);
      shadowMatRef.current.opacity = isSleeping ? 0.24 : 0.85;
    }

    // 6. Project Mochi's 3D head & mouth world positions + live locomotion state
    if (onScreenProjectionRef.current && size.width > 0 && size.height > 0) {
      if (headBone) {
        headBone.updateWorldMatrix(true, false);
        projScratch.headWorld.set(0, 0.37, 0);
        headBone.localToWorld(projScratch.headWorld);
        projScratch.headWorld.y += 0.05;

        projScratch.mouthWorld.set(0, 0.11, 0);
        headBone.localToWorld(projScratch.mouthWorld);
      } else {
        const headOffset =
          effectiveClip === 'Sleep_Bed'
            ? 0.36
            : effectiveClip === 'Sit_Write' || effectiveClip === 'Sit_Cushion'
              ? 0.86
              : MOCHI_3D_LOCOMOTION.standingHeight + 0.08;
        projScratch.headWorld.set(loco.pos.x, loco.pos.y + headOffset, loco.pos.z);
        projScratch.mouthWorld.copy(projScratch.headWorld);
        projScratch.mouthWorld.y -= 0.24;
      }

      projScratch.ndc.copy(projScratch.headWorld).project(camera);
      const inFront = projScratch.ndc.z < 1.0;
      const headX = (projScratch.ndc.x * 0.5 + 0.5) * size.width;
      const headY = (-projScratch.ndc.y * 0.5 + 0.5) * size.height;

      projScratch.ndc.copy(projScratch.mouthWorld).project(camera);
      const mouthX = (projScratch.ndc.x * 0.5 + 0.5) * size.width;
      const mouthY = (-projScratch.ndc.y * 0.5 + 0.5) * size.height;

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
        position={[initialGoal.interactPos[0], initialGoal.interactPos[1] + 0.008, initialGoal.interactPos[2]]}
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
