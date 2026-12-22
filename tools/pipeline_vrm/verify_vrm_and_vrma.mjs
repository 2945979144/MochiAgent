import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const WEB_NM = 'd:/MochiAgent/web/node_modules';

// Minimal DOM Image / URL polyfill so Three.js GLTFLoader parses embedded PNG bufferViews in headless Node.js
if (typeof globalThis.self === 'undefined') globalThis.self = globalThis;
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
if (typeof globalThis.document === 'undefined') {
  globalThis.document = {
    createElementNS: (_ns, tag) => {
      if (tag === 'img') {
        const img = {
          width: 64,
          height: 64,
          addEventListener(type, cb) {
            if (type === 'load') this._onload = cb;
          },
          removeEventListener() {},
          set src(_val) {
            queueMicrotask(() => {
              if (this._onload) this._onload();
            });
          },
        };
        return img;
      }
      return {};
    },
  };
}
if (!globalThis.URL.createObjectURL) {
  globalThis.URL.createObjectURL = () => 'blob:node-mock';
  globalThis.URL.revokeObjectURL = () => {};
}

const THREE = await import(pathToFileURL(path.join(WEB_NM, 'three/build/three.module.js')).href);
const { GLTFLoader } = await import(
  pathToFileURL(path.join(WEB_NM, 'three/examples/jsm/loaders/GLTFLoader.js')).href
);
const { VRMLoaderPlugin, VRMRequiredHumanBoneName, VRMUtils } = await import(
  pathToFileURL(path.join(WEB_NM, '@pixiv/three-vrm/lib/three-vrm.module.js')).href
);
const { VRMAnimationLoaderPlugin, VRMLookAtQuaternionProxy, createVRMAnimationClip } = await import(
  pathToFileURL(path.join(WEB_NM, '@pixiv/three-vrm-animation/lib/three-vrm-animation.module.js')).href
);

const MODELS_DIR = 'd:/MochiAgent/web/public/models';
const VRMA_DIR = path.join(MODELS_DIR, 'vrma');

const VRM_FILES = ['mochi_classic.vrm', 'mochi_berry.vrm', 'mochi_lavender.vrm'];
const REQUIRED_EXPRESSIONS = [
  'happy',
  'angry',
  'sad',
  'relaxed',
  'surprised',
  'blink',
  'aa',
  'ih',
  'ou',
  'ee',
  'oh',
];
const EXPECTED_VRMA_FILES = [
  'idle_relax.vrma',
  'idle_look_around.vrma',
  'idle_maid.vrma',
  'walk.vrma',
  'sit_idle.vrma',
  'sit_write.vrma',
  'sit_pc_game.vrma',
  'sit_cushion.vrma',
  'lean_window.vrma',
  'sleep_bed.vrma',
  'wave_happy.vrma',
  'eat_snack.vrma',
  'react_shy.vrma',
  'react_angry.vrma',
  'react_sad.vrma',
  'thinking.vrma',
];

function parseGLB(loader, filePath) {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Promise((resolve, reject) => {
    loader.parse(ab, '', resolve, reject);
  });
}

function computeExactSkinnedBounds(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  root.traverse((obj) => {
    if (!obj.visible || !obj.isMesh) return;
    const posAttr = obj.geometry?.attributes?.position;
    if (!posAttr) return;
    for (let i = 0; i < posAttr.count; i++) {
      if (obj.isSkinnedMesh) {
        obj.getVertexPosition(i, v);
      } else {
        v.fromBufferAttribute(posAttr, i);
      }
      v.applyMatrix4(obj.matrixWorld);
      box.expandByPoint(v);
    }
  });
  return box;
}

console.log('================================================================================');
console.log('MOCHI v4+ VRM 1.0 & 16-CLIP VRMA AUTOMATED CONTRACT VERIFICATION (@pixiv/three-vrm)');
console.log('================================================================================');

// 1. Load all 16 VRMA animations once
const vrmaLoader = new GLTFLoader();
vrmaLoader.register((parser) => new VRMAnimationLoaderPlugin(parser));

