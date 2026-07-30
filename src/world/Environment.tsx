import { useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sky } from "@react-three/drei";
import * as THREE from "three";
import { CITY } from "./cityModel";
import { dayNight } from "./dayNight";
import { weather } from "./weather";

const DAY_FOG = new THREE.Color("#e8c9a0");
const NIGHT_FOG = new THREE.Color("#11141f");
const DUST_FOG = new THREE.Color("#b97c3a");
const FOG_NEAR = 400,
  FOG_FAR = 4200;
const DAY_SUN = new THREE.Color("#ffe4bb");
const NIGHT_SUN = new THREE.Color("#8fa3cc");
const DAY_AMBIENT = new THREE.Color("#ffe0bd");
const NIGHT_AMBIENT = new THREE.Color("#3a4258");

export function SceneEnvironment() {
  const cx = (CITY.bounds.minX + CITY.bounds.maxX) / 2;
  const cz = (CITY.bounds.minZ + CITY.bounds.maxZ) / 2;
  const groundSize = 9000;

  const skyRef = useRef<any>(null);
  const sunRef = useRef<THREE.DirectionalLight>(null);
  const ambRef = useRef<THREE.AmbientLight>(null);
  const hemiRef = useRef<THREE.HemisphereLight>(null);
  const scene = useThree((s) => s.scene);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    dayNight.t = (dayNight.t + dt * dayNight.speed) % 24;

    // sun path: rises 6h, sets 18h; elevation peak at noon
    const dayAngle = ((dayNight.t - 6) / 12) * Math.PI;
    const sunY = Math.sin(dayAngle); // >0 during the day
    const sunX = Math.cos(dayAngle);
    const night = THREE.MathUtils.clamp((0.1 - sunY) * 4, 0, 1);
    dayNight.night = night;

    // drive the sky shader's sun directly (no React re-render)
    const sky = skyRef.current;
    if (sky) {
      const u = sky.material.uniforms;
      u.sunPosition.value.set(sunX * 380, Math.max(sunY, -0.25) * 380, -160);
    }

    const h = weather.haboob;
    const fog = scene.fog as THREE.Fog | null;
    if (fog) {
      fog.color.lerpColors(DAY_FOG, NIGHT_FOG, night);
      if (h > 0.001) {
        fog.color.lerp(DUST_FOG, Math.min(0.92, h));
        fog.near = THREE.MathUtils.lerp(FOG_NEAR, 40, h);
        fog.far = THREE.MathUtils.lerp(FOG_FAR, 430, h);
      } else {
        fog.near = FOG_NEAR;
        fog.far = FOG_FAR;
      }
    }

    const sun = sunRef.current;
    if (sun) {
      sun.intensity = THREE.MathUtils.lerp(2.6, 0.22, night) * (1 - 0.6 * h);
      sun.color.lerpColors(DAY_SUN, NIGHT_SUN, night);
      if (h > 0.001) sun.color.lerp(DUST_FOG, h * 0.5);
      // swing the shadow-casting light across the sky through the day
      sun.position.set(
        cx + sunX * 420,
        90 + Math.max(sunY, 0.12) * 320,
        cz - 260,
      );
    }
    const amb = ambRef.current;
    if (amb) {
      amb.intensity = THREE.MathUtils.lerp(0.7, 0.4, night);
      amb.color.lerpColors(DAY_AMBIENT, NIGHT_AMBIENT, night);
    }
    const hemi = hemiRef.current;
    if (hemi)
      hemi.intensity = THREE.MathUtils.lerp(1.0, 0.45, night) * (1 - 0.25 * h);
  });

  return (
    <>
      {/* Phoenix sky (sun position driven per-frame) */}
      <Sky
        ref={skyRef}
        distance={450000}
        sunPosition={[180, 14, -260]}
        turbidity={9}
        rayleigh={2.2}
        mieCoefficient={0.008}
        mieDirectionalG={0.85}
      />
      <fog attach="fog" args={["#e8c9a0", 400, 4200]} />

      <ambientLight ref={ambRef} intensity={0.7} color="#ffe0bd" />
      <hemisphereLight ref={hemiRef} args={["#cfe4ff", "#9a7a55", 1.0]} />
      <directionalLight
        ref={sunRef}
        position={[cx + 300, 320, cz - 300]}
        intensity={2.6}
        color="#ffe4bb"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-700}
        shadow-camera-right={700}
        shadow-camera-top={700}
        shadow-camera-bottom={-700}
        shadow-camera-near={10}
        shadow-camera-far={1500}
        shadow-bias={-0.0004}
        target-position={[cx, 0, cz]}
      />

      {/* Desert valley floor */}
      <mesh rotation-x={-Math.PI / 2} position={[cx, -0.05, cz]} receiveShadow>
        <planeGeometry args={[groundSize, groundSize]} />
        <meshStandardMaterial color="#b0926d" roughness={1} />
      </mesh>
      {/* City block base (concrete) */}
      <mesh rotation-x={-Math.PI / 2} position={[cx, -0.02, cz]} receiveShadow>
        <planeGeometry
          args={[
            CITY.bounds.maxX - CITY.bounds.minX + 200,
            CITY.bounds.maxZ - CITY.bounds.minZ + 200,
          ]}
        />
        <meshStandardMaterial color="#ab9070" roughness={0.95} />
      </mesh>
    </>
  );
}
