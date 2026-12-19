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
import { ROOM_ANCHORS, type RoomAnchorId } from './roomContract';

const DEFAULT_CAM_POS: [number, number, number] = [1.62, 2.38, 5.85];
const DEFAULT_ORBIT_TARGET: [number, number, number] = [-0.36, 0.58, -0.18];
const FOCUS_PIVOT_BASE: [number, number, number] = [-0.28, 0.58, -0.18];

// Co-frame chat camera framing: places Mochi's face & shoulders cleanly in the top ~39% window
const CHAT_CAM_POS: [number, number, number] = [0.68, 0.92, 1.78];
const CHAT_ORBIT_TARGET: [number, number, number] = [0.12, 0.2, 0.22];

function computeResponsiveFov(width: number, height: number): number {
  const aspect = width / Math.max(1, height);
  if (aspect < 0.55) return 63;
  if (aspect < 0.75) return 55;
  return 40;
}

const QUICK_ACTION_CHIPS: { anchorId: RoomAnchorId; label: string }[] = [
  { anchorId: 'desk', label: '去写字' },
  { anchorId: 'window', label: '趴窗边' },
  { anchorId: 'cushion', label: '坐软垫' },
  { anchorId: 'bed', label: '去睡觉' },
];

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
  feedTrayOpen: boolean;
  resetSeq: number;
  onCameraMovedChange: (moved: boolean) => void;
}

const CameraDirector3D: React.FC<CameraDirectorProps> = ({
  activeAnchorId,
  customFloorTarget,
  chatOpen,
  feedTrayOpen,
  resetSeq,
  onCameraMovedChange,
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera, size } = useThree();

  const isDraggingRef = useRef(false);
  const isResettingRef = useRef(false);
  const wasChatOpenRef = useRef(false);
  const returningFromChatRef = useRef(false);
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
    }),
    [],
  );

  // Responsive mobile portrait FOV (`50` on portrait aspect < 0.75, `40` on wide)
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
    }
  }, []);

  // Trigger smooth camera reset when user taps '重置视角'
  const prevResetRef = useRef(resetSeq);
  useEffect(() => {
    if (resetSeq !== prevResetRef.current) {
      prevResetRef.current = resetSeq;
      savedRoomCamPosRef.current.set(...DEFAULT_CAM_POS);
      isResettingRef.current = true;
      returningFromChatRef.current = false;
    }
  }, [resetSeq]);

  // Save/restore room camera angle across Co-Frame Chat transitions
  useEffect(() => {
    if (chatOpen && !wasChatOpenRef.current) {
      wasChatOpenRef.current = true;
      savedRoomCamPosRef.current.copy(camera.position);
      isResettingRef.current = false;
      returningFromChatRef.current = false;
    } else if (!chatOpen && wasChatOpenRef.current) {
      wasChatOpenRef.current = false;
      returningFromChatRef.current = true;
    }
  }, [chatOpen, camera]);

  useFrame((_, rawDelta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const dt = Math.min(rawDelta, 0.16);
    const alpha = 1 - Math.exp(-dt * 5.2);

    if (chatOpen) {
      controls.target.lerp(scratch.chatTarget, alpha);
      if (!isDraggingRef.current) {
        camera.position.lerp(scratch.chatPos, alpha);
      }
      controls.update();
      return;
    }

    // Gentle panoramic camera focus follow (0.42 blend) keeping the room panorama intact
    if (customFloorTarget) {
      scratch.anchorFocus.set(customFloorTarget[0], 0.54, customFloorTarget[2]);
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

    controls.target.lerp(scratch.desiredTarget, 1 - Math.exp(-dt * 3.5));

    if (isResettingRef.current && !isDraggingRef.current) {
      camera.position.lerp(scratch.defaultPos, alpha);
      if (camera.position.distanceTo(scratch.defaultPos) < 0.025) {
        camera.position.copy(scratch.defaultPos);
        isResettingRef.current = false;
      }
    } else if (returningFromChatRef.current && !isDraggingRef.current) {
      camera.position.lerp(savedRoomCamPosRef.current, alpha);
      if (camera.position.distanceTo(savedRoomCamPosRef.current) < 0.03) {
        returningFromChatRef.current = false;
      }
    }

    controls.update();

    const moved = camera.position.distanceTo(scratch.defaultPos) > 0.28;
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
      rotateSpeed={0.76}
      zoomSpeed={0.82}
      minAzimuthAngle={-1.18}
      maxAzimuthAngle={1.45}
      minPolarAngle={0.35}
      maxPolarAngle={1.46}
      minDistance={1.85}
      maxDistance={7.8}
      onStart={() => {
        isDraggingRef.current = true;
        isResettingRef.current = false;
        returningFromChatRef.current = false;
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

  const initialFov = useMemo(() => {
    if (typeof window === 'undefined') return 50;
    return computeResponsiveFov(window.innerWidth, window.innerHeight);
  }, []);

  const handleQuickChip = useCallback(
    (anchorId: RoomAnchorId) => {
      cozyAudio.playTap();
      bridge.hapticTick('soft');
      onSelectAnchor(anchorId);
    },
    [onSelectAnchor],
  );

  const handleResetCamera = useCallback(() => {
    cozyAudio.playTap();
    bridge.hapticTick('soft');
    setResetSeq((s) => s + 1);
  }, []);

  const hasStarLamp = placedGifts.includes('star_lamp');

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
              pokeSeq={pokeSeq}
              eatSeq={eatSeq}
              equippedHeadwear={equippedHeadwear}
              equippedProp={equippedProp}
              onPokeMochi={onPokeMochi}
              onScreenProjection={onScreenProjection}
            />
          </Suspense>
        </Canvas>
      </WebGLStageErrorBoundary>

      {/* Ultra-Clean Floating Spatial Pill Bar (Cream Frosted Glass, Pure Chinese, 11–12px) */}
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-[82px] z-[18] flex justify-center px-3 transition-all duration-200 ${
          chatOpen || feedTrayOpen
            ? 'translate-y-4 opacity-0'
            : 'translate-y-0 opacity-100'
        }`}
      >
        <div className="pointer-events-auto inline-flex items-center gap-1 rounded-full border border-white/85 bg-[#FFF8F0]/84 px-1.5 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_8px_22px_rgba(44,24,12,0.15)] backdrop-blur-xl">
          {QUICK_ACTION_CHIPS.map((chip) => {
            const isActive = !customFloorTarget && targetAnchorId === chip.anchorId;
            return (
              <button
                key={chip.anchorId}
                type="button"
                onClick={() => handleQuickChip(chip.anchorId)}
                className={`rounded-full px-2.5 py-1 text-[11.5px] font-semibold leading-none transition active:scale-95 ${
                  isActive
                    ? 'bg-[#FFE7C4] text-[#9A5210] shadow-[inset_0_0_0_1px_rgba(237,141,43,0.34)]'
                    : 'text-[#5D3C2E] hover:bg-[#3E261C]/[0.06]'
                }`}
              >
                {chip.label}
              </button>
            );
          })}

          {isCameraMoved && (
            <>
              <span className="mx-0.5 h-3.5 w-px bg-[#4A2F23]/15" aria-hidden="true" />
              <button
                type="button"
                onClick={handleResetCamera}
                title="重置视角"
                className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-[11.5px] font-semibold leading-none text-[#8C521B] shadow-sm transition hover:bg-white active:scale-95"
              >
                <RotateCcw className="h-3 w-3" />
                <span>重置视角</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
