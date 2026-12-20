import React, { Component, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { RotateCcw } from 'lucide-react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { cozyAudio } from '../audio';
import { bridge } from '../bridge';
import type { HeadwearId, OutfitId, PropAccessoryId, RoomTheme } from '../types';
import { BedroomModel3D } from './BedroomModel3D';
import { registerLive3DCaptureHandler } from './captureBridge3D';
import { DayNightSky3D } from './DayNightSky3D';
import { MochiAvatar3D, type MochiScreenProjection } from './MochiAvatar3D';
import {
  ROOM_ANCHORS,
  type Mochi3DFaceExpression,
  type RoomAnchorId,
} from './roomContract';

// Immersive interior doorway camera threshold (100% enclosed by 4 walls, floor, & wood-beam ceiling)
const DEFAULT_CAM_POS: [number, number, number] = [0.28, 1.44, 2.92];
const DEFAULT_ORBIT_TARGET: [number, number, number] = [-0.04, 0.72, -0.35];
const FOCUS_PIVOT_BASE: [number, number, number] = [0.0, 0.7, -0.28];

// Co-frame chat camera framing: places Mochi's face & shoulders cleanly in the top ~39% window
const CHAT_CAM_POS: [number, number, number] = [0.46, 0.94, 1.72];
const CHAT_ORBIT_TARGET: [number, number, number] = [0.05, 0.22, 0.18];

function computeResponsiveFov(width: number, height: number): number {
  const aspect = width / Math.max(1, height);
  if (aspect < 0.55) return 62;
  if (aspect < 0.75) return 54;
  return 44;
}

function clampCameraInsideRoom(pos: THREE.Vector3): void {
  pos.x = THREE.MathUtils.clamp(pos.x, -1.68, 1.68);
  pos.y = THREE.MathUtils.clamp(pos.y, 0.48, 2.08);
  pos.z = THREE.MathUtils.clamp(pos.z, -0.85, 3.18);
}

class WebGLStageErrorBoundary extends Component<
  { children: React.ReactNode; fallback?: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; fallback?: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="flex h-full w-full items-center justify-center bg-[#F5E6D6] text-[13px] text-[#7B5443]">
            正在准备温暖小屋…
          </div>
        )
      );
    }
    return this.props.children;
  }
}

const StageCaptureBridge: React.FC = () => {
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    registerLive3DCaptureHandler(() => {
      try {
        gl.render(scene, camera);
        return gl.domElement.toDataURL('image/png');
      } catch {
        return null;
      }
    });
    return () => {
      registerLive3DCaptureHandler(null);
    };
  }, [gl, scene, camera]);

  return null;
};

interface CameraDirectorProps {
  activeAnchorId: RoomAnchorId;
  customFloorTarget: [number, number, number] | null;
  chatOpen: boolean;
  voiceCallActive: boolean;
  feedTrayOpen: boolean;
  resetSeq: number;
  onCameraMovedChange: (moved: boolean) => void;
}

