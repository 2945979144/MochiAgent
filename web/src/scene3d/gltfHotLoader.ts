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
      cache: bustCache ? 'no-store' : 'default',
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
  if (!key) return null;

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
 * Loads a `.glb` asset once from `/models/<modelFileName>` and caches it in memory.
 * Zero background HEAD/GET polling timers once loaded so the browser network tab stays 100% silent.
 */
export function useHotGLTF(modelFileName: string): HotGltfState {
  const key = modelFileName.replace(/^\.?\/?(models\/)?/, '');
  const [gltf, setGltf] = useState<GLTF | null>(() =>
    key ? parsedGltfCache.get(key) ?? null : null,
  );

  useEffect(() => {
    if (!key) {
      setGltf(null);
      return;
    }

    const cached = parsedGltfCache.get(key);
    if (cached) {
      setGltf(cached);
      return;
    }

    let cancelled = false;
    void loadHotGlb(key, false).then((loaded) => {
      if (!cancelled && loaded) {
        setGltf(loaded);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [key]);

  return {
    gltf,
    isLoaded: gltf !== null,
  };
}
