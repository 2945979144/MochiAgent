import { useEffect, useMemo, useRef, useState } from 'react';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import {
  VRMAnimation,
  VRMAnimationLoaderPlugin,
  VRMLookAtQuaternionProxy,
  createVRMAnimationClip,
} from '@pixiv/three-vrm-animation';
import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { OutfitId } from '../types';

const GLB_MAGIC_LE = 0x46546c67; // ASCII 'glTF' (shared by binary .glb, .vrm, and .vrma)

export const OUTFIT_VRM_FILES: Record<OutfitId, string> = {
  classic_cream: 'mochi_classic.vrm',
  berry_pink: 'mochi_berry.vrm',
  lavender_night: 'mochi_lavender.vrm',
};

export type VrmaClipId =
  | 'Idle_Relax'
  | 'Idle_LookAround'
  | 'Idle_Maid'
  | 'Walk'
  | 'Sit_Write'
  | 'Sit_PC_Game'
  | 'Sit_Cushion'
  | 'Sit_Idle'
  | 'Lean_Window'
  | 'Sleep_Bed'
  | 'Wave_Happy'
  | 'Eat_Snack'
  | 'React_Shy'
  | 'React_Angry'
  | 'React_Sad'
  | 'Thinking';

export const VRMA_LIBRARY_MANIFEST: readonly { id: VrmaClipId; file: string }[] = [
  // Primary & varied organic idles
  { id: 'Idle_Relax', file: 'idle_relax.vrma' },
  { id: 'Idle_LookAround', file: 'idle_look_around.vrma' },
  { id: 'Idle_Maid', file: 'idle_maid.vrma' },
  // Locomotion & bedroom furniture activities
  { id: 'Walk', file: 'walk.vrma' },
  { id: 'Sit_Write', file: 'sit_write.vrma' },
  { id: 'Sit_PC_Game', file: 'sit_pc_game.vrma' },
  { id: 'Sit_Cushion', file: 'sit_cushion.vrma' },
  { id: 'Sit_Idle', file: 'sit_idle.vrma' },
  { id: 'Lean_Window', file: 'lean_window.vrma' },
  { id: 'Sleep_Bed', file: 'sleep_bed.vrma' },
  { id: 'Wave_Happy', file: 'wave_happy.vrma' },
  { id: 'Eat_Snack', file: 'eat_snack.vrma' },
  // Emotional reaction gestures
  { id: 'React_Shy', file: 'react_shy.vrma' },
  { id: 'React_Angry', file: 'react_angry.vrma' },
  { id: 'React_Sad', file: 'react_sad.vrma' },
  { id: 'Thinking', file: 'thinking.vrma' },
];

let sharedDracoLoader: DRACOLoader | null = null;
let sharedVrmaLoader: GLTFLoader | null = null;

function getSharedDracoLoader(): DRACOLoader {
  if (!sharedDracoLoader) {
    const draco = new DRACOLoader();
    draco.setDecoderPath('./draco/');
    sharedDracoLoader = draco;
  }
  return sharedDracoLoader;
}

function createDedicatedVrmGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setDRACOLoader(getSharedDracoLoader());
  loader.register((parser) => new VRMLoaderPlugin(parser));
  return loader;
}

function getSharedVrmaLoader(): GLTFLoader {
  if (!sharedVrmaLoader) {
    const loader = new GLTFLoader();
    loader.setDRACOLoader(getSharedDracoLoader());
    loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
    sharedVrmaLoader = loader;
  }
  return sharedVrmaLoader;
}

function candidateAssetUrls(relativeModelPath: string): string[] {
  const clean = relativeModelPath.replace(/^\.?\/?(models\/)?/, '');
  return [`./models/${clean}`, `/models/${clean}`];
}

async function fetchValidGlbBuffer(
  url: string,
): Promise<{ buffer: ArrayBuffer; resourcePath: string } | null> {
  try {
    const res = await fetch(url, {
      cache: 'default',
    });
    if (!res.ok) return null;

    const buffer = await res.arrayBuffer();
    if (buffer.byteLength < 24) return null;

    // Validate binary GLB magic header ('glTF') so Vite SPA index.html fallbacks never crash GLTFLoader
    const magic = new DataView(buffer).getUint32(0, true);
    if (magic !== GLB_MAGIC_LE) return null;

    const lastSlash = url.lastIndexOf('/');
    const resourcePath = lastSlash >= 0 ? url.slice(0, lastSlash + 1) : './models/';
    return { buffer, resourcePath };
  } catch {
    return null;
  }
}

/**
 * Loads a dedicated, un-cloned `VRM` instance for the requested `.vrm` file.
 * NOTE: Never `SkeletonUtils.clone(vrm.scene)` because cloning detaches `vrm.humanoid`,
 * `vrm.expressionManager`, `vrm.springBoneManager`, and `vrm.lookAt` internal node bindings!
 */