const CameraDirector3D: React.FC<CameraDirectorProps> = ({
  activeAnchorId,
  customFloorTarget,
  chatOpen,
  voiceCallActive,
  feedTrayOpen,
  resetSeq,
  onCameraMovedChange,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera, size } = useThree();

  const isDraggingRef = useRef(false);
  const isResettingRef = useRef(false);
  const wasCloseModeRef = useRef(false);
  const voiceDollyActiveRef = useRef(false);
  const returningFromCloseRef = useRef(false);
  const savedRoomCamPosRef = useRef(new THREE.Vector3(...DEFAULT_CAM_POS));
  const lastMovedStateRef = useRef(false);

  const scratch = useMemo(
    () => ({
      defaultPos: new THREE.Vector3(...DEFAULT_CAM_POS),
      defaultTarget: new THREE.Vector3(...DEFAULT_ORBIT_TARGET),
      pivotBase: new THREE.Vector3(...FOCUS_PIVOT_BASE),
      anchorFocus: new THREE.Vector3(),
      desiredTarget: new THREE.Vector3(...DEFAULT_ORBIT_TARGET),
      chatPos: new THREE.Vector3(...CHAT_CAM_POS),
      chatTarget: new THREE.Vector3(...CHAT_ORBIT_TARGET),
      voiceGoalPos: new THREE.Vector3(),
      rayDir: new THREE.Vector3(),
    }),
    [],
  );

  // Responsive mobile portrait FOV (62 on tall mobile < 0.55, 54 on < 0.75, 44 on wide)
  useEffect(() => {
    const persp = camera as THREE.PerspectiveCamera;
    if (!persp.isPerspectiveCamera) return;
    const nextFov = computeResponsiveFov(size.width, size.height);
    if (Math.abs(persp.fov - nextFov) > 0.1) {
      persp.fov = nextFov;
      persp.updateProjectionMatrix();
    }
  }, [camera, size.width, size.height]);

  // Initialize OrbitControls target cleanly on mount
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.target.set(...DEFAULT_ORBIT_TARGET);
      controlsRef.current.update();
      clampCameraInsideRoom(camera.position);
    }
  }, [camera]);

  // Trigger smooth camera reset when user taps '重置视角'
  const prevResetRef = useRef(resetSeq);
  useEffect(() => {
    if (resetSeq !== prevResetRef.current) {
      prevResetRef.current = resetSeq;
      savedRoomCamPosRef.current.set(...DEFAULT_CAM_POS);
      isResettingRef.current = true;
      returningFromCloseRef.current = false;
      voiceDollyActiveRef.current = false;
    }
  }, [resetSeq]);

  // Save/restore room camera angle across Co-Frame Chat or In-Scene Voice Call transitions
  const isCloseMode = chatOpen || voiceCallActive;
  useEffect(() => {
    if (isCloseMode && !wasCloseModeRef.current) {
      wasCloseModeRef.current = true;
      savedRoomCamPosRef.current.copy(camera.position);
      isResettingRef.current = false;
      returningFromCloseRef.current = false;
      if (voiceCallActive && !chatOpen) {
        voiceDollyActiveRef.current = true;
      }
    } else if (!isCloseMode && wasCloseModeRef.current) {
      wasCloseModeRef.current = false;
      voiceDollyActiveRef.current = false;
      returningFromCloseRef.current = true;
    } else if (voiceCallActive && !chatOpen) {
      voiceDollyActiveRef.current = true;
    }
  }, [isCloseMode, voiceCallActive, chatOpen, camera]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const dt = Math.min(rawDelta, 0.16);
    const alpha = 1 - Math.exp(-dt * 5.2);

    // 1. Co-Frame Chat Drawer Framing
    if (chatOpen) {
      controls.target.lerp(scratch.chatTarget, alpha);
      if (!isDraggingRef.current) {
        camera.position.lerp(scratch.chatPos, alpha);
      }
      controls.update();
      clampCameraInsideRoom(camera.position);
      return;
    }

    // 2. In-Scene Face-to-Face Voice Call Framing (eye-level ~2.05m distance, free user orbit!)
    if (voiceCallActive) {
      const spec = ROOM_ANCHORS[activeAnchorId] ?? ROOM_ANCHORS.center;
      scratch.desiredTarget.set(
        spec.cameraFocus[0],
        spec.cameraFocus[1] + 0.08,
        spec.cameraFocus[2],
      );
      controls.target.lerp(scratch.desiredTarget, alpha);

      if (voiceDollyActiveRef.current && !isDraggingRef.current) {
        scratch.rayDir.copy(camera.position).sub(scratch.desiredTarget);
        if (scratch.rayDir.lengthSq() < 0.01) {
          scratch.rayDir.set(0.18, 0.25, 1.0);
        }
        scratch.rayDir.normalize().multiplyScalar(2.05);
        scratch.voiceGoalPos.copy(scratch.desiredTarget).add(scratch.rayDir);
        scratch.voiceGoalPos.y = THREE.MathUtils.clamp(
          scratch.desiredTarget.y + 0.26,
          0.78,
          1.55,
        );
        clampCameraInsideRoom(scratch.voiceGoalPos);

        camera.position.lerp(scratch.voiceGoalPos, alpha);
        if (camera.position.distanceTo(scratch.voiceGoalPos) < 0.04) {
          voiceDollyActiveRef.current = false;
        }
      }

      controls.update();
      clampCameraInsideRoom(camera.position);
      return;
    }

    // 3. Normal Immersive Interior Bedroom Framing (gentle follow toward Mochi's active furniture)
    if (customFloorTarget) {
      scratch.anchorFocus.set(customFloorTarget[0], 0.58, customFloorTarget[2]);
      scratch.desiredTarget.copy(scratch.pivotBase).lerp(scratch.anchorFocus, 0.42);
    } else if (activeAnchorId === 'center') {
      scratch.desiredTarget.copy(scratch.defaultTarget);
    } else {
      const spec = ROOM_ANCHORS[activeAnchorId] ?? ROOM_ANCHORS.center;
      scratch.anchorFocus.set(...spec.cameraFocus);
      scratch.desiredTarget.copy(scratch.pivotBase).lerp(scratch.anchorFocus, 0.42);
    }

    if (feedTrayOpen) {
      scratch.desiredTarget.y -= 0.14;
    }

    // Natural interior head-turn sweep: as user orbits left/right from the doorway, gently sweep
    // gaze across [-1.25..+1.25] so Study Desk + Corkboard (front-left) and PC Station + Floor Mirror
    // (front-right) both enter full portrait view with zero outer-wall void!
    if (!isResettingRef.current) {
      const camAzimuth = Math.atan2(
        camera.position.x - scratch.pivotBase.x,
        Math.max(0.45, camera.position.z - scratch.pivotBase.z),
      );
      const sinAz = Math.sin(camAzimuth);
      scratch.desiredTarget.x = THREE.MathUtils.clamp(
        scratch.desiredTarget.x - sinAz * 0.78,
        -1.28,
        1.28,
      );
      scratch.desiredTarget.z = THREE.MathUtils.clamp(
        scratch.desiredTarget.z + Math.abs(sinAz) * 0.46,
        -0.65,
        0.62,
      );
    }

    controls.target.lerp(scratch.desiredTarget, 1 - Math.exp(-dt * 4.2));

    if (isResettingRef.current && !isDraggingRef.current) {
      camera.position.lerp(scratch.defaultPos, alpha);
      if (camera.position.distanceTo(scratch.defaultPos) < 0.025) {
        camera.position.copy(scratch.defaultPos);
        isResettingRef.current = false;
      }
    } else if (returningFromCloseRef.current && !isDraggingRef.current) {
      camera.position.lerp(savedRoomCamPosRef.current, alpha);
      if (camera.position.distanceTo(savedRoomCamPosRef.current) < 0.03) {
        returningFromCloseRef.current = false;
      }
    }

    controls.update();
    clampCameraInsideRoom(camera.position);

    const moved = camera.position.distanceTo(scratch.defaultPos) > 0.24;
    if (moved !== lastMovedStateRef.current) {
      lastMovedStateRef.current = moved;
      onCameraMovedChange(moved);
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enablePan={false}
      enableDamping
      dampingFactor={0.07}
      rotateSpeed={0.72}
      zoomSpeed={0.78}
      minAzimuthAngle={-1.28}
      maxAzimuthAngle={1.28}
      minPolarAngle={0.72}
      maxPolarAngle={1.44}
      minDistance={1.25}
      maxDistance={3.28}
      onStart={() => {
        isDraggingRef.current = true;
        isResettingRef.current = false;
        returningFromCloseRef.current = false;
        voiceDollyActiveRef.current = false;
      }}
      onEnd={() => {
        isDraggingRef.current = false;
      }}
    />
  );
};

