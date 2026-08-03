import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, findSpawn, type BuildingRaw } from "../world/cityModel";
import { deckInfoAt } from "../world/elevation";
import { useSim } from "../state/store";
import { dayNight } from "../world/dayNight";

const SPAWN = findSpawn();

/** Shared mutable player state (read by cameras, HUD, engine audio, minimap). */
export const playerState = {
  pos: new THREE.Vector3(SPAWN.x, 0, SPAWN.z),
  heading: SPAWN.heading, // forward = (sin h, cos h)
  vel: new THREE.Vector3(),
  speed: 0, // signed forward speed m/s
  steer: 0,
  crashed: false,
};

/** Module-level selected-car index so sessions can restore it pre-mount. */
export const playerCarSel = { idx: 0 };

// debug/verification aid
(window as unknown as { __player: typeof playerState }).__player = playerState;

const MAX_REVERSE = -7;
const BRAKE = 22;
const DRAG = 0.35;
const ROLL = 2.2;
const CAR_RADIUS = 1.15;

interface CarDef {
  name: string;
  color: string;
  maxSpeed: number; // m/s
  accel: number;
  turnRate: number;
  grip: number;
  body: [number, number, number]; // w, h, l
  cabin: [number, number, number];
  cabinY: number;
  cabinZ: number;
}

export const CAR_DEFS: CarDef[] = [
  {
    name: "Coupe",
    color: "#c22f2f",
    maxSpeed: 26, // ~58 mph
    accel: 11,
    turnRate: 2.4,
    grip: 9.5,
    body: [1.82, 0.62, 4.35],
    cabin: [1.6, 0.5, 2.1],
    cabinY: 1.12,
    cabinZ: 0.25,
  },
  {
    name: "Sedan",
    color: "#93a8bb",
    maxSpeed: 23,
    accel: 8.5,
    turnRate: 2.2,
    grip: 9.5,
    body: [1.84, 0.58, 4.6],
    cabin: [1.62, 0.48, 2.5],
    cabinY: 1.08,
    cabinZ: -0.1,
  },
  {
    name: "Pickup",
    color: "#ded6c2",
    maxSpeed: 20.5,
    accel: 7,
    turnRate: 1.85,
    grip: 8,
    body: [1.92, 0.78, 4.5],
    cabin: [1.72, 0.62, 1.6],
    cabinY: 1.34,
    cabinZ: 0.9,
  },
];

function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
) {
  const abx = bx - ax,
    abz = bz - az;
  const len2 = abx * abx + abz * abz || 1e-9;
  let t = ((px - ax) * abx + (pz - az) * abz) / len2;
  t = Math.max(0, Math.min(1, t));
  return { x: ax + abx * t, z: az + abz * t };
}

function collideWithBuildings(pos: THREE.Vector3, vel: THREE.Vector3): boolean {
  const cell = CITY.gridCell;
  const cx = Math.floor(pos.x / cell);
  const cz = Math.floor(pos.z / cell);
  let hit = false;
  for (let pass = 0; pass < 2; pass++) {
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        const list = CITY.collisionGrid.get(`${gx},${gz}`);
        if (!list) continue;
        for (const b of list) {
          if (resolveCircleVsPolygon(pos, vel, b)) hit = true;
        }
      }
    }
  }
  return hit;
}

function resolveCircleVsPolygon(
  pos: THREE.Vector3,
  vel: THREE.Vector3,
  b: BuildingRaw,
): boolean {
  const fp = b.footprint;
  // quick bbox reject
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const [x, z] of fp) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (
    pos.x < minX - CAR_RADIUS ||
    pos.x > maxX + CAR_RADIUS ||
    pos.z < minZ - CAR_RADIUS ||
    pos.z > maxZ + CAR_RADIUS
  )
    return false;

  let bestD2 = Infinity;
  let bestX = 0,
    bestZ = 0;
  for (let i = 0; i < fp.length; i++) {
    const [ax, az] = fp[i];
    const [bx, bz] = fp[(i + 1) % fp.length];
    const c = closestPointOnSegment(pos.x, pos.z, ax, az, bx, bz);
    const d2 = (pos.x - c.x) ** 2 + (pos.z - c.z) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestX = c.x;
      bestZ = c.z;
    }
  }
  if (bestD2 >= CAR_RADIUS * CAR_RADIUS) return false;

  const d = Math.sqrt(bestD2) || 1e-5;
  let nx = (pos.x - bestX) / d;
  let nz = (pos.z - bestZ) / d;
  if (d < 1e-4) {
    nx = 1;
    nz = 0;
  } // degenerate: inside vertex
  // push out
  pos.x = bestX + nx * CAR_RADIUS;
  pos.z = bestZ + nz * CAR_RADIUS;
  // kill velocity into the wall (slide along it), with a small crash damping
  const vn = vel.x * nx + vel.z * nz;
  if (vn < 0) {
    vel.x -= vn * nx * 1.6;
    vel.z -= vn * nz * 1.6;
    vel.multiplyScalar(0.72);
  }
  return true;
}

