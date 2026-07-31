import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  CITY,
  HERITAGE_PLAZA,
  sidewalksFor,
  type Road,
  type Vec2,
} from "../world/cityModel";
import { SIGNALS } from "./signals";
import { playerState } from "../vehicle/PlayerCar";
import { useSim } from "../state/store";

const PED_COUNT = 36;
/** Extra art-walk crowd when First Friday (F) is on. */
const CROWD_COUNT = 90;
/** Museum-plaza event goers (always on at Heritage Square). */
const PLAZA_COUNT = 14;
const SHIRTS = [
  "#e8e0d0",
  "#4a6fa5",
  "#c0563a",
  "#5a8a5a",
  "#8a5a8a",
  "#d9c05a",
  "#3a3f4a",
  "#e88aa0",
];

interface Sidewalks {
  left: Vec2[];
  right: Vec2[];
}
const sidewalkCache = new Map<number, Sidewalks>();
function sidewalks(road: Road): Sidewalks {
  let sw = sidewalkCache.get(road.id);
  if (!sw) {
    sw = sidewalksFor(road);
    sidewalkCache.set(road.id, sw);
  }
  return sw;
}

type Mode = "walk" | "wait" | "cross";

interface Ped {
  pos: THREE.Vector3;
  heading: number;
  speed: number;
  road: Road;
  side: "left" | "right";
  idx: number;
  forward: 1 | -1;
  mode: Mode;
  waitT: number;
  waited: number;
  target: Vec2 | null;
  next: {
    road: Road;
    side: "left" | "right";
    idx: number;
    forward: 1 | -1;
  } | null;
  crossCluster: number | null;
  crossAxis: "NS" | "EW" | null;
  /** jaywalking state */
  jay: boolean;
  jayT: number; // cooldown until next jaywalk opportunity
  jayStartD: number; // crossing distance at jaywalk start
  /** First Friday art-walk crowd member */
  crowd: boolean;
  /** museum-plaza event goer: wanders the plaza disc freely */
  plaza: boolean;
  wanderTarget: { x: number; z: number } | null;
  mingleT: number; // until the next stop-to-look break
  mingleLeft: number; // remaining stand-still time
  bob: number;
  group: THREE.Group;
}

const rnd = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
const walkableRoads = () =>
  CITY.roads.filter(
    (r) =>
      r.kind !== "service" &&
      r.kind !== "motorway" &&
      r.kind !== "trunk" &&
      !r.kind.endsWith("_link") &&
      r.points.length > 1,
  );

// Roosevelt Row roads: anything reaching north of Fillmore; the corridor
// subset hugs Roosevelt St itself (z ~ -809) where the art walk happens.
const DISTRICT_ROADS = CITY.roads.filter(
  (r) =>
    r.kind !== "service" &&
    r.points.length > 1 &&
    r.points.some((p) => p.z < -660),
);
const CORRIDOR_ROADS = DISTRICT_ROADS.filter((r) =>
  r.points.some((p) => Math.abs(p.z + 809) < 170),
);

