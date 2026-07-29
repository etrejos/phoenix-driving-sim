import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, type Lane } from "../world/cityModel";
import { spawnOnLane, updateAgent, type Agent, type Obstacle } from "./agent";
import { playerState } from "../vehicle/PlayerCar";

const SCOOTER_COUNT = 6;
const SHIRTS = [
  "#e8e0d0",
  "#4a6fa5",
  "#c0563a",
  "#5a8a5a",
  "#d9c05a",
  "#3a3f4a",
];

// drivable lanes in the downtown core (scooters don't roam the whole grid)
let downtownLanes: Lane[] | null = null;
function randomDowntownLane(): Lane {
  if (!downtownLanes)
    downtownLanes = CITY.lanes.filter(
      (l) => l.drivable && l.points.some((p) => Math.hypot(p.x, p.z) < 380),
    );
  return downtownLanes[Math.floor(Math.random() * downtownLanes.length)];
}

function buildScooter(shirt: string, accent: string): THREE.Group {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({
    color: "#1c1e20",
    roughness: 0.5,
    metalness: 0.6,
  });
  // deck + stem + handlebar
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, 0.62), dark);
  deck.position.y = 0.12;
  g.add(deck);
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 1.0),
    dark,
  );
  stem.position.set(0, 0.6, 0.28); // front = +z (direction of travel)
  stem.rotation.x = -0.12; // slight lean back toward the rider
  g.add(stem);
  const bar = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.03, 0.03),
    new THREE.MeshStandardMaterial({ color: accent, roughness: 0.6 }),
  );
  bar.position.set(0, 1.09, 0.34);
  g.add(bar);
  const wheelGeo = new THREE.CylinderGeometry(0.09, 0.09, 0.05, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const z of [-0.3, 0.3]) {
    const w = new THREE.Mesh(wheelGeo, dark);
    w.position.set(0, 0.09, z);
    g.add(w);
  }
  // standing rider
  const legs = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.13, 0.62, 3, 8),
    new THREE.MeshStandardMaterial({ color: "#2a2d33", roughness: 0.9 }),
  );
  legs.position.set(0, 0.55, -0.06);
  g.add(legs);
  const torso = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.15, 0.45, 3, 8),
    new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.85 }),
  );
  torso.position.set(0, 1.18, -0.02);
  g.add(torso);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.115, 8, 8),
    new THREE.MeshStandardMaterial({ color: "#c9a187", roughness: 0.9 }),
  );
  head.position.set(0, 1.62, 0.0);
  g.add(head);
  return g;
}

interface ScooterEntity {
  agent: Agent;
  group: THREE.Group;
}

export function Scooters() {
  const entities = useMemo<ScooterEntity[]>(() => {
    const arr: ScooterEntity[] = [];
    for (let i = 0; i < SCOOTER_COUNT; i++) {
      const agent = spawnOnLane(
        randomDowntownLane(),
        Math.random(),
        0.36 + Math.random() * 0.12,
      );
      const accent = i % 2 === 0 ? "#84cc16" : "#f97316"; // lime / bird-ish
      const group = buildScooter(SHIRTS[i % SHIRTS.length], accent);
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
        accel: 2.6,
        brake: 6.5,
        turnRate: 3.6,
      });
      if (!ok) {
        Object.assign(
          c.agent,
          spawnOnLane(
            randomDowntownLane(),
            Math.random(),
            c.agent.maxSpeedScale,
          ),
        );
      }
      c.group.position.set(c.agent.pos.x, 0, c.agent.pos.z);
      // subtle carve lean into steering
      const lean = Math.sin(c.agent.wobblePhase * 0.9) * 0.05;
      c.group.rotation.set(0, c.agent.heading, lean);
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
