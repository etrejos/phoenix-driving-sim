import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  spawnOnLane,
  randomLane,
  updateAgent,
  type Agent,
  type Obstacle,
} from "./agent";
import { trafficState } from "./registry";
import { wanted, updateWanted } from "./wanted";
import { CITY, type Lane } from "../world/cityModel";
import { playerState } from "../vehicle/PlayerCar";
import { useSim } from "../state/store";

const UNIT_COUNT = 2;

/** Live emergency-unit state, read by TrafficManager for pull-over behavior. */
export const emergencyUnits: {
  pos: THREE.Vector3;
  heading: number;
  speed: number;
}[] = [];

// debug handle
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__emergency = emergencyUnits;

// ---------------------------------------------------------------- siren audio
class Siren {
  ctx: AudioContext | null = null;
  osc: OscillatorNode | null = null;
  gain: GainNode | null = null;

  ensure() {
    if (this.ctx) return;
    const boot = () => {
      if (this.ctx) return;
      try {
        this.ctx = new AudioContext();
        this.osc = this.ctx.createOscillator();
        this.osc.type = "sawtooth";
        const filter = this.ctx.createBiquadFilter();
        filter.type = "lowpass";
        filter.frequency.value = 2400;
        this.gain = this.ctx.createGain();
        this.gain.gain.value = 0;
        this.osc
          .connect(filter)
          .connect(this.gain)
          .connect(this.ctx.destination);
        this.osc.start();
      } catch {
        /* audio unavailable */
      }
    };
    window.addEventListener("pointerdown", boot, { once: true });
    window.addEventListener("keydown", boot, { once: true });
  }

  /** wail: slow sweep 650→1500 Hz, gain falls off with distance */
  update(t: number, dist: number, muted: boolean) {
    if (!this.ctx || !this.osc || !this.gain) return;
    if (this.ctx.state === "suspended") return;
    const sweep = 0.5 + 0.5 * Math.sin(t * ((Math.PI * 2) / 3.6));
    this.osc.frequency.value = 650 + 850 * sweep;
    const audible = Math.max(0, 1 - dist / 200);
    const target = muted ? 0 : Math.min(0.045, audible * audible * 0.06);
    this.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.15);
  }
}

// ------------------------------------------------------------------- visuals
function buildPoliceCar(): {
  group: THREE.Group;
  red: THREE.MeshStandardMaterial;
  blue: THREE.MeshStandardMaterial;
} {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.78, 0.55, 4.2),
    new THREE.MeshStandardMaterial({
      color: "#f2f2f0",
      roughness: 0.35,
      metalness: 0.4,
    }),
  );
  body.position.y = 0.58;
  body.castShadow = true;
  g.add(body);
  // black hood + trunk (PHX PD two-tone)
  const dark = new THREE.MeshStandardMaterial({
    color: "#15171a",
    roughness: 0.4,
    metalness: 0.5,
  });
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 1.1), dark);
  hood.position.set(0, 0.88, 1.55);
  g.add(hood);
  const trunk = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.9), dark);
  trunk.position.set(0, 0.88, -1.65);
  g.add(trunk);
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.48, 1.9),
    new THREE.MeshStandardMaterial({
      color: "#1b2026",
      roughness: 0.15,
      metalness: 0.6,
    }),
  );
  cabin.position.set(0, 1.05, 0.15);
  g.add(cabin);
  // light bar: red (driver/left) + blue (right), strobed in useFrame
  const red = new THREE.MeshStandardMaterial({
    color: "#3a0a0a",
    emissive: "#ff2222",
    emissiveIntensity: 0.2,
  });
  const blue = new THREE.MeshStandardMaterial({
    color: "#0a0a3a",
    emissive: "#2244ff",
    emissiveIntensity: 0.2,
  });
  const barGeo = new THREE.BoxGeometry(0.5, 0.12, 0.34);
  const barL = new THREE.Mesh(barGeo, red);
  barL.position.set(-0.32, 1.36, 0.15);
  g.add(barL);
  const barR = new THREE.Mesh(barGeo, blue);
  barR.position.set(0.32, 1.36, 0.15);
  g.add(barR);
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({
    color: "#151617",
    roughness: 0.9,
  });
  for (const [wx, wz] of [
    [-0.78, -1.3],
    [0.78, -1.3],
    [-0.78, 1.3],
    [0.78, 1.3],
  ] as const) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, 0.32, wz);
    g.add(w);
  }
  return { group: g, red, blue };
}