function bearingAxis(a: Vec2, b: Vec2): "NS" | "EW" {
  const deg =
    ((Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI + 360) % 180;
  return deg < 45 || deg > 135 ? "NS" : "EW";
}

function spawnPed(group: THREE.Group): Ped {
  const road = rnd(walkableRoads());
  const side: "left" | "right" = Math.random() < 0.5 ? "left" : "right";
  const sw = sidewalks(road)[side];
  const idx = Math.floor(Math.random() * Math.max(1, sw.length - 2));
  const p = sw[idx] ?? road.points[0];
  return {
    pos: new THREE.Vector3(p.x, 0, p.z),
    heading: Math.random() * Math.PI * 2,
    speed: 1.15 + Math.random() * 0.55,
    road,
    side,
    idx,
    forward: Math.random() < 0.5 ? 1 : -1,
    mode: "walk",
    waitT: 0,
    waited: 0,
    target: null,
    next: null,
    crossCluster: null,
    crossAxis: null,
    jay: false,
    jayT: 6 + Math.random() * 30,
    jayStartD: 0,
    crowd: false,
    plaza: false,
    wanderTarget: null,
    mingleT: 0,
    mingleLeft: 0,
    bob: Math.random() * 10,
    group,
  };
}

/** Art-walk stroller: Roosevelt Row sidewalks, slow, lingers to look. */
function spawnCrowdPed(group: THREE.Group): Ped {
  const pool =
    Math.random() < 0.7 && CORRIDOR_ROADS.length
      ? CORRIDOR_ROADS
      : DISTRICT_ROADS;
  const road = rnd(pool.length ? pool : walkableRoads());
  const side: "left" | "right" = Math.random() < 0.5 ? "left" : "right";
  const sw = sidewalks(road)[side];
  const idx = Math.floor(Math.random() * Math.max(1, sw.length - 2));
  const p = sw[idx] ?? road.points[0];
  return {
    pos: new THREE.Vector3(p.x, 0, p.z),
    heading: Math.random() * Math.PI * 2,
    speed: 0.6 + Math.random() * 0.45,
    road,
    side,
    idx,
    forward: Math.random() < 0.5 ? 1 : -1,
    mode: "walk",
    waitT: 0,
    waited: 0,
    target: null,
    next: null,
    crossCluster: null,
    crossAxis: null,
    jay: false,
    jayT: Infinity,
    jayStartD: 0,
    crowd: true,
    plaza: false,
    wanderTarget: null,
    mingleT: 2 + Math.random() * 8,
    mingleLeft: 0,
    bob: Math.random() * 10,
    group,
  };
}

/** Museum-plaza event goer: wanders the Heritage Square plaza disc. */
function spawnPlazaPed(group: THREE.Group): Ped {
  const a = Math.random() * Math.PI * 2;
  const r = 3 + Math.random() * 25;
  return {
    pos: new THREE.Vector3(
      HERITAGE_PLAZA.x + Math.cos(a) * r,
      0,
      HERITAGE_PLAZA.z + Math.sin(a) * r * 0.7,
    ),
    heading: Math.random() * Math.PI * 2,
    speed: 0.5 + Math.random() * 0.45,
    road: walkableRoads()[0],
    side: "left",
    idx: 0,
    forward: 1,
    mode: "walk",
    waitT: 0,
    waited: 0,
    target: null,
    next: null,
    crossCluster: null,
    crossAxis: null,
    jay: false,
    jayT: Infinity,
    jayStartD: 0,
    crowd: true,
    plaza: true,
    wanderTarget: null,
    mingleT: 2 + Math.random() * 9,
    mingleLeft: 0,
    bob: Math.random() * 10,
    group,
  };
}

/** Plaza event behavior: wander to a point, linger, wander on. */
function updatePlazaPed(p: Ped, dt: number) {
  p.bob += dt * 6;
  let moving = false;
  p.mingleT -= dt;
  if (p.mingleT <= 0) {
    p.mingleT = 6 + Math.random() * 16;
    p.mingleLeft = 2.5 + Math.random() * 10;
  }
  if (p.mingleLeft > 0) {
    p.mingleLeft -= dt;
  } else {
    if (!p.wanderTarget) {
      const a = Math.random() * Math.PI * 2;
      const r = 3 + Math.random() * 25;
      p.wanderTarget = {
        x: HERITAGE_PLAZA.x + Math.cos(a) * r,
        z: HERITAGE_PLAZA.z + Math.sin(a) * r * 0.7,
      };
    }
    const dx = p.wanderTarget.x - p.pos.x,
      dz = p.wanderTarget.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.8) {
      p.wanderTarget = null;
    } else {
      p.heading = Math.atan2(dx, dz);
      p.pos.x += (dx / d) * Math.min(p.speed * dt, d);
      p.pos.z += (dz / d) * Math.min(p.speed * dt, d);
      moving = true;
    }
  }
  p.group.position.set(
    p.pos.x,
    moving ? Math.abs(Math.sin(p.bob)) * 0.045 : 0,
    p.pos.z,
  );
  p.group.rotation.y = p.heading;
}