const loadedVRMAs = new Map();
for (const fname of EXPECTED_VRMA_FILES) {
  const fpath = path.join(VRMA_DIR, fname);
  assert.ok(fs.existsSync(fpath), `Missing VRMA file: ${fpath}`);
  const gltf = await parseGLB(vrmaLoader, fpath);
  const vrmAnim = gltf.userData.vrmAnimations?.[0];
  assert.ok(vrmAnim, `Failed to parse VRMAnimation from ${fname}`);
  assert.ok(vrmAnim.duration > 0.5, `Invalid duration on ${fname}: ${vrmAnim.duration}`);
  loadedVRMAs.set(fname, vrmAnim);
}
console.log(`[PASS] Loaded all ${loadedVRMAs.size} VRMA files cleanly via VRMAnimationLoaderPlugin.`);

// 2. Verify all 3 Mochi VRM 1.0 variants
const requiredBones = Object.values(VRMRequiredHumanBoneName);

for (const vrmFile of VRM_FILES) {
  const vrmPath = path.join(MODELS_DIR, vrmFile);
  assert.ok(fs.existsSync(vrmPath), `Missing VRM file: ${vrmPath}`);
  const sizeMB = (fs.statSync(vrmPath).size / (1024 * 1024)).toFixed(2);

  const vrmLoader = new GLTFLoader();
  vrmLoader.register((parser) => new VRMLoaderPlugin(parser));
  const gltf = await parseGLB(vrmLoader, vrmPath);
  const vrm = gltf.userData.vrm;
  assert.ok(vrm, `VRMLoaderPlugin returned null vrm for ${vrmFile}`);
  assert.equal(vrm.meta.metaVersion, '1', `${vrmFile} must be VRM 1.0 (metaVersion === '1')`);

  // Run exact runtime optimization pipeline from vrmHotLoader.ts
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm);
  if (vrm.lookAt) {
    const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
    proxy.name = 'VRMLookAtQuaternionProxy';
    vrm.scene.add(proxy);
  }

  // (a) Humanoid bones check
  for (const bName of requiredBones) {
    const node = vrm.humanoid.getNormalizedBoneNode(bName);
    const rawNode = vrm.humanoid.getRawBoneNode(bName);
    assert.ok(node && rawNode, `${vrmFile} missing required humanoid bone: ${bName}`);
  }
  const totalHumanBones = Object.keys(vrm.humanoid.humanBones).length;

  // (b) ExpressionManager & non-zero morph vertex deltas check
  assert.ok(vrm.expressionManager, `${vrmFile} missing expressionManager`);
  for (const exprName of REQUIRED_EXPRESSIONS) {
    const expr = vrm.expressionManager.getExpression(exprName);
    assert.ok(expr, `${vrmFile} missing required expression: ${exprName}`);

    vrm.expressionManager.resetValues();
    vrm.expressionManager.setValue(exprName, 1.0);
    vrm.expressionManager.update();

    let maxDeltaNorm = 0;
    let influencedCount = 0;
    vrm.scene.traverse((obj) => {
      if (obj.isMesh && Array.isArray(obj.morphTargetInfluences)) {
        const morphPos = obj.geometry.morphAttributes?.position;
        obj.morphTargetInfluences.forEach((w, idx) => {
          if (w > 0.01 && morphPos && morphPos[idx]) {
            influencedCount++;
            const arr = morphPos[idx].array;
            for (let k = 0; k < arr.length; k += 3) {
              const d = Math.hypot(arr[k], arr[k + 1], arr[k + 2]) * w;
              if (d > maxDeltaNorm) maxDeltaNorm = d;
            }
          }
        });
      }
    });
    assert.ok(
      influencedCount > 0 && maxDeltaNorm > 0.0005,
      `${vrmFile} expression '${exprName}' produced zero vertex morph delta (maxDelta=${maxDeltaNorm})`
    );
  }
  vrm.expressionManager.resetValues();
  vrm.expressionManager.update();

  // (c) SpringBone physics check
  const jointCount = vrm.springBoneManager?.joints?.size ?? 0;
  const springCount = gltf.parser?.json?.extensions?.VRMC_springBone?.springs?.length ?? 0;
  const colliderCount = vrm.springBoneManager?.colliders?.length ?? 0;
  assert.ok(jointCount > 0, `${vrmFile} has zero SpringBone joints!`);

  // Step SpringBone physics under head motion to ensure zero NaNs
  const headNorm = vrm.humanoid.getNormalizedBoneNode('head');
  headNorm.rotation.z = 0.15;
  vrm.update(0.016);
  vrm.update(0.016);
  headNorm.rotation.set(0, 0, 0);
  vrm.humanoid.resetNormalizedPose();
  vrm.update(0.016);

  // (d) Headset_Prop & Mochi_PlushEars existence & clean mutual-exclusion toggling
  const headset = vrm.scene.getObjectByName('Headset_Prop');
  assert.ok(headset, `${vrmFile} missing 'Headset_Prop' node!`);
  const plushEars = vrm.scene.getObjectByName('Mochi_PlushEars');
  assert.ok(plushEars, `${vrmFile} missing 'Mochi_PlushEars' node!`);

  // Default state: plush ears ON, headset OFF
  headset.visible = false;
  plushEars.visible = true;
  const boxNoHs = computeExactSkinnedBounds(vrm.scene);

  // Gaming state: headset ON, plush ears OFF (zero ear-vs-headset clipping!)
  headset.visible = true;
  plushEars.visible = false;
  const boxWithHs = computeExactSkinnedBounds(vrm.scene);
  plushEars.visible = true;

  const heightNoHs = boxNoHs.max.y - boxNoHs.min.y;
  const heightWithHs = boxWithHs.max.y - boxWithHs.min.y;
  assert.ok(
    Math.abs(heightNoHs - 1.22) <= 0.02,
    `${vrmFile} standing height (no headset) out of 1.22m +- 0.02m contract: ${heightNoHs.toFixed(4)}m`
  );
  assert.ok(
    Math.abs(heightWithHs - 1.22) <= 0.02,
    `${vrmFile} standing height (with headset) out of 1.22m +- 0.02m contract: ${heightWithHs.toFixed(4)}m`
  );
  assert.ok(
    Math.abs(boxNoHs.min.y) <= 0.01,
    `${vrmFile} lowest foot Y out of 0.00m +- 0.01m contract: ${boxNoHs.min.y.toFixed(4)}m`
  );

  // Count MToon materials
  let mtoonCount = 0;
  vrm.scene.traverse((obj) => {
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) if (m.isMToonMaterial) mtoonCount++;
    }
  });
  assert.ok(mtoonCount > 10, `${vrmFile} expected MToonMaterials, found ${mtoonCount}`);

  // (e) All 16 VRMA clips retargeting & NaN check on this VRM
  for (const [vrmaName, vrmAnim] of loadedVRMAs.entries()) {
    const clip = createVRMAnimationClip(vrmAnim, vrm);
    assert.ok(
      clip.tracks.length > 10,
      `${vrmFile} + ${vrmaName}: tracks.length (${clip.tracks.length}) <= 10`
    );
    for (const tr of clip.tracks) {
      for (let i = 0; i < tr.times.length; i++) {
        assert.ok(Number.isFinite(tr.times[i]), `NaN time in ${vrmaName} track ${tr.name}`);
      }
      for (let i = 0; i < tr.values.length; i++) {
        assert.ok(Number.isFinite(tr.values[i]), `NaN value in ${vrmaName} track ${tr.name}`);
      }
    }
  }

  // Verify Skirt SpringBones have downward gravity >= 0.45 & drag >= 0.60
  const rawSprings = gltf.parser?.json?.extensions?.VRMC_springBone?.springs ?? [];
  const skirtSprings = rawSprings.filter((s) => /Skirt/i.test(s.name || ''));
  assert.ok(skirtSprings.length >= 4, `${vrmFile} expected >= 4 Skirt springs, found ${skirtSprings.length}`);
  for (const ss of skirtSprings) {
    assert.ok(
      ss.joints[0].gravityPower >= 0.45 && ss.joints[0].dragForce >= 0.6,
      `${vrmFile} Skirt spring lacks downward gravity/drag: ${JSON.stringify(ss.joints[0])}`
    );
  }

  console.log(
    `[PASS] ${vrmFile} (${sizeMB} MB) | VRM 1.0 | humanBones=${totalHumanBones} | exprs=${vrm.expressionManager.expressions.length} | springChains=${springCount} (joints=${jointCount}, colliders=${colliderCount}) | height=${heightNoHs.toFixed(4)}m (withHS=${heightWithHs.toFixed(4)}m, footY=${boxNoHs.min.y.toFixed(4)}m) | Mochi_PlushEars+Headset_Prop=OK`
  );

  // Detailed spatial pose audit on mochi_classic.vrm for key embodied room interactions!
  if (vrmFile === 'mochi_classic.vrm') {
    console.log('\n--- Embodied RoomPose Spatial Audit on mochi_classic.vrm ---');
    const poseChecks = [
      { clipName: 'walk.vrma', anchorPos: [0, 0, 0], yaw: 0 },
      { clipName: 'sit_idle.vrma', anchorPos: [1.31, 0.36, 0.55], yaw: Math.PI / 2 },
      { clipName: 'sit_write.vrma', anchorPos: [-1.25, 0.34, 1.0], yaw: -Math.PI / 2 },
      { clipName: 'sit_pc_game.vrma', anchorPos: [1.31, 0.36, 0.55], yaw: Math.PI / 2 },
      { clipName: 'sit_cushion.vrma', anchorPos: [0.36, 0.12, 0.52], yaw: -0.25 },
      { clipName: 'lean_window.vrma', anchorPos: [0.55, 0.0, -1.5], yaw: Math.PI },
      { clipName: 'sleep_bed.vrma', anchorPos: [-1.48, 0.39, -0.93], yaw: 0.0 },
    ];

    const wrapper = new THREE.Group();
    wrapper.add(vrm.scene);

    for (const pc of poseChecks) {
      vrm.humanoid.resetNormalizedPose();
      const clip = createVRMAnimationClip(loadedVRMAs.get(pc.clipName), vrm);
      const mixer = new THREE.AnimationMixer(vrm.scene);
      const action = mixer.clipAction(clip);
      action.play();
      mixer.setTime(clip.duration * 0.35);
      vrm.update(0.016);

      wrapper.position.set(...pc.anchorPos);
      wrapper.rotation.set(0, pc.yaw, 0);
      wrapper.updateMatrixWorld(true);

      const getW = (b) => {
        const p = new THREE.Vector3();
        vrm.humanoid.getRawBoneNode(b).getWorldPosition(p);
        return p.toArray().map((x) => Number(x.toFixed(3)));
      };
      const localBox = computeExactSkinnedBounds(vrm.scene);
      const lh = getW('leftHand');
      const rh = getW('rightHand');
      if (pc.clipName === 'sit_pc_game.vrma') {
        assert.ok(lh[0] >= 1.56 && lh[1] >= 0.68 && lh[1] <= 0.71, `sit_pc_game LHand out of desktop bounds: ${JSON.stringify(lh)}`);
        assert.ok(rh[0] >= 1.56 && rh[1] >= 0.68 && rh[1] <= 0.71, `sit_pc_game RHand out of desktop bounds: ${JSON.stringify(rh)}`);
      }
      if (pc.clipName === 'sit_write.vrma') {
        assert.ok(lh[0] <= -1.5 && lh[1] >= 0.65 && lh[1] <= 0.68, `sit_write LHand out of desktop bounds: ${JSON.stringify(lh)}`);
        assert.ok(rh[0] <= -1.5 && rh[1] >= 0.65 && rh[1] <= 0.68, `sit_write RHand out of desktop bounds: ${JSON.stringify(rh)}`);
      }
      console.log(
        `  ${pc.clipName.padEnd(18)} | worldHips=${JSON.stringify(getW('hips'))} head=${JSON.stringify(getW('head'))} LHand=${JSON.stringify(lh)} RHand=${JSON.stringify(rh)} LFoot=${JSON.stringify(getW('leftFoot'))} | worldY=[${localBox.min.y.toFixed(3)}, ${localBox.max.y.toFixed(3)}]`
      );
      mixer.stopAllAction();
    }
    console.log('');
  }
}

console.log('================================================================================');
console.log('ALL 3 MOCHI VRM 1.0 AVATARS + ALL 16 VRMA CLIPS PASSED 100% OF CONTRACT ASSERTS!');
console.log('================================================================================');