// ---- Engine audio (tiny procedural) ----
class EngineAudio {
  ctx: AudioContext | null = null;
  osc: OscillatorNode | null = null;
  gain: GainNode | null = null;
  filter: BiquadFilterNode | null = null;
  noiseBuf: AudioBuffer | null = null;
  skidGain: GainNode | null = null;
  skidFilter: BiquadFilterNode | null = null;

  ensure() {
    if (this.ctx) return;
    try {
      this.ctx = new AudioContext();
      this.osc = this.ctx.createOscillator();
      this.osc.type = "sawtooth";
      this.filter = this.ctx.createBiquadFilter();
      this.filter.type = "lowpass";
      this.filter.frequency.value = 420;
      this.gain = this.ctx.createGain();
      this.gain.gain.value = 0;
      this.osc
        .connect(this.filter)
        .connect(this.gain)
        .connect(this.ctx.destination);
      this.osc.start();

      // tire/skid noise loop
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      src.loop = true;
      this.skidFilter = this.ctx.createBiquadFilter();
      this.skidFilter.type = "bandpass";
      this.skidFilter.frequency.value = 850;
      this.skidFilter.Q.value = 0.8;
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.value = 0;
      src
        .connect(this.skidFilter)
        .connect(this.skidGain)
        .connect(this.ctx.destination);
      src.start();
    } catch {
      /* audio unavailable */
    }
  }

  /** slip 0..1 -> tire squeal loudness */
  updateSkid(slip: number, muted: boolean) {
    if (!this.ctx || !this.skidGain || !this.skidFilter) return;
    const s = THREE.MathUtils.clamp(slip, 0, 1);
    const target = muted ? 0 : s * 0.13;
    this.skidGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.06);
    this.skidFilter.frequency.setTargetAtTime(
      650 + s * 500,
      this.ctx.currentTime,
      0.1,
    );
  }

  /** one-shot collision thud */
  crash() {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 150;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    src.connect(f).connect(g).connect(this.ctx.destination);
    src.start(t);
    src.stop(t + 0.32);
  }

  update(speed: number, muted: boolean) {
    if (!this.ctx || !this.osc || !this.gain) return;
    const s = Math.abs(speed);
    this.osc.frequency.value = 55 + s * 5.2;
    const target = muted ? 0 : Math.min(0.05, 0.015 + s * 0.0012);
    this.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }
}
const engine = new EngineAudio();

// ---- Component ----