export interface RoomStage3DProps {
  theme: RoomTheme;
  outfit: OutfitId;
  placedGifts: string[];
  targetAnchorId: RoomAnchorId;
  customFloorTarget: [number, number, number] | null;
  isNightRoutine?: boolean;
  chatOpen: boolean;
  feedTrayOpen?: boolean;
  isSpeaking?: boolean;
  mood?: string;
  faceExpressionOverride?: Mochi3DFaceExpression | null;
  speechAudioLevel?: number;
  voiceCallActive?: boolean;
  wearHeadset?: boolean;
  forceWearHeadset?: boolean;
  pokeSeq?: number;
  eatSeq?: number;
  equippedHeadwear?: HeadwearId;
  equippedProp?: PropAccessoryId;
  onSelectAnchor: (anchorId: RoomAnchorId) => void;
  onSelectFloorPoint: (point: [number, number, number]) => void;
  onTapWardrobe?: () => void;
  onTapGift?: (giftId: string) => void;
  onPokeMochi?: (clientX: number, clientY: number) => void;
  onScreenProjection?: (proj: MochiScreenProjection) => void;
}

export const RoomStage3D: React.FC<RoomStage3DProps> = ({
  theme,
  outfit,
  placedGifts,
  targetAnchorId,
  customFloorTarget,
  isNightRoutine = false,
  chatOpen,
  feedTrayOpen = false,
  isSpeaking = false,
  mood = 'idle',
  faceExpressionOverride = null,
  speechAudioLevel = 0,
  voiceCallActive = false,
  wearHeadset = false,
  forceWearHeadset = false,
  pokeSeq = 0,
  eatSeq = 0,
  equippedHeadwear = 'none',
  equippedProp = 'none',
  onSelectAnchor,
  onSelectFloorPoint,
  onTapWardrobe,
  onTapGift,
  onPokeMochi,
  onScreenProjection,
}) => {
  const [isCameraMoved, setIsCameraMoved] = useState(false);
  const [resetSeq, setResetSeq] = useState(0);
  const [isMochiInBed, setIsMochiInBed] = useState(() => targetAnchorId === 'bed');
  const [isMochiGaming, setIsMochiGaming] = useState(
    () => Boolean(wearHeadset || forceWearHeadset || targetAnchorId === 'pc_desk'),
  );

  const lastInBedRef = useRef(isMochiInBed);
  const lastGamingRef = useRef(isMochiGaming);

  const initialFov = useMemo(() => {
    if (typeof window === 'undefined') return 62;
    return computeResponsiveFov(window.innerWidth, window.innerHeight);
  }, []);

  const handleResetCamera = useCallback(() => {
    cozyAudio.playTap();
    bridge.hapticTick('soft');
    setResetSeq((s) => s + 1);
  }, []);

  const handleAvatarProjection = useCallback(
    (proj: MochiScreenProjection) => {
      if (proj.isInBed !== lastInBedRef.current) {
        lastInBedRef.current = proj.isInBed;
        setIsMochiInBed(proj.isInBed);
      }
      if (proj.isWearingHeadset !== lastGamingRef.current) {
        lastGamingRef.current = proj.isWearingHeadset;
        setIsMochiGaming(proj.isWearingHeadset);
      }
      onScreenProjection?.(proj);
    },
    [onScreenProjection],
  );

  const hasStarLamp = placedGifts.includes('star_lamp');
  const effectiveWearHeadset = Boolean(wearHeadset || forceWearHeadset);

  return (
    <div className="relative h-full w-full">
      <WebGLStageErrorBoundary>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ fov: initialFov, position: DEFAULT_CAM_POS, near: 0.1, far: 60 }}
          gl={{
            preserveDrawingBuffer: true,
            antialias: true,
            powerPreference: 'high-performance',
          }}
          onCreated={({ gl }) => {
            gl.shadowMap.enabled = true;
            gl.shadowMap.type = THREE.PCFSoftShadowMap;
            gl.toneMapping = THREE.ACESFilmicToneMapping;
            gl.toneMappingExposure = 1.05;
          }}
          className="h-full w-full touch-none"
        >
          <StageCaptureBridge />

          <CameraDirector3D
            activeAnchorId={targetAnchorId}
            customFloorTarget={customFloorTarget}
            chatOpen={chatOpen}
            voiceCallActive={voiceCallActive}
            feedTrayOpen={feedTrayOpen}
            resetSeq={resetSeq}
            onCameraMovedChange={setIsCameraMoved}
          />

          <DayNightSky3D
            theme={theme}
            isNightRoutine={isNightRoutine}
            hasStarLamp={hasStarLamp}
          />

          <Suspense fallback={null}>
            <BedroomModel3D
              placedGifts={placedGifts}
              activeAnchorId={targetAnchorId}
              isMochiInBed={isMochiInBed}
              isMochiGaming={isMochiGaming}
              onSelectAnchor={(aid) => {
                cozyAudio.playTap();
                bridge.hapticTick('soft');
                onSelectAnchor(aid);
              }}
              onSelectFloorPoint={(pt) => {
                cozyAudio.playTap();
                onSelectFloorPoint(pt);
              }}
              onTapWardrobe={onTapWardrobe}
              onTapGift={onTapGift}
            />

            <MochiAvatar3D
              outfit={outfit}
              targetAnchorId={targetAnchorId}
              customFloorTarget={customFloorTarget}
              chatOpen={chatOpen}
              isSpeaking={isSpeaking}
              speechAudioLevel={speechAudioLevel}
              mood={mood}
              faceExpressionOverride={faceExpressionOverride}
              voiceCallActive={voiceCallActive}
              wearHeadset={effectiveWearHeadset}
              pokeSeq={pokeSeq}
              eatSeq={eatSeq}
              equippedHeadwear={equippedHeadwear}
              equippedProp={equippedProp}
              onPokeMochi={onPokeMochi}
              onScreenProjection={handleAvatarProjection}
            />
          </Suspense>
        </Canvas>
      </WebGLStageErrorBoundary>

      {/* Compact Floating '重置视角' Pill ONLY When User Rotated/Zoomed Camera */}
      {isCameraMoved && !chatOpen && !feedTrayOpen && (
        <div className="pointer-events-none absolute inset-x-0 bottom-[82px] z-[18] flex justify-center px-3">
          <button
            type="button"
            onClick={handleResetCamera}
            title="重置视角"
            className="animate-fade-in pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-white/85 bg-[#FFF8F0]/88 px-3 py-1.5 text-[11.5px] font-semibold leading-none text-[#8C521B] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_8px_22px_rgba(44,24,12,0.15)] backdrop-blur-xl transition hover:bg-[#FFF8F0] active:scale-95"
          >
            <RotateCcw className="h-3 w-3" />
            <span>重置视角</span>
          </button>
        </div>
      )}
    </div>
  );
};