/** Decide what to do when the ped reaches the end of its sidewalk segment. */
function planNext(p: Ped) {
  const sw = sidewalks(p.road)[p.side];
  const endIdx = p.forward === 1 ? sw.length - 1 : 0;
  const end = sw[endIdx];
  if (!end) {
    Object.assign(p, respawnKeep(p));
    return;
  }

  // nearest junction to this sidewalk end
  let junction = null as (typeof CITY.junctions)[number] | null;
  let bestD = 26;
  for (const j of CITY.junctions) {
    const d = Math.hypot(j.x - end.x, j.z - end.z);
    if (d < bestD) {
      bestD = d;
      junction = j;
    }
  }
  if (!junction) {
    p.forward = p.forward === 1 ? -1 : 1;
    return;
  }

  const roadsHere = CITY.roadsAtNode.get(junction.nodeId) ?? [p.road];
  interface Opt {
    road: Road;
    side: "left" | "right";
    idx: number;
    forward: 1 | -1;
    start: Vec2;
    cost: number;
  }
  const opts: Opt[] = [];
  for (const r of roadsHere) {
    for (const sd of ["left", "right"] as const) {
      const pts = sidewalks(r)[sd];
      if (pts.length < 2) continue;
      for (const [i, f] of [
        [0, 1],
        [pts.length - 1, -1],
      ] as const) {
        const s = pts[i];
        const d = Math.hypot(s.x - end.x, s.z - end.z);
        if (d < 30)
          opts.push({
            road: r,
            side: sd,
            idx: i,
            forward: f as 1 | -1,
            start: s,
            cost: d + Math.random() * 8,
          });
      }
    }
  }
  // exclude simply walking back
  const viable = opts.filter(
    (o) =>
      !(
        o.road.id === p.road.id &&
        o.side === p.side &&
        Math.abs(o.idx - endIdx) <= 1
      ),
  );
  if (!viable.length) {
    p.forward = p.forward === 1 ? -1 : 1;
    return;
  }
  viable.sort((a, b) => a.cost - b.cost);
  const choice = viable[Math.floor(Math.random() * Math.min(2, viable.length))];

  p.next = {
    road: choice.road,
    side: choice.side,
    idx: choice.idx,
    forward: choice.forward,
  };
  p.target = choice.start;

  const hopDist = Math.hypot(choice.start.x - end.x, choice.start.z - end.z);
  if (hopDist < 7) {
    // short hop around the corner — just keep walking
    p.mode = "cross"; // reuse straight-line move, no signal needed
    p.crossCluster = null;
    return;
  }

  // crossing the street: figure out the axis of the road we stand beside
  const rp = p.road.points;
  const near = Math.min(rp.length - 1, Math.max(1, rp.length - 2));
  p.crossAxis = bearingAxis(rp[near - 1], rp[near]);
  let cluster = null as null | number;
  let cd = 28;
  for (const c of CITY.clusters) {
    const d = Math.hypot(c.x - end.x, c.z - end.z);
    if (d < cd) {
      cd = d;
      cluster = c.id;
    }
  }
  p.crossCluster = cluster;
  p.mode = "wait";
  p.waited = 0;
  p.waitT = 1 + Math.random() * 2.5;
}

function respawnKeep(p: Ped) {
  const s = spawnPed(p.group);
  return { ...s, group: p.group };
}

function buildPed(shirt: string): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.17, 0.72, 3, 8),
    new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.9 }),
  );
  body.position.y = 0.98;
  body.castShadow = true;
  g.add(body);
  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 8, 8),
    new THREE.MeshStandardMaterial({ color: "#c9a187", roughness: 0.9 }),
  );
  head.position.y = 1.62;
  g.add(head);
  return g;
}