export async function loadDedicatedVRMInstance(vrmFileName: string): Promise<VRM | null> {
  const urls = candidateAssetUrls(vrmFileName);
  for (const url of urls) {
    const payload = await fetchValidGlbBuffer(url);
    if (!payload) continue;

    const loader = createDedicatedVrmGltfLoader();
    const gltf = await new Promise<GLTF | null>((resolve) => {
      loader.parse(
        payload.buffer,
        payload.resourcePath,
        (parsed) => resolve(parsed),
        () => resolve(null),
      );
    });

    const vrm = (gltf?.userData?.vrm as VRM | undefined) ?? null;
    if (!gltf || !vrm) continue;

    // Optimize morph & skinning buffers per @pixiv/three-vrm v3.7 best practices
    try {
      VRMUtils.removeUnnecessaryVertices(gltf.scene);
    } catch {
      // Safe guard for non-indexed custom primitives
    }
    try {
      VRMUtils.combineSkeletons(gltf.scene);
    } catch {
      // Safe guard if custom mesh primitives use independent bind matrices
    }

    // Rotate VRM 0.0 models 180deg around Y (`vrm.scene.rotation.y = Math.PI`) so both VRM 0.0 & 1.0 face +Z
    VRMUtils.rotateVRM0(vrm);

    // Attach VRMLookAtQuaternionProxy upfront so `createVRMAnimationClip` never logs missing-proxy warnings
    if (vrm.lookAt) {
      const hasProxy = vrm.scene.children.some(
        (child) => child instanceof VRMLookAtQuaternionProxy,
      );
      if (!hasProxy) {
        const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
        proxy.name = 'VRMLookAtQuaternionProxy';
        vrm.scene.add(proxy);
      }
    }

    vrm.scene.traverse((obj) => {
      if ((obj as THREE.SkinnedMesh).isSkinnedMesh) {
        obj.frustumCulled = false;
      }
    });

    return vrm;
  }

  return null;
}

export function disposeVRMInstance(vrm: VRM | null): void {
  if (!vrm) return;
  try {
    VRMUtils.deepDispose(vrm.scene);
  } catch {
    // Ignore disposal races on already-released GPU resources
  }
}

export interface VRMCharacterState {
  vrm: VRM | null;
  isLoaded: boolean;
  isFailed: boolean;
}

/**
 * Loads a dedicated VRM 1.0/0.0 character per active `OutfitId` with zero background polling timers,
 * and cleanly disposes previous VRM GPU buffers via `VRMUtils.deepDispose` on outfit switch or unmount.
 */
export function useVRMCharacter(outfit: OutfitId): VRMCharacterState {
  const vrmFile = OUTFIT_VRM_FILES[outfit] ?? OUTFIT_VRM_FILES.classic_cream;
  const [vrm, setVrm] = useState<VRM | null>(null);
  const [isFailed, setIsFailed] = useState(false);
  const activeVrmRef = useRef<VRM | null>(null);

  useEffect(() => {
    let cancelled = false;
    setIsFailed(false);

    if (activeVrmRef.current) {
      disposeVRMInstance(activeVrmRef.current);
      activeVrmRef.current = null;
      setVrm(null);
    }

    void loadDedicatedVRMInstance(vrmFile).then((loaded) => {
      if (cancelled) {
        disposeVRMInstance(loaded);
        return;
      }

      if (loaded) {
        if (activeVrmRef.current && activeVrmRef.current !== loaded) {
          disposeVRMInstance(activeVrmRef.current);
        }
        activeVrmRef.current = loaded;
        setVrm(loaded);
      } else {
        setIsFailed(true);
      }
    });

    return () => {
      cancelled = true;
      if (activeVrmRef.current) {
        disposeVRMInstance(activeVrmRef.current);
        activeVrmRef.current = null;
      }
    };
  }, [vrmFile]);

  return {
    vrm,
    isLoaded: vrm !== null,
    isFailed,
  };
}

// Character-agnostic parsed `VRMAnimation` cache (reused across outfit switches with zero network re-fetches!)
const parsedVrmaCache = new Map<VrmaClipId, VRMAnimation>();
const attemptedVrmaSet = new Set<VrmaClipId>();
const inflightVrmaLoads = new Map<VrmaClipId, Promise<VRMAnimation | null>>();

