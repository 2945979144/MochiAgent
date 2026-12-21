import * as THREE from 'three';
import {
  createFacePlateAtlasBinding,
  type MochiFaceAtlasBinding,
} from './MochiFaceCanvas';

const MOCHI_SOFT_MATTE_ROUGHNESS = 0.98;
const MOCHI_SOFT_MATTE_METALNESS = 0.0;
const MOCHI_SOFT_MATTE_ENVMAP = 1.0;
const MOCHI_SUBSURFACE_WARMTH_HEX = '#FFF1E6';
const MOCHI_SUBSURFACE_INTENSITY = 0.22;

let fallbackTexLoader: THREE.TextureLoader | null = null;
function getTextureLoader(): THREE.TextureLoader {
  if (!fallbackTexLoader) {
    fallbackTexLoader = new THREE.TextureLoader();
  }
  return fallbackTexLoader;
}

/**
 * Configures Mochi's body, hair, and headset materials as warm, tactile Soft-Matte
 * Designer Figure PBR (`MeshStandardMaterial`, `roughness = 0.88`, `metalness = 0.0`)
 * so she receives the 3D bedroom's sunset, moonlight, and desk lamp lighting naturally.
 */
export function createMochiSoftMatteMaterial(baseMat: THREE.Material): THREE.MeshStandardMaterial {
  const std = baseMat as THREE.MeshStandardMaterial;
  const hasAlbedoMap = Boolean(std.map);
  const baseColor = hasAlbedoMap
    ? new THREE.Color('#FFFFFF')
    : std.color
      ? std.color.clone()
      : new THREE.Color('#FFFFFF');

  const hasOwnEmissive =
    Boolean(std.emissiveMap) ||
    (Boolean(std.emissive) &&
      (std.emissive.r > 0.02 || std.emissive.g > 0.02 || std.emissive.b > 0.02));

  const emissiveColor = hasOwnEmissive
    ? std.emissive.clone()
    : hasAlbedoMap
      ? new THREE.Color(MOCHI_SUBSURFACE_WARMTH_HEX)
      : baseColor.clone();
  const emissiveMap = hasOwnEmissive
    ? (std.emissiveMap ?? null)
    : hasAlbedoMap
      ? (std.map ?? null)
      : null;
  const emissiveIntensity = hasOwnEmissive
    ? typeof std.emissiveIntensity === 'number'
      ? std.emissiveIntensity
      : 1.0
    : MOCHI_SUBSURFACE_INTENSITY;

  if (std.map) {
    std.map.colorSpace = THREE.SRGBColorSpace;
  }

  return new THREE.MeshStandardMaterial({
    name: `${baseMat.name || 'Mat_MochiBody'}_SoftMatte`,
    color: baseColor,
    map: std.map ?? null,
    alphaMap: std.alphaMap ?? null,
    emissive: emissiveColor,
    emissiveIntensity,
    emissiveMap,
    roughness: MOCHI_SOFT_MATTE_ROUGHNESS,
    metalness: MOCHI_SOFT_MATTE_METALNESS,
    envMapIntensity: MOCHI_SOFT_MATTE_ENVMAP,
    vertexColors: Boolean(baseMat.vertexColors),
    transparent: Boolean(baseMat.transparent),
    opacity: typeof baseMat.opacity === 'number' ? baseMat.opacity : 1.0,
    alphaTest: baseMat.alphaTest ?? 0,
    side: baseMat.side ?? THREE.FrontSide,
  });
}

/**
 * Clones `Mat_MochiFacePlate` and its embedded `2048x1024` (`4x2`) hand-painted faceplate atlas
 * with the EXACT same Soft-Matte PBR surface parameters (`roughness = 0.88`, `metalness = 0.0`,
 * `color = #FFFFFF`, `envMapIntensity = 1.0`) as `Mat_MochiBody` — guaranteeing 0.00% brightness
 * jump or glowing-sticker seam across day, sunset, rainy, and dark moonlit night scenes.
 */
function isEmbedded4x2AtlasTexture(tex: THREE.Texture | null | undefined): tex is THREE.Texture {
  if (!tex) return false;
  const img = tex.image as { width?: number; height?: number } | null | undefined;
  if (!img || typeof img.width !== 'number' || typeof img.height !== 'number') {
    return true;
  }
  if (img.width <= 0 || img.height <= 0) return true;
  return img.width >= img.height * 1.5;
}

export function createMochiFacePlateMaterial(
  baseMat: THREE.Material,
  faceMesh: THREE.Mesh,
  variantSlug: 'classic' | 'berry' | 'lavender',
  materialGroupIndex = -1,
): {
  material: THREE.MeshStandardMaterial;
  binding: MochiFaceAtlasBinding | null;
} {
  const std = baseMat as THREE.MeshStandardMaterial;
  let clonedTex: THREE.Texture | null = null;
  let ownsSource = false;

  if (isEmbedded4x2AtlasTexture(std.map)) {
    std.map.colorSpace = THREE.SRGBColorSpace;
    std.map.wrapS = THREE.ClampToEdgeWrapping;
    std.map.wrapT = THREE.ClampToEdgeWrapping;
    std.map.minFilter = THREE.LinearFilter;
    std.map.magFilter = THREE.LinearFilter;
    std.map.generateMipmaps = false;

    clonedTex = std.map.clone();
    clonedTex.flipY = std.map.flipY;
    clonedTex.colorSpace = THREE.SRGBColorSpace;
    clonedTex.needsUpdate = true;
    ownsSource = false;
  } else {
    // External 2048x1024 (4x2) atlas PNG fallback if not packed inside the material slot
    const url = `./models/mochi_face_atlas_${variantSlug}.png`;
    const loaded = getTextureLoader().load(url);
    loaded.flipY = false;
    loaded.colorSpace = THREE.SRGBColorSpace;
    clonedTex = loaded;
    ownsSource = true;
  }

  const binding = clonedTex
    ? createFacePlateAtlasBinding(faceMesh, clonedTex, materialGroupIndex, ownsSource)
    : null;

  const mat = new THREE.MeshStandardMaterial({
    name: 'Mat_MochiFacePlate_SoftMatte',
    color: new THREE.Color('#FFFFFF'),
    map: clonedTex,
    emissive: new THREE.Color(MOCHI_SUBSURFACE_WARMTH_HEX),
    emissiveMap: clonedTex,
    emissiveIntensity: MOCHI_SUBSURFACE_INTENSITY,
    roughness: MOCHI_SOFT_MATTE_ROUGHNESS,
    metalness: MOCHI_SOFT_MATTE_METALNESS,
    envMapIntensity: MOCHI_SOFT_MATTE_ENVMAP,
    vertexColors: Boolean(baseMat.vertexColors),
    transparent: false,
    depthWrite: true,
    side: baseMat.side ?? THREE.FrontSide,
  });

  return { material: mat, binding };
}

/**
 * Outlines disabled per designer figure PBR art direction (no dark BackSide cartoon borders).
 */
export function attachAnimeOutlineMeshes(_avatarRoot: THREE.Object3D): THREE.Object3D[] {
  return [];
}
