import React, { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SkyVisualMode } from './DayNightSky3D';

export interface VolumetricGodRays3DProps {
  mode: SkyVisualMode;
}

interface ShaftThemeTarget {
  color: string;
  moteColor: string;
  opacity: number;
  moteOpacity: number;
}

const SHAFT_TARGETS: Record<SkyVisualMode, ShaftThemeTarget> = {
  morning: {
    color: '#FFF2D6',
    moteColor: '#FFF8E6',
    opacity: 0.14,
    moteOpacity: 0.64,
  },
  sunset: {
    color: '#FFA858',
    moteColor: '#FFD69E',
    opacity: 0.24,
    moteOpacity: 0.8,
  },
  night: {
    color: '#8EB8FF',
    moteColor: '#C6DCFF',
    opacity: 0.22,
    moteOpacity: 0.68,
  },
  rainy: {
    color: '#9AB4D2',
    moteColor: '#C4D6EA',
    opacity: 0.07,
    moteOpacity: 0.3,
  },
};

interface ShaftRibbonSpec {
  topPos: [number, number, number];
  bottomPos: [number, number, number];
  topWidth: number;
  bottomWidth: number;
  rollRad: number;
  phase: number;
  opacityScale: number;
}

// 4 overlapping tilted volumetric light-shaft ribbons streaming from back window
// (X in [-0.2..1.35], Y in [0.65..2.18], Z = -1.78) diagonally down to bedroom floor & bed (Z -> +0.45, Y -> 0.02)
const SHAFT_RIBBON_SPECS: readonly ShaftRibbonSpec[] = [
  {
    topPos: [0.18, 2.12, -1.78],
    bottomPos: [-0.28, 0.02, 0.36],
    topWidth: 0.78,
    bottomWidth: 1.24,
    rollRad: -0.34,
    phase: 0.2,
    opacityScale: 0.95,
  },
  {
    topPos: [0.56, 2.16, -1.78],
    bottomPos: [0.12, 0.02, 0.45],
    topWidth: 0.92,
    bottomWidth: 1.42,
    rollRad: 0.08,
    phase: 1.5,
    opacityScale: 1.0,
  },
  {
    topPos: [0.96, 2.08, -1.78],
    bottomPos: [0.52, 0.02, 0.38],
    topWidth: 0.76,
    bottomWidth: 1.18,
    rollRad: 0.42,
    phase: 2.9,
    opacityScale: 0.9,
  },
  {
    topPos: [0.54, 1.52, -1.78],
    bottomPos: [0.06, 0.02, -0.05],
    topWidth: 1.15,
    bottomWidth: 1.52,
    rollRad: -0.58,
    phase: 4.1,
    opacityScale: 0.76,
  },
];

/**
 * Builds a tapered trapezoid ribbon geometry connecting `topPos` (`v = 1`) down to `bottomPos` (`v = 0`),
 * rotated around the beam axis by `rollRad` so crossed ribbons hold true 3D volume from every orbit camera angle.
 */