async function loadSingleVrma(
  clipId: VrmaClipId,
  fileName: string,
): Promise<VRMAnimation | null> {
  const cached = parsedVrmaCache.get(clipId);
  if (cached) return cached;
  if (attemptedVrmaSet.has(clipId) && !inflightVrmaLoads.has(clipId)) {
    return null;
  }

  const inflight = inflightVrmaLoads.get(clipId);
  if (inflight) return inflight;

  attemptedVrmaSet.add(clipId);

  const task = (async () => {
    const urls = candidateAssetUrls(`vrma/${fileName}`);
    for (const url of urls) {
      const payload = await fetchValidGlbBuffer(url);
      if (!payload) continue;

      const loader = getSharedVrmaLoader();
      const gltf = await new Promise<GLTF | null>((resolve) => {
        loader.parse(
          payload.buffer,
          payload.resourcePath,
          (parsed) => resolve(parsed),
          () => resolve(null),
        );
      });

      const vrmAnimations = (gltf?.userData?.vrmAnimations as VRMAnimation[] | undefined) ?? null;
      const firstAnim = vrmAnimations && vrmAnimations.length > 0 ? vrmAnimations[0] : null;
      if (firstAnim) {
        parsedVrmaCache.set(clipId, firstAnim);
        return firstAnim;
      }
    }
    return null;
  })();

  inflightVrmaLoads.set(clipId, task);
  try {
    return await task;
  } finally {
    inflightVrmaLoads.delete(clipId);
  }
}

/**
 * Sanitizes bound `.vrma` `AnimationClip` tracks so:
 * 1. In-place locomotion (`Walk`) never accumulates forward X/Z root-motion drift away from `rootGroupRef`.
 * 2. Clip name matches `VrmaClipId` for deterministic lookup & debugging.
 */
function bindSanitizedVrmaClip(
  clipId: VrmaClipId,
  vrmAnim: VRMAnimation,
  vrm: VRM,
): THREE.AnimationClip {
  const clip = createVRMAnimationClip(vrmAnim, vrm);
  clip.name = clipId;

  const hipsNodeName = vrm.humanoid.getNormalizedBoneNode('hips')?.name;
  if (hipsNodeName) {
    const hipsPosTrackName = `${hipsNodeName}.position`;
    for (const track of clip.tracks) {
      if (track.name === hipsPosTrackName && track.values.length >= 6) {
        const vals = track.values;
        const x0 = vals[0];
        const z0 = vals[2];
        const lastIdx = vals.length - 3;
        const totalDriftXZ = Math.hypot(vals[lastIdx] - x0, vals[lastIdx + 2] - z0);

        // Strip horizontal root-motion travel on Walk or large-drift clips while preserving natural vertical bounce & subtle sway
        if (clipId === 'Walk' || totalDriftXZ > 0.22) {
          const count = Math.floor(vals.length / 3);
          const dxEnd = vals[lastIdx] - x0;
          const dzEnd = vals[lastIdx + 2] - z0;
          for (let i = 0; i < count; i++) {
            const tNorm = count > 1 ? i / (count - 1) : 0;
            const swayX = vals[i * 3] - (x0 + dxEnd * tNorm);
            const swayZ = vals[i * 3 + 2] - (z0 + dzEnd * tNorm);
            vals[i * 3] = THREE.MathUtils.clamp(swayX, -0.045, 0.045);
            vals[i * 3 + 2] = THREE.MathUtils.clamp(swayZ, -0.045, 0.045);
          }
        }
      }
    }
  }

  return clip;
}

export interface VRMAnimationsState {
  vrmaClips: ReadonlyMap<VrmaClipId, THREE.AnimationClip>;
  loadedCount: number;
}

/**
 * Loads the `.vrma` optical motion-capture library once from `./models/vrma/*.vrma`
 * and binds retargeted `THREE.AnimationClip`s onto the active `VRM` humanoid with zero background polling.
 */
export function useVRMAnimations(vrm: VRM | null): VRMAnimationsState {
  const [libraryVersion, setLibraryVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const unattempted = VRMA_LIBRARY_MANIFEST.filter(
      (entry) => !parsedVrmaCache.has(entry.id) && !attemptedVrmaSet.has(entry.id),
    );
    if (unattempted.length === 0) return;

    void Promise.all(
      unattempted.map((entry) => loadSingleVrma(entry.id, entry.file)),
    ).then((results) => {
      if (cancelled) return;
      if (results.some((res) => res !== null)) {
        setLibraryVersion((v) => v + 1);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const vrmaClips = useMemo(() => {
    const bound = new Map<VrmaClipId, THREE.AnimationClip>();
    if (!vrm) return bound;

    for (const entry of VRMA_LIBRARY_MANIFEST) {
      const vrmAnim = parsedVrmaCache.get(entry.id);
      if (!vrmAnim) continue;
      try {
        bound.set(entry.id, bindSanitizedVrmaClip(entry.id, vrmAnim, vrm));
      } catch {
        // Skip incompatible clip track gracefully
      }
    }
    return bound;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vrm, libraryVersion]);

  return {
    vrmaClips,
    loadedCount: vrmaClips.size,
  };
}
