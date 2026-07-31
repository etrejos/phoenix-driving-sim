import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { spawnOnLane, updateAgent, type Agent, type Obstacle } from "./agent";
import {
  CITY,
  getCityVersion,
  useCityVersion,
  type Lane,
} from "../world/cityModel";
import { playerState } from "../vehicle/PlayerCar";

// Old Town Scottsdale core (around Main St & Scottsdale Rd)
const CORE = { x0: 13300, x1: 14600, z0: -5050, z1: -4300 };
const CART_COUNT = 7;
const COLORS = ["#f2f2f2", "#d94f3d", "#3d7ad9", "#e8c33f", "#43a047"];

let coreLanes: Lane[] | null = null;
let coreLanesV = -1;
function lanesInCore(): Lane[] {
  if (coreLanes && coreLanesV === getCityVersion()) return coreLanes;
  coreLanesV = getCityVersion();
  coreLanes = CITY.lanes.filter((l) => {
    if (!l.drivable || l.busOnly) return false;
    const p = l.points[0];
    return p.x > CORE.x0 && p.x < CORE.x1 && p.z > CORE.z0 && p.z < CORE.z1;
  });
  return coreLanes;
}
function randomCoreLane(): Lane | null {
  const ls = lanesInCore();
  if (!ls.length) return null;
  return ls[Math.floor(Math.random() * ls.length)];
}

function buildCart(color: string): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.5,
    metalness: 0.2,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: "#24282c",
    roughness: 0.8,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.5, 1.9), bodyMat);
  body.position.y = 0.55;
  body.castShadow = true;
  g.add(body);
  // bench seat
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.35, 0.5), darkMat);
  seat.position.set(0, 0.85, -0.25);
  g.add(seat);
  // canopy on posts
  const canopy = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 0.07, 1.5),
    new THREE.MeshStandardMaterial({ color: "#f5f1e6", roughness: 0.7 }),
  );
  canopy.position.y = 1.75;
  canopy.castShadow = true;
  g.add(canopy);
  for (const [px, pz] of [
    [-0.5, -0.6],
    [0.5, -0.6],
    [-0.5, 0.65],
    [0.5, 0.65],
  ]) {
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.03, 0.85, 6),
      darkMat,
    );
    post.position.set(px, 1.32, pz);
    g.add(post);
  }
  // wheels
  const wheelGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.12, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [-0.55, 0.62],
    [0.55, 0.62],
    [-0.55, -0.62],
    [0.55, -0.62],
  ]) {
    const w = new THREE.Mesh(wheelGeo, darkMat);
    w.position.set(wx, 0.19, wz);
    g.add(w);
  }
  return g;
}

interface CartEntity {
  agent: Agent;
  group: THREE.Group;
}

/** Golf carts puttering around the Old Town pedestrian district. */
export function GolfCarts() {
  const cv = useCityVersion();
  const ref = useRef<CartEntity[]>([]);
  // Spawn once Old Town lanes exist (the district streams in after mount);
  // keep the same entities afterwards.
  const entities = useMemo<CartEntity[]>(() => {
    void cv;
    if (ref.current.length || !lanesInCore().length) return ref.current;
    const arr: CartEntity[] = [];
    for (let i = 0; i < CART_COUNT; i++) {
      const lane = randomCoreLane();
      if (!lane) break;
      const agent = spawnOnLane(
        lane,
        Math.random(),
        0.5 + Math.random() * 0.25, // ~25 mph roads -> ~12-16 mph putter
      );
      const group = buildCart(COLORS[i % COLORS.length]);
      group.position.copy(agent.pos);
      arr.push({ agent, group });
    }
    ref.current = arr;
    return arr;
  }, [cv]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    const list = ref.current;
    const obstacles: Obstacle[] = [
      {
        pos: playerState.pos,
        speed: Math.abs(playerState.speed),
        heading: playerState.heading,
      },
      ...list.map((c) => ({
        pos: c.agent.pos,
        speed: c.agent.speed,
        heading: c.agent.heading,
      })),
    ];
    list.forEach((c, i) => {
      const others = obstacles.filter((_, j) => j !== i + 1);
      const ok = updateAgent(c.agent, dt, others, {
        accel: 2.4,
        brake: 5,
        turnRate: 3.4,
      });
      if (!ok || Math.random() < dt / 120) {
        const lane = randomCoreLane();
        if (!lane) return;
        const fresh = spawnOnLane(lane, Math.random(), c.agent.maxSpeedScale);
        Object.assign(c.agent, fresh);
      }
      c.group.position.copy(c.agent.pos);
      c.group.rotation.y = c.agent.heading;
    });
  });

  return (
    <group>
      {entities.map((e, i) => (
        <primitive key={i} object={e.group} />
      ))}
    </group>
  );
}
