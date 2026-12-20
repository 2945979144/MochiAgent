import * as THREE from 'three';

let sharedCelGradientMap: THREE.DataTexture | null = null;
let sharedOutlineMaterial: THREE.MeshLambertMaterial | null = null;

/**
 * Shared 4-band Anime Cel-Toon ramp texture (`NearestFilter`) so shading steps
 * cleanly across warm anime cel bands instead of smooth muddy PBR gradients.
 */
function getSharedCelGradientMap(): THREE.DataTexture {
  if (sharedCelGradientMap) return sharedCelGradientMap;

  // 4-step cel values (shadow floor kept high so shadows stay pastel & luminous)
  const steps = [164, 202, 238, 255];
  const data = new Uint8Array(steps.length * 4);
  for (let i = 0; i < steps.length; i++) {
    const v = steps[i];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  sharedCelGradientMap = tex;
  return tex;
}

/**
 * Creates a shadow-acne-free Paimon-grade anime face material for `Mat_MochiFace`.
 * Uses `MeshBasicMaterial` (natively supporting SkinnedMesh + morphTargets) with zero N·L
 * gray self-shadowing, tinted gently each frame to match day/sunset/night room ambiance.
 */
export function createMochiFaceMaterial(
  faceTexture: THREE.CanvasTexture,
  isLegacyTransparentOverlay = false,
): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    name: 'Mat_MochiFace_Anime',
    map: faceTexture,
    color: new THREE.Color('#FFFDFB'),
    transparent: isLegacyTransparentOverlay,
    depthWrite: !isLegacyTransparentOverlay,
    alphaTest: isLegacyTransparentOverlay ? 0.02 : 0,
    polygonOffset: isLegacyTransparentOverlay,
    polygonOffsetFactor: isLegacyTransparentOverlay ? -2 : 0,
    toneMapped: true,
  });
  return mat;
}

/**
 * Smoothly updates `faceMaterial.color` from live scene lights so Mochi's face adapts
 * warmly between daylight, golden sunset, and moonlit/lamplit night while clamping luminance
 * safely inside `[0.80, 1.02]` (never gray or muddy!).
 */
export function updateMochiFaceSceneTint(
  faceMat: THREE.MeshBasicMaterial | null,
  scene: THREE.Scene,
  dt: number,
): void {
  if (!faceMat) return;

  let hemiIntensity = 0.85;
  let isCoolNight = false;
  let isGoldenSunset = false;

  for (let i = 0; i < scene.children.length; i++) {
    const child = scene.children[i];
    if (child.name === 'DayNightSky3D') {
      for (let j = 0; j < child.children.length; j++) {
        const sub = child.children[j];
        if ((sub as THREE.HemisphereLight).isHemisphereLight) {
          const hemi = sub as THREE.HemisphereLight;
          hemiIntensity = hemi.intensity;
          // Night/rainy hemisphere sky has higher blue channel than red channel
          isCoolNight = hemi.color.b > hemi.color.r + 0.04;
          isGoldenSunset = !isCoolNight && hemi.color.r > hemi.color.b + 0.14;
          break;
        }
      }
      break;
    }
  }

  // Clamp face brightness to luminous anime range [0.82 .. 1.0] with warm skin-flattering tint
  const targetR = isCoolNight ? 0.91 : isGoldenSunset ? 1.0 : 0.995;
  const targetG = isCoolNight ? 0.86 : isGoldenSunset ? 0.955 : 0.985;
  const targetB = isCoolNight ? 0.90 : isGoldenSunset ? 0.91 : 0.975;

  const lumBoost = THREE.MathUtils.clamp(0.82 + hemiIntensity * 0.2, 0.84, 1.01);
  const alpha = 1 - Math.exp(-Math.min(dt, 0.1) * 5.0);

  faceMat.color.r = THREE.MathUtils.lerp(faceMat.color.r, targetR * lumBoost, alpha);
  faceMat.color.g = THREE.MathUtils.lerp(faceMat.color.g, targetG * lumBoost, alpha);
  faceMat.color.b = THREE.MathUtils.lerp(faceMat.color.b, targetB * lumBoost, alpha);
}

/**
 * Converts a character PBR material (`Mochi_Body`, `Mochi_Hair`, `Headset_Prop`) into
 * a silky 4-band warm Genshin/Paimon Anime Cel-Toon material with warm shadow floor & soft Fresnel rim light.
 */
