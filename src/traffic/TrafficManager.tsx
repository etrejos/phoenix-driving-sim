import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  spawnOnLane,
  randomLane,
  updateAgent,
  tryLaneChange,
  type Agent,
  type Obstacle,
} from "./agent";
import { trafficState } from "./registry";
import { CITY, getCityVersion, type Lane } from "../world/cityModel";
import { emergencyUnits } from "./Emergency";
import { playerState } from "../vehicle/PlayerCar";
import { dayNight } from "../world/dayNight";
import { deckInfoAt } from "../world/elevation";

const CAR_COUNT = 40;
const COMMUTER_COUNT = 8;
const CAR_COLORS = [
  "#e8e8e8",
  "#c0c5c9",
  "#22252a",
  "#8c1f28",
  "#1f3f8c",
  "#b8a888",
  "#5a6e5a",
  "#7a3f8c",
  "#d97b29",
];

interface CarEntity {
  agent: Agent;
  group: THREE.Group;
  blinkL: THREE.MeshStandardMaterial;
  blinkR: THREE.MeshStandardMaterial;
  active: boolean;
  truck: boolean;
  bus: boolean;
  /** ambient freeway commuter: lives on motorway/trunk lanes */
  freeway: boolean;
  /** smoothed render elevation (deck capture like the player) */
  y: number;
}

/** Box-truck fleet colors (delivery/freight). */
const TRUCK_COLORS = ["#e8e8e8", "#b8a888", "#8c1f28", "#1f3f8c", "#c0c5c9"];

// Lane pools are rebuilt whenever a new district streams in (cityVersion).
let laneCacheV = -1;
let warehouseLaneCache: Lane[] | null = null;
let busLaneCache: Lane[] | null = null;
let carLaneCache: Lane[] | null = null;
let freewayLaneCache: Lane[] | null = null;
function refreshLaneCaches() {
  if (laneCacheV === getCityVersion()) return;
  laneCacheV = getCityVersion();
  warehouseLaneCache = CITY.lanes.filter(
    (l) => l.drivable && l.points.length > 8 && l.points.some((p) => p.z > 430),
  );
  busLaneCache = CITY.lanes.filter(
    (l) => l.drivable && l.busOnly && l.points.length > 8,
  );
  carLaneCache = CITY.lanes.filter(
    (l) => l.drivable && !l.busOnly && l.points.length > 8,
  );
  freewayLaneCache = CITY.lanes.filter(
    (l) =>
      l.drivable &&
      !l.busOnly &&
      (l.kind === "motorway" || l.kind === "trunk") &&
      l.points.length > 8,
  );
}
/** Drivable lanes touching the warehouse district (z > 430). */
function warehouseLanes() {
  refreshLaneCaches();
  return warehouseLaneCache!.length ? warehouseLaneCache : null;
}
/** Bus-only lanes (Midtown Central Ave curb lanes). */
function busLanes() {
  refreshLaneCaches();
  return busLaneCache!.length ? busLaneCache : null;
}
/** Regular traffic lanes (bus-only lanes excluded). */
function carLanes(): Lane[] {
  refreshLaneCaches();
  return carLaneCache!;
}
/** Freeway lanes (motorway/trunk) for ambient commuters. */
function freewayLanes(): Lane[] | null {
  refreshLaneCaches();
  return freewayLaneCache!.length ? freewayLaneCache : null;
}
function laneFor(truck: boolean, bus = false, freeway = false): Lane {
  if (bus) {
    const bl = busLanes();
    if (bl) return bl[Math.floor(Math.random() * bl.length)];
  }
  const fl = freeway ? freewayLanes() : null;
  if (fl) return fl[Math.floor(Math.random() * fl.length)];
  const wl = truck ? warehouseLanes() : null;
  if (wl) return wl[Math.floor(Math.random() * wl.length)];
  const cl = carLanes();
  return cl.length ? cl[Math.floor(Math.random() * cl.length)] : randomLane();
}