/** Chase routing: at each junction take the continuation heading toward the player. */
function pursuitRouter(lane: Lane): Lane | null {
  const cands = CITY.lanesFromNode.get(lane.endNodeId);
  if (!cands || cands.length === 0) return null;
  let best: Lane | null = null,
    bd = Infinity;
  for (const c of cands) {
    if (c.roadId === lane.roadId && c.dir !== lane.dir) continue; // no U-turn
    const p = c.points[Math.min(6, c.points.length - 1)];
    const d = (p.x - playerState.pos.x) ** 2 + (p.z - playerState.pos.z) ** 2;
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best ?? cands[0];
}

interface Unit {
  agent: Agent;
  baseScale: number;
  group: THREE.Group;
  red: THREE.MeshStandardMaterial;
  blue: THREE.MeshStandardMaterial;
  siren: Siren;
  detune: number;
}

export function Emergency() {
  const entities = useMemo<Unit[]>(() => {
    const arr: Unit[] = [];
    for (let i = 0; i < UNIT_COUNT; i++) {
      const agent = spawnOnLane(randomLane(), Math.random(), 0.95 + i * 0.08);
      const { group, red, blue } = buildPoliceCar();
      group.position.copy(agent.pos);
      const siren = new Siren();
      siren.ensure();
      arr.push({
        agent,
        baseScale: agent.maxSpeedScale,
        group,
        red,
        blue,
        siren,
        detune: i * 0.35,
      });
    }
    emergencyUnits.length = arr.length;
    arr.forEach((u, i) => {
      emergencyUnits[i] = {
        pos: u.agent.pos,
        heading: u.agent.heading,
        speed: 0,
      };
    });
    return arr;
  }, []);
  const ref = useRef(entities);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    const list = ref.current;
    const obstacles: Obstacle[] = [
      {
        pos: playerState.pos,
        speed: Math.abs(playerState.speed),
        heading: playerState.heading,
      },
      ...trafficState.cars.map((c) => ({
        pos: new THREE.Vector3(c.x, 0, c.z),
        speed: 0,
        heading: c.h,
      })),
    ];
    const t = clock.elapsedTime;
    const muted = useSim.getState().muted;
    const strobe = Math.floor(t * 7.5) % 2 === 0;

    let nearestUnit = Infinity;
    let anyPursuing = false;
    list.forEach((u, i) => {
      const others = obstacles.filter(
        (o) =>
          o.pos !== u.agent.pos && o.pos.distanceToSquared(u.agent.pos) > 4,
      );
      const ok = updateAgent(u.agent, dt, others, {
        accel: 5,
        brake: 9,
        turnRate: 3.2,
      });
      if (!ok) {
        Object.assign(
          u.agent,
          spawnOnLane(randomLane(), Math.random(), u.agent.maxSpeedScale),
        );
      }
      u.group.position.set(u.agent.pos.x, 0, u.agent.pos.z);
      u.group.rotation.y = u.agent.heading;

      // alternating strobe bar
      u.red.emissiveIntensity = strobe ? 4.2 : 0.15;
      u.blue.emissiveIntensity = strobe ? 0.15 : 4.2;

      const dP = Math.hypot(
        u.agent.pos.x - playerState.pos.x,
        u.agent.pos.z - playerState.pos.z,
      );
      u.siren.update(t + u.detune, dP, muted);

      // pursuit while the player is wanted: engage at range, stay locked on
      if (wanted.level > 0 && (dP < 400 || u.agent.router)) {
        if (!u.agent.router) {
          u.agent.router = pursuitRouter;
          // drop the patrolling waypoint buffer so the chase re-routes now
          u.agent.wps = u.agent.wps.slice(0, u.agent.wpIdx + 8);
        }
        u.agent.maxSpeedScale = 1.35;
      } else if (u.agent.router) {
        delete u.agent.router;
        u.agent.maxSpeedScale = u.baseScale;
      }
      if (u.agent.router) anyPursuing = true;
      // close-in approach: slow down enough to make tight turns
      if (dP < 60) u.agent.speed = Math.min(u.agent.speed, 12);
      nearestUnit = Math.min(nearestUnit, dP);

      const eu = emergencyUnits[i];
      if (eu) {
        eu.pos = u.agent.pos;
        eu.heading = u.agent.heading;
        eu.speed = u.agent.speed;
      }
    });
    updateWanted(dt, nearestUnit, anyPursuing);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__units = list;
  });

  return (
    <group>
      {entities.map((e, i) => (
        <primitive key={i} object={e.group} />
      ))}
    </group>
  );
}