export function createMochiCelToonMaterial(baseMat: THREE.Material): THREE.MeshToonMaterial {
  const std = baseMat as THREE.MeshStandardMaterial;

  const baseColor = std.color ? std.color.clone() : new THREE.Color('#FFFFFF');
  const emissiveColor = std.emissive ? std.emissive.clone() : new THREE.Color('#000000');
  const emissiveIntensity =
    typeof std.emissiveIntensity === 'number' ? std.emissiveIntensity : 1.0;

  const toon = new THREE.MeshToonMaterial({
    name: `${baseMat.name || 'MochiMat'}_CelToon`,
    color: baseColor,
    map: std.map ?? null,
    alphaMap: std.alphaMap ?? null,
    emissive: emissiveColor,
    emissiveIntensity,
    emissiveMap: std.emissiveMap ?? null,
    gradientMap: getSharedCelGradientMap(),
    vertexColors: Boolean(baseMat.vertexColors),
    transparent: Boolean(baseMat.transparent),
    opacity: typeof baseMat.opacity === 'number' ? baseMat.opacity : 1.0,
    alphaTest: baseMat.alphaTest ?? 0,
    side: baseMat.side ?? THREE.FrontSide,
  });

  toon.customProgramCacheKey = () => 'mochi_paimon_cel_toon_v1';
  toon.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
      `
      vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
      vec3 mochiAlbedo = diffuseColor.rgb;
      vec3 warmAnimeShadowFloor = mochiAlbedo * vec3( 0.76, 0.68, 0.70 ) + totalEmissiveRadiance;
      outgoingLight = max( outgoingLight, warmAnimeShadowFloor );
      vec3 mochiViewDir = normalize( vViewPosition );
      float mochiFresnel = pow( 1.0 - clamp( abs( dot( normal, mochiViewDir ) ), 0.0, 1.0 ), 3.4 );
      outgoingLight += mochiAlbedo * vec3( 1.0, 0.94, 0.88 ) * ( mochiFresnel * 0.20 );
      `,
    );
  };

  return toon;
}

/**
 * Shared skinning + morph-target-compatible `BackSide` warm-cocoa anime ink outline material.
 */
function getSharedCocoaOutlineMaterial(): THREE.MeshLambertMaterial {
  if (sharedOutlineMaterial) return sharedOutlineMaterial;

  const mat = new THREE.MeshLambertMaterial({
    name: 'Mat_MochiAnimeOutline_Cocoa',
    color: new THREE.Color(0x000000),
    emissive: new THREE.Color('#825542'),
    emissiveIntensity: 0.92,
    side: THREE.BackSide,
  });

  mat.customProgramCacheKey = () => 'mochi_cocoa_outline_v2_2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      '#include <morphtarget_vertex>',
      `#include <morphtarget_vertex>
      transformed += normalize( objectNormal ) * 0.00095;`,
    );
  };

  sharedOutlineMaterial = mat;
  return mat;
}

function shouldOutlineCharacterMesh(mesh: THREE.Mesh): boolean {
  if (mesh.userData?.isMochiOutline) return false;
  const n = mesh.name || '';
  const pName = mesh.parent?.name || '';
  if (/Face|FaceOverlay|Headset|TearDrop|Shadow|Collider|Glow/i.test(n)) return false;
  if (/Headset/i.test(pName)) return false;

  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (const m of mats) {
    if (!m) continue;
    if (/Mat_MochiFace|Mat_FaceOverlay|Headset|Glow/i.test(m.name || '')) return false;
    if (m.transparent && m.opacity < 0.85) return false;
  }
  return true;
}

/**
 * Attaches lightweight `BackSide` warm-cocoa (`#6B4232`) anime outline meshes to Mochi's
 * body & hair `SkinnedMesh` / `Mesh` nodes, sharing geometry, skeleton, and live morph influences.
 */
export function attachAnimeOutlineMeshes(avatarRoot: THREE.Object3D): THREE.Object3D[] {
  const candidates: THREE.Mesh[] = [];
  avatarRoot.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh && shouldOutlineCharacterMesh(obj as THREE.Mesh)) {
      candidates.push(obj as THREE.Mesh);
    }
  });

  const outlineMat = getSharedCocoaOutlineMaterial();
  const created: THREE.Object3D[] = [];

  for (const src of candidates) {
    if (!src.geometry || !src.parent) continue;
    if (!src.geometry.attributes.normal) {
      src.geometry.computeVertexNormals();
    }

    let outlineObj: THREE.Mesh;
    if ((src as THREE.SkinnedMesh).isSkinnedMesh) {
      const skinnedSrc = src as THREE.SkinnedMesh;
      const skinnedOutline = new THREE.SkinnedMesh(skinnedSrc.geometry, outlineMat);
      skinnedOutline.bindMode = skinnedSrc.bindMode;
      skinnedOutline.bind(skinnedSrc.skeleton, skinnedSrc.bindMatrix);
      skinnedOutline.frustumCulled = false;
      outlineObj = skinnedOutline;
    } else {
      outlineObj = new THREE.Mesh(src.geometry, outlineMat);
    }

    outlineObj.name = `${src.name || 'MochiPart'}_CocoaOutline`;
    outlineObj.userData.isMochiOutline = true;
    outlineObj.castShadow = false;
    outlineObj.receiveShadow = false;
    outlineObj.position.copy(src.position);
    outlineObj.rotation.copy(src.rotation);
    outlineObj.scale.copy(src.scale);

    // Share live morph target dictionary & influence array so puffed cheeks & drooped ears stay outlined
    if (src.morphTargetDictionary && src.morphTargetInfluences) {
      outlineObj.morphTargetDictionary = src.morphTargetDictionary;
      outlineObj.morphTargetInfluences = src.morphTargetInfluences;
    }

    src.parent.add(outlineObj);
    created.push(outlineObj);
  }

  return created;
}
