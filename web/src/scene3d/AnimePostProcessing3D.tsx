import React, { useEffect, useMemo } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { registerLive3DCaptureHandler } from './captureBridge3D';

export interface AnimePostProcessing3DProps {
  /** Linear HDR luminance threshold so ONLY sky, lamps, fairy lights, & LEDs bloom (never skin or text). */
  threshold?: number;
  /** Gentle anime air-glow strength. */
  strength?: number;
  /** Soft halo spread radius. */
  radius?: number;
}

/**
 * Cinematic HoYoverse / Makoto-Shinkai WebGL2 Multisampled HDR Bloom Pipeline:
 * - `WebGLRenderTarget` (`HalfFloatType`, `samples: 4`) preserves razor-sharp 4x MSAA anime silhouettes
 *   and linear HDR headroom with zero outline stair-stepping.
 * - High-threshold `UnrealBloomPass` (`threshold = 0.86`, `strength = 0.24`, `radius = 0.55`) gives ONLY
 *   bright window sky/sun/moon, warm desk lamp, fairy string lights, gaming monitor, and cat-ear headset LEDs
 *   a dreamy atmospheric halo while keeping Mochi's face skin 100% crisp and un-washed.
 * - `OutputPass` applies ACES Filmic Tone Mapping + sRGB transfer cleanly to screen and Polaroid captures.
 */
export const AnimePostProcessing3D: React.FC<AnimePostProcessing3DProps> = ({
  threshold = 0.86,
  strength = 0.24,
  radius = 0.55,
}) => {
  const { gl, scene, camera, size } = useThree();

  const pipeline = useMemo(() => {
    const maxSamples = gl.capabilities.isWebGL2
      ? Math.min(4, gl.capabilities.maxSamples || 4)
      : 0;

    const msaaTarget = new THREE.WebGLRenderTarget(
      Math.max(1, size.width),
      Math.max(1, size.height),
      {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        colorSpace: THREE.LinearSRGBColorSpace,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        samples: maxSamples,
      },
    );

    const composer = new EffectComposer(gl, msaaTarget);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, size.width), Math.max(1, size.height)),
      strength,
      radius,
      threshold,
    );
    const outputPass = new OutputPass();

    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);

    const dpr = gl.getPixelRatio();
    composer.setPixelRatio(dpr);
    composer.setSize(Math.max(1, size.width), Math.max(1, size.height));

    return { composer, renderPass, bloomPass, outputPass, msaaTarget };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl]);

  // Keep RenderPass scene/camera references synchronized
  useEffect(() => {
    pipeline.renderPass.scene = scene;
    pipeline.renderPass.camera = camera;
  }, [pipeline, scene, camera]);

  // Keep UnrealBloomPass parameters synchronized
  useEffect(() => {
    pipeline.bloomPass.threshold = threshold;
    pipeline.bloomPass.strength = strength;
    pipeline.bloomPass.radius = radius;
  }, [pipeline, threshold, strength, radius]);

  // Synchronize MSAA FBO & Bloom Mip sizes on viewport or DPR changes
  useEffect(() => {
    const dpr = gl.getPixelRatio();
    pipeline.composer.setPixelRatio(dpr);
    pipeline.composer.setSize(Math.max(1, size.width), Math.max(1, size.height));
  }, [pipeline, gl, size.width, size.height]);

  // Register Polaroid Live 3D Stage Snapshot handler through the full Bloom + Tone-Mapped EffectComposer!
  useEffect(() => {
    registerLive3DCaptureHandler(() => {
      try {
        pipeline.renderPass.scene = scene;
        pipeline.renderPass.camera = camera;
        pipeline.composer.render(0);
        return gl.domElement.toDataURL('image/png');
      } catch {
        try {
          gl.render(scene, camera);
          return gl.domElement.toDataURL('image/png');
        } catch {
          return null;
        }
      }
    });

    return () => {
      registerLive3DCaptureHandler(null);
    };
  }, [pipeline, gl, scene, camera]);

  // Dispose GPU FBOs & shader passes cleanly on unmount
  useEffect(() => {
    return () => {
      pipeline.bloomPass.dispose();
      pipeline.outputPass.dispose();
      pipeline.composer.dispose();
      pipeline.msaaTarget.dispose();
    };
  }, [pipeline]);

  // Priority `1` takes over R3F's default `gl.render` so EffectComposer renders once per frame
  useFrame((_, rawDelta) => {
    const dt = Math.min(rawDelta, 0.1);
    pipeline.renderPass.scene = scene;
    pipeline.renderPass.camera = camera;
    pipeline.composer.render(dt);
  }, 1);

  return null;
};
