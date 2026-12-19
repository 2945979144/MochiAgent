import { useEffect, useState } from 'react';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

const GLB_MAGIC_LE = 0x46546c67; // ASCII 'glTF'

const parsedGltfCache = new Map<string, GLTF>();
const inflightLoads = new Map<string, Promise<GLTF | null>>();

let sharedLoader: GLTFLoader | null = null;

function getSharedGltfLoader(): GLTFLoader {
  if (!sharedLoader) {
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath('./draco/');
    loader.setDRACOLoader(draco);
    sharedLoader = loader;
  }
  return sharedLoader;
}

export function candidateModelUrls(modelFileName: string): string[] {
  const clean = modelFileName.replace(/^\.?\/?(models\/)?/, '');
  return [`./models/${clean}`, `/models/${clean}`];
}

async function tryFetchAndParseSingleUrl(url: string, bustCache: boolean): Promise<GLTF | null> {
  try {
    const fetchUrl = bustCache ? `${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}` : url;
    const res = await fetch(fetchUrl, {
      cache: bustCache ? 'no-store' : 'no-cache',
    });
    if (!res.ok) return null;

    const buffer = await res.arrayBuffer();
    if (buffer.byteLength < 20) return null;

    // Validate binary GLB magic header ('glTF') so Vite SPA HTML fallbacks never crash GLTFLoader
    const magic = new DataView(buffer).getUint32(0, true);
    if (magic !== GLB_MAGIC_LE) return null;

    const lastSlash = url.lastIndexOf('/');
    const resourcePath = lastSlash >= 0 ? url.slice(0, lastSlash + 1) : './models/';
    const loader = getSharedGltfLoader();

    return await new Promise<GLTF | null>((resolve) => {
      loader.parse(
        buffer,
        resourcePath,
        (gltf) => resolve(gltf),
        () => resolve(null),
      );
    });
  } catch {
    return null;
  }
}

export async function loadHotGlb(modelFileName: string, bustCache = false): Promise<GLTF | null> {
  const key = modelFileName.replace(/^\.?\/?(models\/)?/, '');
  if (!bustCache) {
    const cached = parsedGltfCache.get(key);
    if (cached) return cached;
  }

  const existing = inflightLoads.get(key);
  if (existing) return existing;

  const task = (async () => {
    const urls = candidateModelUrls(key);
    for (const url of urls) {
      const parsed = await tryFetchAndParseSingleUrl(url, bustCache);
      if (parsed) {
        parsedGltfCache.set(key, parsed);
        return parsed;
      }
    }
    return null;
  })();

  inflightLoads.set(key, task);
  try {
    return await task;
  } finally {
    inflightLoads.delete(key);
  }
}

export interface HotGltfState {
  gltf: GLTF | null;
  isLoaded: boolean;
}

/**
 * Loads a `.glb` asset from `/models/<modelFileName>`.
 * If the `.glb` is not on disk yet, gracefully returns `gltf: null` so a procedural 3D stand-in
 * renders with zero errors, and automatically hot-loads the real `.glb` as soon as it appears on disk.
 */
export function useHotGLTF(modelFileName: string, pollIntervalMs = 3500): HotGltfState {
  const key = modelFileName.replace(/^\.?\/?(models\/)?/, '');
  const [gltf, setGltf] = useState<GLTF | null>(() => parsedGltfCache.get(key) ?? null);

  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;

    const cached = parsedGltfCache.get(key);
    if (cached) {
      setGltf(cached);
      return;
    }

    const attempt = async (bust: boolean) => {
      const loaded = await loadHotGlb(key, bust);
      if (cancelled) return;
      if (loaded) {
        setGltf(loaded);
      } else if (pollIntervalMs > 0) {
        pollTimer = window.setTimeout(() => {
          void attempt(true);
        }, pollIntervalMs);
      }
    };

    void attempt(false);

    return () => {
      cancelled = true;
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
      }
    };
  }, [key, pollIntervalMs]);

  return {
    gltf,
    isLoaded: gltf !== null,
  };
}