/** traffic density 0..1 for a given hour of day (0-24; Phoenix commute) */
function rushDensity(t: number): number {
  const h = ((t % 24) + 24) % 24;
  if (h < 6) return 0.3;
  if (h < 7) return 0.3 + ((h - 6) / 1) * 0.6;
  if (h < 9.5) return 1;
  if (h < 15.5) return 0.62;
  if (h < 16.5) return 0.62 + ((h - 15.5) / 1) * 0.38;
  if (h < 18.5) return 1;
  if (h < 22) return 1 - ((h - 18.5) / 3.5) * 0.55;
  return 0.45 - ((h - 22) / 2) * 0.15;
}

// shared across all traffic cars; emissiveIntensity is driven by the day/night cycle
const trafficHeadMat = new THREE.MeshStandardMaterial({
  color: "#fff6d8",
  emissive: "#fff2c0",
  emissiveIntensity: 0.3,
});

// --- Fake headlight pools ---------------------------------------------------
// Real spotlights per car are too expensive; a single instanced mesh of
// additive radial-gradient quads thrown ahead of each active car reads as
// headlight throw on the asphalt at night.
const POOL_CAPACITY = 64;
let poolTexture: THREE.CanvasTexture | null = null;
function getPoolTexture(): THREE.CanvasTexture {
  if (poolTexture) return poolTexture;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 128;
  const g = cv.getContext("2d")!;
  // asymmetric: bright end forward (texture +v maps to quad +z/forward),
  // quick fade toward the car so no bright disc sits under the bumper
  const grad = g.createRadialGradient(64, 34, 4, 64, 40, 66);
  grad.addColorStop(0, "rgba(255,238,196,0.5)");
  grad.addColorStop(0.5, "rgba(255,238,196,0.16)");
  grad.addColorStop(1, "rgba(255,238,196,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  // cut the near edge (under the car) to zero
  const fade = g.createLinearGradient(0, 128, 0, 78);
  fade.addColorStop(0, "rgba(0,0,0,1)");
  fade.addColorStop(1, "rgba(0,0,0,0)");
  g.globalCompositeOperation = "destination-out";
  g.fillStyle = fade;
  g.fillRect(0, 0, 128, 128);
  poolTexture = new THREE.CanvasTexture(cv);
  return poolTexture;
}
const _poolM = new THREE.Matrix4();
const _poolQ = new THREE.Quaternion();
const _poolV = new THREE.Vector3();
const _poolS = new THREE.Vector3();
const _poolAxis = new THREE.Vector3(0, 1, 0);
const _poolColor = new THREE.Color();
const trafficTailMat = new THREE.MeshStandardMaterial({
  color: "#5a1010",
  emissive: "#cc1a1a",
  emissiveIntensity: 0.5,
});

interface Blinkers {
  blinkL: THREE.MeshStandardMaterial;
  blinkR: THREE.MeshStandardMaterial;
}

function buildCarGroup(
  color: string,
  geos: {
    body: THREE.BufferGeometry;
    cabin: THREE.BufferGeometry;
    wheel: THREE.BufferGeometry;
  },
  wheelMat: THREE.Material,
  blinkers: Blinkers,
): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.35,
    metalness: 0.5,
  });
  const body = new THREE.Mesh(geos.body, bodyMat);
  body.position.y = 0.58;
  body.castShadow = true;
  g.add(body);
  const cabin = new THREE.Mesh(
    geos.cabin,
    new THREE.MeshStandardMaterial({
      color: "#1b2026",
      roughness: 0.15,
      metalness: 0.6,
    }),
  );
  cabin.position.set(0, 1.05, 0.15);
  g.add(cabin);
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.1, 0.06),
    trafficTailMat,
  );
  tail.position.set(0, 0.62, -2.06);
  g.add(tail);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(1.4, 0.1, 0.06),
    trafficHeadMat,
  );
  head.position.set(0, 0.6, 2.08);
  g.add(head);
  // corner blinkers (amber); emissiveIntensity is pulsed per-car
  const blinkGeo = new THREE.BoxGeometry(0.22, 0.1, 0.06);
  for (const [sx, mat] of [
    [-0.72, blinkers.blinkL],
    [0.72, blinkers.blinkR],
  ] as const) {
    const f = new THREE.Mesh(blinkGeo, mat);
    f.position.set(sx, 0.6, 2.09);
    g.add(f);
    const r = new THREE.Mesh(blinkGeo, mat);
    r.position.set(sx, 0.62, -2.09);
    g.add(r);
  }
  for (const [wx, wz] of [
    [-0.78, -1.3],
    [0.78, -1.3],
    [-0.78, 1.3],
    [0.78, 1.3],
  ] as const) {
    const w = new THREE.Mesh(geos.wheel, wheelMat);
    w.position.set(wx, 0.32, wz);
    g.add(w);
  }
  return g;
}

