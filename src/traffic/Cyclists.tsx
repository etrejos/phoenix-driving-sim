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
import { playerState } from "../vehicle/PlayerCar";

const BIKE_COUNT = 8;

// debug handle
const bikeDots: { x: number; z: number }[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__bikes = bikeDots;
const JERSEYS = [
  "#ff6b35",
  "#2a9d8f",
  "#e9c46a",
  "#4361ee",
  "#ef476f",
  "#8ac926",
];

function buildBike(jersey: string): THREE.Group {
  const g = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({
    color: "#222629",
    roughness: 0.4,
    metalness: 0.7,
  });
  const wheelGeo = new THREE.TorusGeometry(0.33, 0.03, 6, 16);
  wheelGeo.rotateY(Math.PI / 2); // ring plane must contain the travel axis (+z)
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.06, 1.1),
    frameMat,
  );
  frame.position.y = 0.5;
  g.add(frame);
  const w1 = new THREE.Mesh(wheelGeo, frameMat);
  w1.position.set(0, 0.33, -0.55);
  g.add(w1);
  const w2 = new THREE.Mesh(wheelGeo, frameMat);
  w2.position.set(0, 0.33, 0.55);
  g.add(w2);
  // handlebar at the front (+z)
  const bars = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.04, 0.04), frameMat);
  bars.position.set(0, 0.95, 0.5);
  g.add(bars);
  const post = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 0.5),
    frameMat,
  );
  post.position.set(0, 0.72, 0.5);
  post.rotation.x = 0.25;
  g.add(post);
  // rider
  const torso = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.16, 0.5, 3, 8),
    new THREE.MeshStandardMaterial({ color: jersey, roughness: 0.8 }),
  );
  torso.position.set(0, 1.15, 0.05);
  torso.rotation.x = 0.45;
  g.add(torso);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 8, 8),
    new THREE.MeshStandardMaterial({ color: "#c9a187", roughness: 0.9 }),
  );
  head.position.set(0, 1.62, 0.34); // clear of the torso top, over the bars
  g.add(head);
  return g;
}

interface BikeEntity {
  agent: Agent;
  group: THREE.Group;
}

export function Cyclists() {
  const entities = useMemo<BikeEntity[]>(() => {
    const arr: BikeEntity[] = [];
    for (let i = 0; i < BIKE_COUNT; i++) {
      const agent = spawnOnLane(
        randomLane(),
        Math.random(),
        0.32 + Math.random() * 0.1,
      );
      const group = buildBike(JERSEYS[i % JERSEYS.length]);
      group.position.copy(agent.pos);
      arr.push({ agent, group });
    }
    return arr;
  }, []);
  const ref = useRef(entities);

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
        accel: 2.2,
        brake: 6,
        turnRate: 3.8,
      });
      if (!ok) {
        const fresh = spawnOnLane(
          randomLane(),
          Math.random(),
          c.agent.maxSpeedScale,
        );
        Object.assign(c.agent, fresh);
      }
      bikeDots[i] = { x: c.agent.pos.x, z: c.agent.pos.z };
      // visual wobble (bike-lane sway)
      const sway = Math.sin(c.agent.wobblePhase * 1.4) * 0.28;
      const rx = Math.cos(c.agent.heading),
        rz = -Math.sin(c.agent.heading);
      c.group.position.set(
        c.agent.pos.x + rx * sway,
        0,
        c.agent.pos.z + rz * sway,
      );
      c.group.rotation.y =
        c.agent.heading + Math.sin(c.agent.wobblePhase * 1.4 + 1) * 0.06;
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