function buildTaperedShaftGeometry(spec: ShaftRibbonSpec): THREE.BufferGeometry {
  const top = new THREE.Vector3(...spec.topPos);
  const bot = new THREE.Vector3(...spec.bottomPos);
  const axis = new THREE.Vector3().subVectors(top, bot).normalize();

  const refRight = new THREE.Vector3(1, 0, 0);
  const orthoRight = refRight
    .clone()
    .addScaledVector(axis, -refRight.dot(axis))
    .normalize();
  orthoRight.applyAxisAngle(axis, spec.rollRad);

  const normal = new THREE.Vector3().crossVectors(orthoRight, axis).normalize();

  const segsX = 8;
  const segsY = 10;
  const vertCount = (segsX + 1) * (segsY + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  const spinePt = new THREE.Vector3();
  const vertPt = new THREE.Vector3();

  let ptr = 0;
  let uvPtr = 0;
  for (let iy = 0; iy <= segsY; iy++) {
    const v = iy / segsY; // 0 at floor, 1 at window
    spinePt.lerpVectors(bot, top, v);
    const width = THREE.MathUtils.lerp(spec.bottomWidth, spec.topWidth, v);

    for (let ix = 0; ix <= segsX; ix++) {
      const u = ix / segsX;
      const offset = (u - 0.5) * width;
      vertPt.copy(spinePt).addScaledVector(orthoRight, offset);

      positions[ptr] = vertPt.x;
      positions[ptr + 1] = vertPt.y;
      positions[ptr + 2] = vertPt.z;

      normals[ptr] = normal.x;
      normals[ptr + 1] = normal.y;
      normals[ptr + 2] = normal.z;
      ptr += 3;

      uvs[uvPtr] = u;
      uvs[uvPtr + 1] = v;
      uvPtr += 2;
    }
  }

  const rowStride = segsX + 1;
  for (let iy = 0; iy < segsY; iy++) {
    for (let ix = 0; ix < segsX; ix++) {
      const a = iy * rowStride + ix;
      const b = a + 1;
      const c = a + rowStride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

const SHAFT_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SHAFT_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTime;
  uniform float uPhase;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vWorldNormal;

  void main() {
    // Bell-shaped lateral fade so left/right quad edges dissolve to 0.0 alpha
    float edgeX = smoothstep(0.0, 0.44, vUv.x) * smoothstep(1.0, 0.56, vUv.x);
    edgeX = edgeX * edgeX;

    // Longitudinal fade at floor (v=0) and upper window mullion (v=1)
    float edgeY = smoothstep(0.0, 0.24, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    float altitudeGlow = pow(clamp(vUv.y, 0.0, 1.0), 0.68);

    // Subtle multi-pane Tyndall light-band modulation
    float paneBands = 0.80 + 0.20 * sin(vUv.x * 9.42477 + uPhase + uTime * 0.22);

    // Grazing view-angle Fresnel fade: eliminates razor-edge artifacts from any camera orbit angle
    vec3 viewDir = normalize(cameraPosition - vWorldPos);
    float ndotv = abs(dot(normalize(vWorldNormal), viewDir));
    float fresnelFade = smoothstep(0.05, 0.56, ndotv);

    // Gentle proximity fade if camera zooms directly through a shaft
    float camDistFade = smoothstep(0.32, 1.05, length(cameraPosition - vWorldPos));

    float alpha = uOpacity * edgeX * edgeY * altitudeGlow * paneBands * fresnelFade * camDistFade;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(uColor, alpha);
  }
`;

const MOTE_VERTEX_SHADER = /* glsl */ `
  attribute float aPhase;
  attribute float aScale;
  uniform float uTime;
  uniform float uPixelRatio;
  varying float vTwinkle;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float dist = max(0.45, -mvPosition.z);
    vTwinkle = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 1.85 + aPhase));
    gl_PointSize = clamp((16.0 * aScale * uPixelRatio) / dist, 1.5, 11.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const MOTE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vTwinkle;

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float r2 = dot(centered, centered);
    if (r2 > 0.25) discard;

    float softHalo = exp(-r2 * 15.5);
    float alpha = uOpacity * vTwinkle * softHalo;
    if (alpha <= 0.002) discard;

    gl_FragColor = vec4(uColor, alpha);
  }
`;

const DUST_MOTE_COUNT = 35;

/**
 * Makoto-Shinkai / HoYoverse interior Tyndall Volumetric Window God-Rays & 35 Floating Sun/Moon Dust Motes.
 */
export const VolumetricGodRays3D: React.FC<VolumetricGodRays3DProps> = ({ mode }) => {
  const groupRef = useRef<THREE.Group | null>(null);
  const targetSpec = SHAFT_TARGETS[mode];

  const shaftMeshes = useMemo(() => {
    return SHAFT_RIBBON_SPECS.map((spec) => {
      const geometry = buildTaperedShaftGeometry(spec);
      const material = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(targetSpec.color) },
          uOpacity: { value: targetSpec.opacity * spec.opacityScale },
          uTime: { value: 0 },
          uPhase: { value: spec.phase },
        },
        vertexShader: SHAFT_VERTEX_SHADER,
        fragmentShader: SHAFT_FRAGMENT_SHADER,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      return { geometry, material, opacityScale: spec.opacityScale };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dustMotes = useMemo(() => {
    const positions = new Float32Array(DUST_MOTE_COUNT * 3);
    const phases = new Float32Array(DUST_MOTE_COUNT);
    const scales = new Float32Array(DUST_MOTE_COUNT);

    const seeds = Array.from({ length: DUST_MOTE_COUNT }, (_, i) => {
      // Distribute motes organically along the diagonal window shaft volume
      const t = (i + 0.5) / DUST_MOTE_COUNT;
      const jitterT = THREE.MathUtils.clamp(t + (Math.random() - 0.5) * 0.12, 0.04, 0.96);
      const baseX = THREE.MathUtils.lerp(0.12, 0.62, jitterT) + (Math.random() - 0.5) * 1.15;
      const baseY = THREE.MathUtils.lerp(0.18, 2.02, jitterT) + (Math.random() - 0.5) * 0.24;
      const baseZ = THREE.MathUtils.lerp(0.38, -1.68, jitterT) + (Math.random() - 0.5) * 0.34;
      const phase = Math.random() * Math.PI * 2;
      const scale = 0.65 + Math.random() * 0.75;

      positions[i * 3] = baseX;
      positions[i * 3 + 1] = baseY;
      positions[i * 3 + 2] = baseZ;
      phases[i] = phase;
      scales[i] = scale;

      return {
        baseX,
        baseY,
        baseZ,
        phase,
        speedY: 0.025 + Math.random() * 0.032,
        driftAmp: 0.055 + Math.random() * 0.065,
      };
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(targetSpec.moteColor) },
        uOpacity: { value: targetSpec.moteOpacity },
        uTime: { value: 0 },
        uPixelRatio: {
          value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1,
        },
      },
      vertexShader: MOTE_VERTEX_SHADER,
      fragmentShader: MOTE_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    return { geometry, material, seeds };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scratchColors = useMemo(
    () => ({
      shaft: new THREE.Color(),
      mote: new THREE.Color(),
    }),
    [],
  );

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    const elapsed = state.clock.elapsedTime;
    const lerpAlpha = 1 - Math.exp(-dt * 4.5);

    // Match back-wall cutaway visibility so beams don't float when back wall is hidden
    const showWindowRays = state.camera.position.z > -1.35;
    if (groupRef.current) {
      groupRef.current.visible = showWindowRays;
    }
    if (!showWindowRays) return;

    scratchColors.shaft.set(targetSpec.color);
    scratchColors.mote.set(targetSpec.moteColor);

    for (let i = 0; i < shaftMeshes.length; i++) {
      const sm = shaftMeshes[i];
      sm.material.uniforms.uTime.value = elapsed;
      sm.material.uniforms.uColor.value.lerp(scratchColors.shaft, lerpAlpha);
      sm.material.uniforms.uOpacity.value = THREE.MathUtils.lerp(
        sm.material.uniforms.uOpacity.value,
        targetSpec.opacity * sm.opacityScale,
        lerpAlpha,
      );
    }

    dustMotes.material.uniforms.uTime.value = elapsed;
    dustMotes.material.uniforms.uColor.value.lerp(scratchColors.mote, lerpAlpha);
    dustMotes.material.uniforms.uOpacity.value = THREE.MathUtils.lerp(
      dustMotes.material.uniforms.uOpacity.value,
      targetSpec.moteOpacity,
      lerpAlpha,
    );

    const posAttr = dustMotes.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < dustMotes.seeds.length; i++) {
      const s = dustMotes.seeds[i];
      const ySpan = 1.92;
      const loopedY =
        0.16 + ((((s.baseY - 0.16 + elapsed * s.speedY) % ySpan) + ySpan) % ySpan);
      const swayX = Math.sin(elapsed * 0.62 + s.phase) * s.driftAmp;
      const swayZ = Math.cos(elapsed * 0.48 + s.phase * 1.3) * (s.driftAmp * 0.85);

      arr[i * 3] = s.baseX + swayX;
      arr[i * 3 + 1] = loopedY;
      arr[i * 3 + 2] = s.baseZ + swayZ;
    }
    posAttr.needsUpdate = true;
  });

  return (
    <group ref={groupRef} name="VolumetricGodRays3D">
      {shaftMeshes.map((sm, idx) => (
        <mesh
          key={`godray-shaft-${idx}`}
          geometry={sm.geometry}
          material={sm.material}
          renderOrder={8}
          frustumCulled={false}
        />
      ))}

      <points
        geometry={dustMotes.geometry}
        material={dustMotes.material}
        renderOrder={9}
        frustumCulled={false}
      />
    </group>
  );
};