/** Box freight truck: cargo box + cab, ~6.4 m long. */
function buildTruckGroup(
  color: string,
  wheelMat: THREE.Material,
  blinkers: Blinkers,
): THREE.Group {
  const g = new THREE.Group();
  const box = new THREE.Mesh(
    new THREE.BoxGeometry(2.25, 2.3, 4.8),
    new THREE.MeshStandardMaterial({
      color,
      roughness: 0.55,
      metalness: 0.25,
    }),
  );
  box.position.set(0, 1.55, -0.9);
  box.castShadow = true;
  g.add(box);
  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(2.0, 1.3, 1.9),
    new THREE.MeshStandardMaterial({
      color: "#d8dadd",
      roughness: 0.4,
      metalness: 0.4,
    }),
  );
  cab.position.set(0, 0.95, 2.05);
  cab.castShadow = true;
  g.add(cab);
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.12, 0.06),
    trafficTailMat,
  );
  tail.position.set(0, 0.8, -3.32);
  g.add(tail);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 0.12, 0.06),
    trafficHeadMat,
  );
  head.position.set(0, 0.55, 3.02);
  g.add(head);
  const blinkGeo = new THREE.BoxGeometry(0.24, 0.11, 0.06);
  for (const [sx, mat] of [
    [-0.78, blinkers.blinkL],
    [0.78, blinkers.blinkR],
  ] as const) {
    const f = new THREE.Mesh(blinkGeo, mat);
    f.position.set(sx, 0.55, 3.04);
    g.add(f);
    const r = new THREE.Mesh(blinkGeo, mat);
    r.position.set(sx, 0.8, -3.34);
    g.add(r);
  }
  const wheel = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 10);
  wheel.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [-0.85, 1.95],
    [0.85, 1.95],
    [-0.85, -1.4],
    [0.85, -1.4],
    [-0.85, -2.4],
    [0.85, -2.4],
  ] as const) {
    const w = new THREE.Mesh(wheel, wheelMat);
    w.position.set(wx, 0.36, wz);
    g.add(w);
  }
  return g;
}

/** Valley Metro transit bus: white body, teal skirt, long window band. */
function buildBusGroup(
  wheelMat: THREE.Material,
  blinkers: Blinkers,
): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 2.4, 10.6),
    new THREE.MeshStandardMaterial({
      color: "#e9e9e6",
      roughness: 0.5,
      metalness: 0.2,
    }),
  );
  body.position.set(0, 1.6, -0.3);
  body.castShadow = true;
  g.add(body);
  const skirt = new THREE.Mesh(
    new THREE.BoxGeometry(2.54, 0.5, 10.64),
    new THREE.MeshStandardMaterial({ color: "#0e8fa3", roughness: 0.55 }),
  );
  skirt.position.set(0, 0.62, -0.3);
  g.add(skirt);
  const windows = new THREE.Mesh(
    new THREE.BoxGeometry(2.56, 0.85, 9.6),
    new THREE.MeshStandardMaterial({
      color: "#18222b",
      roughness: 0.12,
      metalness: 0.7,
    }),
  );
  windows.position.set(0, 2.1, -0.5);
  g.add(windows);
  const tail = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 0.12, 0.06),
    trafficTailMat,
  );
  tail.position.set(0, 0.9, -5.62);
  g.add(tail);
  const head = new THREE.Mesh(
    new THREE.BoxGeometry(1.6, 0.12, 0.06),
    trafficHeadMat,
  );
  head.position.set(0, 0.7, 5.02);
  g.add(head);
  const blinkGeo = new THREE.BoxGeometry(0.26, 0.12, 0.06);
  for (const [sx, mat] of [
    [-0.85, blinkers.blinkL],
    [0.85, blinkers.blinkR],
  ] as const) {
    const f = new THREE.Mesh(blinkGeo, mat);
    f.position.set(sx, 0.7, 5.04);
    g.add(f);
    const r = new THREE.Mesh(blinkGeo, mat);
    r.position.set(sx, 0.9, -5.64);
    g.add(r);
  }
  const wheel = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10);
  wheel.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [-1.0, 3.4],
    [1.0, 3.4],
    [-1.0, -3.6],
    [1.0, -3.6],
  ] as const) {
    const w = new THREE.Mesh(wheel, wheelMat);
    w.position.set(wx, 0.42, wz);
    g.add(w);
  }
  return g;
}