export function PlayerCar() {
  const group = useRef<THREE.Group>(null);
  const wheelFL = useRef<THREE.Group>(null);
  const wheelFR = useRef<THREE.Group>(null);
  const keys = useRef<Record<string, boolean>>({});
  const hudTimer = useRef(0);
  const prevCrash = useRef(false);
  const headStrip = useRef<THREE.MeshStandardMaterial>(null);
  const tailStrip = useRef<THREE.MeshStandardMaterial>(null);
  const setSpeedMph = useSim((s) => s.setSpeedMph);
  const [carIdx, setCarIdx] = useState(playerCarSel.idx);
  const def = CAR_DEFS[carIdx];
  const defRef = useRef(def);
  defRef.current = def;

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      keys.current[e.code] = true;
      engine.ensure();
      if (e.code === "KeyM") useSim.getState().toggleMuted();
      if (e.code === "KeyT") dayNight.cycleSpeed();
      if (e.code === "KeyF") useSim.getState().toggleFirstFriday();
      if (e.code === "KeyV") {
        setCarIdx((i) => {
          const next = (i + 1) % CAR_DEFS.length;
          playerCarSel.idx = next;
          useSim.getState().setCarName(CAR_DEFS[next].name);
          return next;
        });
      }
      if (["ArrowUp", "ArrowDown", "Space"].includes(e.code))
        e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      keys.current[e.code] = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  const wheels = useMemo(() => {
    const geo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 14);
    geo.rotateZ(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: "#17181a",
      roughness: 0.85,
    });
    return { geo, mat };
  }, []);

  const headLamps = useMemo(() => {
    const mk = (x: number) => {
      const s = new THREE.SpotLight("#ffeec4", 0, 65, 0.52, 0.6, 1.1);
      s.position.set(x, 0.75, (def.body[2] / 2) * 0.92);
      const t = new THREE.Object3D();
      t.position.set(x * 1.5, 0.1, Math.min(24, def.body[2] * 5));
      s.target = t;
      return { s, t };
    };
    return [mk(-0.55), mk(0.55)];
  }, [def]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const k = keys.current;
    const p = playerState;

    // keyboard + gamepad (left stick steer, RT/LT drive, A handbrake)
    let throttle =
      (k["KeyW"] || k["ArrowUp"] ? 1 : 0) -
      (k["KeyS"] || k["ArrowDown"] ? 1 : 0);
    let steerIn =
      (k["KeyA"] || k["ArrowLeft"] ? 1 : 0) -
      (k["KeyD"] || k["ArrowRight"] ? 1 : 0);
    let handbrake = k["Space"] ? 1 : 0;
    const gp = navigator.getGamepads?.()[0];
    if (gp) {
      const dz = (v: number) => (Math.abs(v) > 0.12 ? v : 0);
      steerIn = THREE.MathUtils.clamp(steerIn - dz(gp.axes[0] ?? 0), -1, 1);
      const rt = gp.buttons[7]?.value ?? 0,
        lt = gp.buttons[6]?.value ?? 0;
      if (rt > 0.05 || lt > 0.05)
        throttle = THREE.MathUtils.clamp(rt - lt, -1, 1);
      if (gp.buttons[0]?.pressed) handbrake = 1;
      if (gp.buttons[3]?.pressed && !k["__padV"]) {
        k["__padV"] = true;
        setCarIdx((i) => {
          const next = (i + 1) % CAR_DEFS.length;
          playerCarSel.idx = next;
          useSim.getState().setCarName(CAR_DEFS[next].name);
          return next;
        });
      } else if (!gp.buttons[3]?.pressed) k["__padV"] = false;
    }

    const def = defRef.current;
    const fwdX = Math.sin(p.heading),
      fwdZ = Math.cos(p.heading);
    const rightX = fwdZ,
      rightZ = -fwdX;

    let vF = p.vel.x * fwdX + p.vel.z * fwdZ;
    let vR = p.vel.x * rightX + p.vel.z * rightZ;

    // longitudinal
    if (throttle > 0)
      vF +=
        def.accel * dt * (1 - Math.min(Math.abs(vF) / def.maxSpeed, 1) * 0.7);
    else if (throttle < 0) vF -= (vF > 0.5 ? BRAKE : def.accel * 0.6) * dt;
    // drag + rolling
    vF -= vF * DRAG * dt;
    vF -= Math.sign(vF) * Math.min(Math.abs(vF), ROLL * dt);
    if (handbrake)
      vF -= Math.sign(vF) * Math.min(Math.abs(vF), BRAKE * 0.7 * dt);
    vF = Math.max(MAX_REVERSE, Math.min(def.maxSpeed, vF));

    // lateral grip (handbrake lets the tail slide)
    const grip = handbrake ? 3.2 : def.grip;
    vR -= vR * Math.min(1, grip * dt);

    // steering: smoothed, speed-sensitive
    const steerTarget =
      steerIn * (0.55 - Math.min(Math.abs(vF) / def.maxSpeed, 1) * 0.32);
    p.steer += (steerTarget - p.steer) * Math.min(1, 10 * dt);
    if (Math.abs(vF) > 0.15) {
      const dirSign = vF >= 0 ? 1 : -1;
      p.heading +=
        p.steer * def.turnRate * dt * dirSign * Math.min(Math.abs(vF) / 4, 1);
    }

    p.vel.set(fwdX * vF + rightX * vR, 0, fwdZ * vF + rightZ * vR);
    p.pos.addScaledVector(p.vel, dt);

    // collisions
    const hit = collideWithBuildings(p.pos, p.vel);
    const crashNow = hit && Math.abs(vF) > 3;
    if (crashNow && !prevCrash.current) engine.crash();
    prevCrash.current = crashNow;
    p.crashed = crashNow;

    // tire squeal from lateral slip (+ handbrake slides)
    const slip = Math.abs(vR) / 7 + (handbrake && Math.abs(vF) > 4 ? 0.35 : 0);
    engine.updateSkid(slip, useSim.getState().muted);

    // night lighting
    const n = dayNight.night;
    if (headStrip.current) headStrip.current.emissiveIntensity = 0.3 + n * 2.6;
    if (tailStrip.current) tailStrip.current.emissiveIntensity = 0.25 + n * 2.0;
    for (const { s } of headLamps) s.intensity = n * 320;

    // world bounds
    const B = CITY.bounds;
    p.pos.x = Math.max(B.minX, Math.min(B.maxX, p.pos.x));
    p.pos.z = Math.max(B.minZ, Math.min(B.maxZ, p.pos.z));

    // elevated decks (the Stack): capture onto ramps, follow the deck
    // surface, hold the Jersey barriers while elevated, fall back to grade
    // when leaving the span sideways
    const dk = deckInfoAt(p.pos.x, p.pos.z, p.pos.y);
    const targetY = dk ? dk.y : 0;
    p.pos.y += THREE.MathUtils.clamp(targetY - p.pos.y, -dt * 22, dt * 16);
    if (dk && dk.y > 2.5 && dk.dist > dk.half - 0.75) {
      const over = dk.dist - (dk.half - 0.75);
      p.pos.x -= dk.nx * over;
      p.pos.z -= dk.nz * over;
      const vn = p.vel.x * dk.nx + p.vel.z * dk.nz;
      if (vn > 0) {
        p.vel.x -= dk.nx * vn;
        p.vel.z -= dk.nz * vn;
        if (vn > 9 && !prevCrash.current) engine.crash();
        p.crashed = p.crashed || vn > 9;
      }
    }

    p.speed = p.vel.x * fwdX + p.vel.z * fwdZ;

    // apply to mesh
    if (group.current) {
      group.current.position.set(p.pos.x, p.pos.y, p.pos.z);
      group.current.rotation.y = p.heading;
      // pitch with the deck slope (sample the surface a car-length ahead)
      let pitch = 0;
      if (dk || p.pos.y > 0.2) {
        const ahead = deckInfoAt(
          p.pos.x + fwdX * 2.4,
          p.pos.z + fwdZ * 2.4,
          p.pos.y,
        );
        pitch =
          Math.atan2((ahead ? ahead.y : 0) - p.pos.y, 2.4) *
          (p.speed >= 0 ? 1 : -1);
      }
      group.current.rotation.x = -THREE.MathUtils.clamp(pitch, -0.3, 0.3);
      const lean = THREE.MathUtils.clamp(
        p.steer * Math.abs(p.speed) * 0.006,
        -0.05,
        0.05,
      );
      group.current.rotation.z = lean;
    }
    const steerVis = p.steer * 0.9;
    if (wheelFL.current) wheelFL.current.rotation.y = steerVis;
    if (wheelFR.current) wheelFR.current.rotation.y = steerVis;

    // HUD + audio at ~7 Hz
    hudTimer.current += dt;
    if (hudTimer.current > 0.14) {
      hudTimer.current = 0;
      setSpeedMph(Math.round(Math.abs(p.speed) * 2.23694));
      engine.update(p.speed, useSim.getState().muted);
    }
  });

  return (
    <group ref={group}>
      {/* body */}
      <mesh position={[0, 0.31 + def.body[1] / 2, 0]} castShadow>
        <boxGeometry args={def.body} />
        <meshStandardMaterial
          color={def.color}
          roughness={0.32}
          metalness={0.55}
        />
      </mesh>
      {/* cabin */}
      <mesh position={[0, def.cabinY, def.cabinZ]} castShadow>
        <boxGeometry args={def.cabin} />
        <meshStandardMaterial
          color="#20262e"
          roughness={0.12}
          metalness={0.7}
        />
      </mesh>
      {/* headlights glow */}
      <mesh position={[0, 0.6, def.body[2] / 2 + 0.015]}>
        <boxGeometry args={[1.5, 0.14, 0.06]} />
        <meshStandardMaterial
          ref={headStrip}
          color="#fff6d8"
          emissive="#fff2c0"
          emissiveIntensity={1.6}
        />
      </mesh>
      {/* taillights */}
      <mesh position={[0, 0.66, -(def.body[2] / 2 + 0.015)]}>
        <boxGeometry args={[1.5, 0.12, 0.06]} />
        <meshStandardMaterial
          ref={tailStrip}
          color="#7a1414"
          emissive="#ff2a2a"
          emissiveIntensity={0.9}
        />
      </mesh>
      {/* real headlight beams (fade in at night) */}
      {headLamps.map(({ s, t }, i) => (
        <group key={i}>
          <primitive object={s} />
          <primitive object={t} />
        </group>
      ))}
      {/* wheels: front (steered) axle at +z = direction of travel */}
      <group ref={wheelFL} position={[-0.82, 0.34, def.body[2] / 2 - 0.82]}>
        <mesh geometry={wheels.geo} material={wheels.mat} castShadow />
      </group>
      <group ref={wheelFR} position={[0.82, 0.34, def.body[2] / 2 - 0.82]}>
        <mesh geometry={wheels.geo} material={wheels.mat} castShadow />
      </group>
      <group position={[-0.82, 0.34, -(def.body[2] / 2 - 0.82)]}>
        <mesh geometry={wheels.geo} material={wheels.mat} castShadow />
      </group>
      <group position={[0.82, 0.34, -(def.body[2] / 2 - 0.82)]}>
        <mesh geometry={wheels.geo} material={wheels.mat} castShadow />
      </group>
    </group>
  );
}
