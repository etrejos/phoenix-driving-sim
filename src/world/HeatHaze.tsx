import { useEffect, useMemo } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { dayNight } from "./dayNight";
import { weather } from "./weather";

/**
 * Afternoon heat shimmer: a subtle animated refraction wobble confined to a
 * screen band around the horizon. Strength follows the simulated heat of the
 * day (peaks early afternoon), suppressed at night and during a haboob.
 */
const HazeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uStrength: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uStrength;
    varying vec2 vUv;
    void main() {
      vec2 uv = vUv;
      // band peaking around the horizon strip of the screen
      float band = smoothstep(0.52, 0.40, uv.y) * smoothstep(0.22, 0.34, uv.y);
      float s = band * uStrength;
      float w1 = sin(uv.y * 240.0 + uTime * 5.2 + sin(uv.x * 110.0 + uTime * 2.7) * 2.2);
      float w2 = sin(uv.x * 310.0 - uTime * 4.1);
      uv.x += w1 * 0.0015 * s;
      uv.y += w2 * 0.0009 * s;
      gl_FragColor = texture2D(tDiffuse, uv);
    }
  `,
};

export function HeatHaze() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);

  const { composer, pass } = useMemo(() => {
    const composer = new EffectComposer(gl);
    composer.addPass(new RenderPass(scene, camera));
    const pass = new ShaderPass(HazeShader);
    composer.addPass(pass);
    composer.addPass(new OutputPass()); // tone map + sRGB, matches direct render
    return { composer, pass };
  }, [gl, scene, camera]);

  useEffect(() => {
    composer.setSize(size.width, size.height);
  }, [composer, size]);

  // priority 1: take over the render loop from r3f
  useFrame((_, dt) => {
    const hour = dayNight.t;
    const heat =
      THREE.MathUtils.clamp((hour - 10) / 2.5, 0, 1) *
      THREE.MathUtils.clamp((17.5 - hour) / 2.5, 0, 1) *
      (1 - dayNight.night) *
      (1 - weather.haboob * 0.7);
    pass.uniforms.uTime.value += dt;
    pass.uniforms.uStrength.value = heat;
    composer.render();
  }, 1);

  return null;
}
