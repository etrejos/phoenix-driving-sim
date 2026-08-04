import { useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Sky } from "@react-three/drei";
import * as THREE from "three";
import { CITY } from "./cityModel";
import { dayNight } from "./dayNight";
import { weather } from "./weather";

/** Deterministic dome of stars above the city (upper hemisphere shell). */
function buildStars(cx: number, cz: number): THREE.Points {
  const N = 1400;
  const pos = new Float32Array(N * 3);
  let seed = 42;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < N; i++) {
    const az = rnd() * Math.PI * 2;
    const el = 0.12 + rnd() * (Math.PI / 2 - 0.12); // keep off the horizon glow
    const r = 5200 + rnd() * 900;
    pos[i * 3] = cx + Math.cos(az) * Math.cos(el) * r;
    pos[i * 3 + 1] = Math.sin(el) * r;
    pos[i * 3 + 2] = cz + Math.sin(az) * Math.cos(el) * r;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color: "#cfe0ff",
    size: 7,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  });
  return new THREE.Points(geo, mat);
}

/** Soft moon disc + halo as a camera-facing sprite texture. */
function buildMoonSprite(): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const halo = g.createRadialGradient(128, 128, 30, 128, 128, 128);
  halo.addColorStop(0, "rgba(210,225,255,0.55)");
  halo.addColorStop(0.45, "rgba(190,210,250,0.16)");
  halo.addColorStop(1, "rgba(190,210,250,0)");
  g.fillStyle = halo;
  g.fillRect(0, 0, 256, 256);
  g.beginPath();
  g.arc(128, 128, 34, 0, Math.PI * 2);
  g.fillStyle = "#f2f5fb";
  g.fill();
  // mare shading
  g.fillStyle = "rgba(160,175,205,0.5)";
  for (const [x, y, r] of [
    [118, 120, 7],
    [138, 132, 5],
    [126, 144, 4],
    [142, 116, 4],
  ]) {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(850);
  return s;
}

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
  const stars = useMemo(() => buildStars(cx, cz), [cx, cz]);
  const moon = useMemo(() => buildMoonSprite(), []);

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

    // stars fade in with full darkness, hidden by dust; slow celestial drift
    const starMat = stars.material as THREE.PointsMaterial;
    starMat.opacity = Math.max(0, night - 0.35) * 1.4 * (1 - h);
    stars.rotation.y += dt * 0.004;
    // moon rides the anti-sun path across the night
    const moonMat = moon.material as THREE.SpriteMaterial;
    moonMat.opacity = Math.max(0, night - 0.25) * 1.2 * (1 - h);
    moon.position.set(
      cx - sunX * 4600,
      Math.max(-sunY, 0.14) * 3400,
      cz - 3500,
    );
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

      <primitive object={stars} />
      <primitive object={moon} />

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