function updatePed(p: Ped, dt: number) {
  p.bob += dt * (p.mode === "walk" || p.mode === "cross" ? 8 : 2);
  let moving = false;

  if (p.mode === "walk") {
    // occasionally decide to jaywalk mid-block (art-walk crowd stays put)
    if (!p.crowd) {
      p.jayT -= dt;
      if (p.jayT <= 0) {
        p.jayT = 22 + Math.random() * 45;
        let nearJunction = false;
        for (const j of CITY.junctions) {
          if (Math.hypot(j.x - p.pos.x, j.z - p.pos.z) < 42) {
            nearJunction = true;
            break;
          }
        }
        if (!nearJunction && Math.random() < 0.7) {
          const other = p.side === "left" ? "right" : "left";
          const osw = sidewalks(p.road)[other];
          const ti = Math.min(p.idx, osw.length - 1);
          const t = osw[ti];
          if (t) {
            p.target = t;
            p.next = {
              road: p.road,
              side: other,
              idx: ti,
              forward: p.forward,
            };
            p.jay = true;
            p.jayStartD = Math.hypot(t.x - p.pos.x, t.z - p.pos.z);
            p.crossCluster = null;
            p.crossAxis = null;
            p.mode = "cross";
            return;
          }
        }
      }
    }
    // crowd members pause to look at the art every so often
    if (p.crowd) {
      p.mingleT -= dt;
      if (p.mingleT <= 0) {
        p.mingleT = 8 + Math.random() * 18;
        p.mingleLeft = 3 + Math.random() * 11;
      }
      if (p.mingleLeft > 0) {
        p.mingleLeft -= dt;
      } else {
        const sw = sidewalks(p.road)[p.side];
        const targetIdx = p.idx + p.forward;
        if (targetIdx < 0 || targetIdx >= sw.length) {
          planNext(p);
        } else {
          const t = sw[targetIdx];
          if (t) {
            const dx = t.x - p.pos.x,
              dz = t.z - p.pos.z;
            const d = Math.hypot(dx, dz) || 1;
            p.heading = Math.atan2(dx, dz);
            p.pos.x += (dx / d) * Math.min(p.speed * dt, d);
            p.pos.z += (dz / d) * Math.min(p.speed * dt, d);
            if (d < 0.6) p.idx = targetIdx;
            moving = true;
          }
        }
      }
    } else {
      const sw = sidewalks(p.road)[p.side];
      const targetIdx = p.idx + p.forward;
      if (targetIdx < 0 || targetIdx >= sw.length) {
        planNext(p);
      } else {
        const t = sw[targetIdx];
        if (t) {
          const dx = t.x - p.pos.x,
            dz = t.z - p.pos.z;
          const d = Math.hypot(dx, dz) || 1;
          p.heading = Math.atan2(dx, dz);
          p.pos.x += (dx / d) * Math.min(p.speed * dt, d);
          p.pos.z += (dz / d) * Math.min(p.speed * dt, d);
          if (d < 0.6) p.idx = targetIdx;
          moving = true;
        }
      }
    }
  } else if (p.mode === "wait") {
    p.waited += dt;
    let go = p.waited > 24; // deadlock guard
    if (p.crossCluster !== null && p.crossAxis) {
      if (SIGNALS.walk(p.crossCluster, p.crossAxis) && p.waited > 0.6)
        go = true;
    } else if (p.waited > p.waitT) go = true;
    if (go) p.mode = "cross";
  } else if (p.mode === "cross" && p.target) {
    const dx = p.target.x - p.pos.x,
      dz = p.target.z - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.8) {
      if (p.next) {
        p.road = p.next.road;
        p.side = p.next.side;
        p.idx = p.next.idx;
        p.forward = p.next.forward;
      }
      p.mode = "walk";
      p.target = null;
      p.next = null;
      p.jay = false;
    } else {
      let hurry =
        p.crossCluster !== null &&
        p.crossAxis &&
        !SIGNALS.walk(p.crossCluster, p.crossAxis)
          ? 1.7
          : 1;
      // jaywalker near-miss reaction to the player car
      if (p.jay) {
        const px = playerState.pos.x - p.pos.x,
          pz = playerState.pos.z - p.pos.z;
        const pd = Math.hypot(px, pz) || 1;
        const pFwdX = Math.sin(playerState.heading),
          pFwdZ = Math.cos(playerState.heading);
        const closing =
          pd < 12 &&
          Math.abs(playerState.speed) > 4 &&
          (px * pFwdX + pz * pFwdZ) / pd > 0.4;
        if (closing) {
          if (d > p.jayStartD * 0.5) {
            // not yet halfway: hesitate and let the car pass
            p.group.position.set(p.pos.x, 0, p.pos.z);
            p.group.rotation.y = Math.atan2(px, pz); // face the car
            return;
          }
          hurry = 2.4; // past halfway: dash across
        }
      }
      p.heading = Math.atan2(dx, dz);
      p.pos.x += (dx / d) * Math.min(p.speed * hurry * dt, d);
      p.pos.z += (dz / d) * Math.min(p.speed * hurry * dt, d);
      moving = true;
    }
  } else {
    Object.assign(
      p,
      p.crowd ? { ...spawnCrowdPed(p.group), group: p.group } : respawnKeep(p),
    );
  }

  p.group.position.set(
    p.pos.x,
    moving ? Math.abs(Math.sin(p.bob)) * 0.045 : 0,
    p.pos.z,
  );
  p.group.rotation.y = p.heading;
}

export function Pedestrians() {
  const entities = useMemo(() => {
    const arr: Ped[] = [];
    for (let i = 0; i < PED_COUNT; i++) {
      const group = buildPed(SHIRTS[i % SHIRTS.length]);
      const ped = spawnPed(group);
      group.position.copy(ped.pos);
      arr.push(ped);
    }
    return arr;
  }, []);
  const crowd = useMemo(() => {
    const arr: Ped[] = [];
    for (let i = 0; i < CROWD_COUNT; i++) {
      const group = buildPed(SHIRTS[(i + 3) % SHIRTS.length]);
      group.visible = false;
      arr.push(spawnCrowdPed(group));
    }
    return arr;
  }, []);
  const plaza = useMemo(() => {
    const arr: Ped[] = [];
    for (let i = 0; i < PLAZA_COUNT; i++) {
      const group = buildPed(SHIRTS[(i + 5) % SHIRTS.length]);
      const ped = spawnPlazaPed(group);
      group.position.copy(ped.pos);
      arr.push(ped);
    }
    return arr;
  }, []);
  const fridayOn = useRef(false);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    const on = useSim.getState().firstFriday;
    if (on !== fridayOn.current) {
      fridayOn.current = on;
      for (const c of crowd) {
        c.group.visible = on;
        if (on) Object.assign(c, spawnCrowdPed(c.group));
      }
    }
    for (const p of entities) updatePed(p, dt);
    if (fridayOn.current) for (const p of crowd) updatePed(p, dt);
    for (const p of plaza) updatePlazaPed(p, dt);
  });

  return (
    <group>
      {entities.map((e, i) => (
        <primitive key={i} object={e.group} />
      ))}
      {crowd.map((e, i) => (
        <primitive key={`c${i}`} object={e.group} />
      ))}
      {plaza.map((e, i) => (
        <primitive key={`p${i}`} object={e.group} />
      ))}
    </group>
  );
}