export function TrafficManager() {
  const cars = useRef<CarEntity[]>([]);
  const poolsRef = useRef<THREE.InstancedMesh>(null);
  const poolGeo = useMemo(() => {
    const g = new THREE.PlaneGeometry(7, 10);
    g.rotateX(-Math.PI / 2); // lie flat on XZ, +z = forward stretch
    g.translate(0, 0, 3); // pivot at the car nose: quad extends ahead
    return g;
  }, []);
  const poolMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: getPoolTexture(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    [],
  );

  const geos = useMemo(() => {
    const wheel = new THREE.CylinderGeometry(0.32, 0.32, 0.24, 10);
    wheel.rotateZ(Math.PI / 2);
    return {
      body: new THREE.BoxGeometry(1.76, 0.55, 4.15),
      cabin: new THREE.BoxGeometry(1.5, 0.48, 1.9),
      wheel,
    };
  }, []);
  const wheelMat = useMemo(
    () => new THREE.MeshStandardMaterial({ color: "#151617", roughness: 0.9 }),
    [],
  );

  const entities = useMemo(() => {
    const arr: CarEntity[] = [];
    for (let i = 0; i < CAR_COUNT; i++) {
      const lane = randomLane();
      const agent = spawnOnLane(lane);
      const color = CAR_COLORS[i % CAR_COLORS.length];
      const blinkL = new THREE.MeshStandardMaterial({
        color: "#3a2a10",
        emissive: "#ffb020",
        emissiveIntensity: 0,
      });
      const blinkR = blinkL.clone();
      const group = buildCarGroup(color, geos, wheelMat, { blinkL, blinkR });
      group.position.copy(agent.pos);
      group.rotation.y = agent.heading;
      const truck = i % 7 === 3;
      if (truck) {
        const fresh = spawnOnLane(
          laneFor(true),
          Math.random(),
          0.78 + Math.random() * 0.1,
        );
        agent.pos.copy(fresh.pos);
        Object.assign(agent, fresh);
        const tg = buildTruckGroup(
          TRUCK_COLORS[((i / 7) | 0) % TRUCK_COLORS.length],
          wheelMat,
          { blinkL, blinkR },
        );
        tg.position.copy(agent.pos);
        tg.rotation.y = agent.heading;
        agent.laneFilter = (l) => !!l.busOnly;
        arr.push({
          agent,
          group: tg,
          blinkL,
          blinkR,
          active: true,
          truck,
          bus: false,
          freeway: false,
          y: 0,
        });
        continue;
      }
      agent.laneFilter = (l) => !!l.busOnly;
      arr.push({
        agent,
        group,
        blinkL,
        blinkR,
        active: true,
        truck,
        bus: false,
        freeway: false,
        y: 0,
      });
    }
    // Valley Metro buses: restricted to the Midtown Central Ave bus lanes
    for (let b = 0; b < 3; b++) {
      const agent = spawnOnLane(
        laneFor(false, true),
        Math.random(),
        0.68 + Math.random() * 0.06,
      );
      agent.laneFilter = (l) => !l.busOnly; // stay in the bus lanes
      const blinkL = new THREE.MeshStandardMaterial({
        color: "#3a2a10",
        emissive: "#ffb020",
        emissiveIntensity: 0,
      });
      const blinkR = blinkL.clone();
      const group = buildBusGroup(wheelMat, { blinkL, blinkR });
      group.position.copy(agent.pos);
      group.rotation.y = agent.heading;
      arr.push({
        agent,
        group,
        blinkL,
        blinkR,
        active: true,
        truck: false,
        bus: true,
        freeway: false,
        y: 0,
      });
    }
    // Ambient freeway commuters: seat on motorway lanes once the freeways
    // district streams in (inactive + hidden until then).
    for (let f = 0; f < COMMUTER_COUNT; f++) {
      const agent = spawnOnLane(randomLane());
      const blinkL = new THREE.MeshStandardMaterial({
        color: "#3a2a10",
        emissive: "#ffb020",
        emissiveIntensity: 0,
      });
      const blinkR = blinkL.clone();
      const group = buildCarGroup(
        CAR_COLORS[(f + 2) % CAR_COLORS.length],
        geos,
        wheelMat,
        { blinkL, blinkR },
      );
      group.visible = false;
      agent.laneFilter = (l) => !!l.busOnly;
      arr.push({
        agent,
        group,
        blinkL,
        blinkR,
        active: false,
        truck: false,
        bus: false,
        freeway: true,
        y: 0,
      });
    }
    cars.current = arr;
    return arr;
  }, [geos, wheelMat]);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    const list = cars.current;

    // --- rush-hour density: retire/reappear cars only while unseen ---
    const targetActive = Math.max(
      6,
      Math.round(list.length * rushDensity(dayNight.t)),
    );
    list.forEach((c, i) => {
      if (c.bus) return; // buses always run their route
      const dP = Math.hypot(
        c.agent.pos.x - playerState.pos.x,
        c.agent.pos.z - playerState.pos.z,
      );
      if (i >= targetActive && c.active && dP > 110) {
        c.active = false;
        c.group.visible = false;
      } else if (i < targetActive && !c.active) {
        // commuters wait for the freeways district to stream in
        if (c.freeway && !freewayLanes()) return;
        if (dP > 90) {
          let tries = 8;
          do {
            Object.assign(
              c.agent,
              spawnOnLane(
                laneFor(c.truck, c.bus, c.freeway),
                Math.random(),
                c.agent.maxSpeedScale,
              ),
            );
            tries--;
          } while (
            --tries > 0 &&
            Math.hypot(
              c.agent.pos.x - playerState.pos.x,
              c.agent.pos.z - playerState.pos.z,
            ) < 90
          );
          c.active = true;
          c.group.visible = true;
        }
      }
    });

    const active = list.filter((c) => c.active);

    // --- pull over for emergency units approaching from behind/alongside ---
    for (const c of active) {
      for (const u of emergencyUnits) {
        const dx = c.agent.pos.x - u.pos.x,
          dz = c.agent.pos.z - u.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 > 26 * 26) continue;
        const uFwdX = Math.sin(u.heading),
          uFwdZ = Math.cos(u.heading);
        if (dx * uFwdX + dz * uFwdZ > -4)
          c.agent.yieldT = Math.max(c.agent.yieldT, 2.8);
      }
    }

    const obstacles: Obstacle[] = [
      {
        pos: playerState.pos,
        speed: Math.abs(playerState.speed),
        heading: playerState.heading,
      },
      ...emergencyUnits.map((u) => ({
        pos: u.pos,
        speed: u.speed,
        heading: u.heading,
      })),
      ...active.map((c) => ({
        pos: c.agent.pos,
        speed: c.agent.speed,
        heading: c.agent.heading,
      })),
    ];
    const allAgents = active.map((c) => c.agent);
    const obstOffset = 1 + emergencyUnits.length;
    active.forEach((c, i) => {
      const others = obstacles.filter((_, j) => j !== i + obstOffset);
      const ok = updateAgent(c.agent, dt, others, {
        accel: 4.5,
        brake: 9,
        turnRate: 3.2,
      });
      if (!ok) {
        const fresh = spawnOnLane(
          laneFor(c.truck, c.bus, c.freeway),
          Math.random(),
          c.agent.maxSpeedScale,
        );
        Object.assign(c.agent, fresh);
      }
      // occasional lane changes (buses hold the bus lane)
      c.agent.changeT -= dt;
      if (c.agent.changeT <= 0) {
        c.agent.changeT = 8 + Math.random() * 14;
        if (!c.bus) tryLaneChange(c.agent, allAgents);
      }
      // follow elevated deck surfaces (Stack): capture window like the player
      const dk = deckInfoAt(c.agent.pos.x, c.agent.pos.z, c.y);
      const ty = dk ? dk.y : 0;
      c.y += THREE.MathUtils.clamp(ty - c.y, -dt * 20, dt * 14);
      c.group.position.set(c.agent.pos.x, c.y, c.agent.pos.z);
      c.group.rotation.y = c.agent.heading;
    });

    // blinker pulse (~2.4 Hz while signaling)
    const blinkOn = Math.floor(performance.now() / 210) % 2 === 0;
    for (const c of active) {
      c.blinkL.emissiveIntensity = c.agent.signal === 1 && blinkOn ? 2.6 : 0;
      c.blinkR.emissiveIntensity = c.agent.signal === -1 && blinkOn ? 2.6 : 0;
    }

    const n = dayNight.night;
    trafficHeadMat.emissiveIntensity = 0.3 + n * 2.4;
    trafficTailMat.emissiveIntensity = 0.5 + n * 1.7;

    // headlight pools on the asphalt ahead of each active car
    const pools = poolsRef.current;
    if (pools) {
      pools.visible = n > 0.2;
      if (pools.visible) {
        let i = 0;
        for (const c of active) {
          if (i >= POOL_CAPACITY) break;
          const fx = Math.sin(c.agent.heading),
            fz = Math.cos(c.agent.heading);
          const stretch = 0.8 + Math.min(1.2, c.agent.speed * 0.05);
          _poolQ.setFromAxisAngle(_poolAxis, c.agent.heading);
          _poolV.set(
            c.agent.pos.x + fx * (c.bus ? 3.4 : c.truck ? 3.0 : 2.1),
            0.07,
            c.agent.pos.z + fz * (c.bus ? 3.4 : c.truck ? 3.0 : 2.1),
          );
          _poolS.set(1, 1, stretch);
          _poolM.compose(_poolV, _poolQ, _poolS);
          pools.setMatrixAt(i, _poolM);
          // queued cars stack additively at signals — dim stopped pools so a
          // red-light queue doesn't saturate to white
          const dim = c.agent.speed < 1.5 ? 0.4 : 1;
          pools.setColorAt(i, _poolColor.setScalar(dim));
          i++;
        }
        pools.count = i;
        pools.instanceMatrix.needsUpdate = true;
        if (pools.instanceColor) pools.instanceColor.needsUpdate = true;
        poolMat.opacity = 0.15 * n;
      }
    }

    trafficState.cars.length = active.length;
    let leftYielding = 0,
      leftPending = 0;
    active.forEach((c, i) => {
      const dot =
        trafficState.cars[i] ?? (trafficState.cars[i] = { x: 0, z: 0 });
      dot.x = c.agent.pos.x;
      dot.z = c.agent.pos.z;
      dot.h = c.agent.heading;
      if (c.agent.leftTurn) {
        leftPending++;
        if (c.agent.speed < 1.5) leftYielding++;
      }
    });
    trafficState.leftYielding = leftYielding;
    trafficState.leftPending = leftPending;
  });

  return (
    <group>
      {entities.map((e, i) => (
        <primitive key={i} object={e.group} />
      ))}
      <instancedMesh
        ref={poolsRef}
        args={[poolGeo, poolMat, POOL_CAPACITY]}
        frustumCulled={false}
      />
    </group>
  );
}
