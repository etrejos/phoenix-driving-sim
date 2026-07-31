import * as THREE from "three";
import {
  CITY,
  getCityVersion,
  nextLane,
  type Lane,
  type LaneEvent,
  type Vec2,
} from "../world/cityModel";
import { SIGNALS } from "./signals";

export interface Agent {
  pos: THREE.Vector3;
  heading: number;
  speed: number;
  maxSpeedScale: number;
  lane: Lane;
  wps: Vec2[];
  wpIdx: number;
  events: LaneEvent[];
  wobblePhase: number;
  /** current lateral offset from the lane centerline (m); + = left */
  lat: number;
  latTarget: number;
  /** active blinker: +1 left, -1 right, 0 off */
  signal: -1 | 0 | 1;
  signalT: number;
  changeT: number;
  /** >0 while yielding to an emergency vehicle (pull right + slow) */
  yieldT: number;
  /** pending left turn: hold at this junction point until clear (or green arrow) */
  leftTurn: { x: number; z: number; clusterId: number } | null;
  /** override lane-continuation choice (e.g. police pursuit); default nextLane */
  router?: (lane: Lane) => Lane | null;
  /** demote matching lanes in routing/lane changes (e.g. bus-only lanes) */
  laneFilter?: (lane: Lane) => boolean;
}

// Lane caches refresh as districts stream in (cityVersion bumps).
let laneCachesV = -1;
let drivableCache: Lane[] | null = null;
let lanesByRoadDir: Map<string, Lane[]> | null = null;
function refreshLaneCaches() {
  if (laneCachesV === getCityVersion()) return;
  laneCachesV = getCityVersion();
  drivableCache = CITY.lanes.filter((l) => l.drivable && l.points.length > 8);
  lanesByRoadDir = new Map();
  for (const l of CITY.lanes) {
    if (!l.drivable) continue;
    const k = `${l.roadId}:${l.dir}`;
    const arr = lanesByRoadDir.get(k) ?? [];
    arr.push(l);
    lanesByRoadDir.set(k, arr);
  }
  for (const arr of lanesByRoadDir.values())
    arr.sort((x, y) => x.laneIndex - y.laneIndex);
}

export function drivableLanes(): Lane[] {
  refreshLaneCaches();
  return drivableCache!;
}

export function randomLane(): Lane {
  const ls = drivableLanes();
  return ls[Math.floor(Math.random() * ls.length)];
}

export function spawnOnLane(
  lane: Lane,
  along = Math.random(),
  scale?: number,
): Agent {
  const maxIdx = lane.points.length - 4;
  const idx = Math.max(0, Math.floor(along * maxIdx));
  const start = lane.points[idx];
  const nxt = lane.points[Math.min(idx + 1, lane.points.length - 1)];
  return {
    pos: new THREE.Vector3(start.x, 0, start.z),
    heading: Math.atan2(nxt.x - start.x, nxt.z - start.z),
    speed: 0,
    maxSpeedScale: scale ?? 0.85 + Math.random() * 0.25,
    lane,
    wps: lane.points.slice(idx),
    wpIdx: 1,
    events: lane.events.slice(),
    wobblePhase: Math.random() * 10,
    lat: 0,
    latTarget: 0,
    signal: 0,
    signalT: 0,
    changeT: 3 + Math.random() * 8,
    yieldT: 0,
    leftTurn: null,
  };
}

export interface Obstacle {
  pos: THREE.Vector3;
  speed: number;
  /** travel heading; used for oncoming detection (left-turn yields) */
  heading?: number;
}

// --- lane changes ---

function laneGroup(lane: Lane): Lane[] {
  refreshLaneCaches();
  return lanesByRoadDir!.get(`${lane.roadId}:${lane.dir}`) ?? [];
}

/**
 * Occasionally drift one lane over (shift the lateral offset toward an
 * adjacent lane) if that lane exists and the target band is clear.
 */
export function tryLaneChange(
  a: Agent,
  all: Agent[],
  rand: () => number = Math.random,
): boolean {
  if (a.latTarget !== 0 || a.speed < 6) return false;
  if (a.wpIdx > a.wps.length - 14) return false; // junction ahead
  const group = laneGroup(a.lane);
  if (group.length < 2) return false;
  const i = group.indexOf(a.lane);
  let options: Lane[] = [];
  if (i > 0) options.push(group[i - 1]);
  if (i < group.length - 1) options.push(group[i + 1]);
  if (a.laneFilter) options = options.filter((o) => !a.laneFilter!(o));
  if (!options.length) return false;
  const target = options[Math.floor(rand() * options.length)];

  // actual lateral direction of the adjacent lane, measured at the lookahead
  const probe = a.wps[Math.min(a.wpIdx + 2, a.wps.length - 1)];
  const probeNext = a.wps[Math.min(a.wpIdx + 3, a.wps.length - 1)];
  const pdx = probeNext.x - probe.x,
    pdz = probeNext.z - probe.z;
  const plen = Math.hypot(pdx, pdz) || 1;
  let best = target.points[0],
    bd = Infinity;
  for (const q of target.points) {
    const d2 = (q.x - probe.x) ** 2 + (q.z - probe.z) ** 2;
    if (d2 < bd) {
      bd = d2;
      best = q;
    }
  }
  // left-normal coordinate of the adjacent lane relative to ours
  const latOff =
    (best.x - probe.x) * (pdz / plen) + (best.z - probe.z) * (-pdx / plen);
  if (Math.abs(latOff) < 1.2) return false; // lanes overlap; nothing to gain
  const delta = Math.sign(latOff) * 3.2;

  // clearance in the target band
  const fwdX = Math.sin(a.heading),
    fwdZ = Math.cos(a.heading);
  const rightX = fwdZ,
    rightZ = -fwdX;
  for (const o of all) {
    if (o === a) continue;
    const rx = o.pos.x - a.pos.x,
      rz = o.pos.z - a.pos.z;
    const f = rx * fwdX + rz * fwdZ;
    if (f < -10 || f > 16) continue;
    const l = rx * rightX + rz * rightZ;
    if (Math.abs(l - delta) < 2.0) return false;
  }

  a.latTarget = delta;
  a.signal = delta > 0 ? 1 : -1;
  a.signalT = 4.6;
  return true;
}

const lerpAngle = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

/**
 * Advance one path-following agent: signal obedience, lead-vehicle following,
 * pure-pursuit steering, lane continuation. Returns false if it needs a respawn.
 */
export function updateAgent(
  a: Agent,
  dt: number,
  others: Obstacle[],
  opts: { accel: number; brake: number; turnRate: number },
): boolean {
  const fwdX = Math.sin(a.heading),
    fwdZ = Math.cos(a.heading);

  // --- advance waypoints ---
  while (a.wpIdx < a.wps.length) {
    const wp = a.wps[a.wpIdx];
    const dx = wp.x - a.pos.x,
      dz = wp.z - a.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 2.3 * 2.3) a.wpIdx++;
    // already behind us and close: we blew past it, don't circle back
    else if (dx * fwdX + dz * fwdZ < -1 && d2 < 64) a.wpIdx++;
    else break;
  }

  // --- extend path at lane end ---
  if (a.wpIdx > a.wps.length - 6) {
    const nl = a.router
      ? a.router(a.lane)
      : nextLane(a.lane, Math.random, a.laneFilter);
    if (!nl) {
      if (a.wpIdx >= a.wps.length - 1) return false;
    } else {
      // classify the turn at this junction (left = cross_y > 0, x-east/z-south)
      const m = a.wps.length;
      a.leftTurn = null;
      if (m >= 4 && nl.points.length > 3) {
        const a0 = a.wps[m - 4],
          b0 = a.wps[m - 1];
        const dInX = b0.x - a0.x,
          dInZ = b0.z - a0.z;
        const lIn = Math.hypot(dInX, dInZ) || 1;
        const c0 = nl.points[Math.min(3, nl.points.length - 1)];
        const dOutX = c0.x - b0.x,
          dOutZ = c0.z - b0.z;
        const lOut = Math.hypot(dOutX, dOutZ) || 1;
        const cross = (dInZ * dOutX - dInX * dOutZ) / (lIn * lOut);
        const dot = (dInX * dOutX + dInZ * dOutZ) / (lIn * lOut);
        if (cross > 0.55 && dot < 0.6) {
          // nearest signal cluster, for the protected-arrow check
          let cid = -1,
            bd = 30 * 30;
          for (const c of CITY.clusters) {
            const dd = (c.x - b0.x) ** 2 + (c.z - b0.z) ** 2;
            if (dd < bd) {
              bd = dd;
              cid = c.id;
            }
          }
          a.leftTurn = { x: b0.x, z: b0.z, clusterId: cid };
        }
      }
      const skip = Math.min(2, nl.points.length - 1);
      a.wps = a.wps.concat(nl.points.slice(skip));
      a.events = a.events.concat(nl.events);
      a.lane = nl;
      a.latTarget = 0; // return to a real lane through the junction
    }
  }
  if (a.wpIdx >= a.wps.length) return false;

  // --- lane-change drift + blinker timing ---
  a.lat += THREE.MathUtils.clamp(a.latTarget - a.lat, -dt * 1.15, dt * 1.15);
  if (a.signalT > 0) {
    a.signalT -= dt;
    if (a.signalT <= 0) a.signal = 0;
  }

  // --- drop passed signal events ---
  while (a.events.length) {
    const ev = a.events[0];
    const dx = ev.x - a.pos.x,
      dz = ev.z - a.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 5) {
      a.events.shift();
      continue;
    }
    // behind us?
    if (dx * fwdX + dz * fwdZ < -2 && d2 < 100) {
      a.events.shift();
      continue;
    }
    break;
  }

  // --- emergency yield: drift to the right curb and slow down ---
  if (a.yieldT > 0) {
    a.yieldT -= dt;
    if (a.latTarget === 0 && Math.abs(a.lat) < 0.5) a.latTarget = -2.1;
    if (a.yieldT <= 0) a.latTarget = 0; // merge back once it has passed
  }

  // --- target speed ---
  let target = a.lane.speedLimit * a.maxSpeedScale;
  if (a.yieldT > 0) target = Math.min(target, a.lane.speedLimit * 0.45);

  const ev = a.events[0];
  if (ev) {
    const dx = ev.x - a.pos.x,
      dz = ev.z - a.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 45 && dx * fwdX + dz * fwdZ > 0.35 * d) {
      const st = SIGNALS.state(ev.clusterId, ev.axis);
      const mustStop = st === "red" || (st === "yellow" && d > 11);
      if (mustStop) target = Math.min(target, Math.max(0, (d - 6.5) * 0.55));
    }
  }

  // --- unprotected left turn: creep to the junction, wait for a gap ---
  if (a.leftTurn) {
    const dx = a.leftTurn.x - a.pos.x,
      dz = a.leftTurn.z - a.pos.z;
    const d = Math.hypot(dx, dz);
    const fwdD = dx * fwdX + dz * fwdZ;
    if (d < 3 || fwdD < -2)
      a.leftTurn = null; // through the junction
    else if (fwdD < 16) {
      // lead green arrow at this junction: protected, no gap wait
      const axis = Math.abs(fwdX) > Math.abs(fwdZ) ? "EW" : "NS";
      const arrowGo =
        a.leftTurn.clusterId >= 0 &&
        SIGNALS.leftState(a.leftTurn.clusterId, axis) === "green-arrow";
      let gap = arrowGo;
      for (const o of others) {
        if (arrowGo) break;
        if (o.heading === undefined) continue;
        let dh = Math.abs(o.heading - a.heading) % (Math.PI * 2);
        if (dh > Math.PI) dh = Math.PI * 2 - dh;
        if (dh < 2.1) continue; // not oncoming
        const ox = o.pos.x - a.pos.x,
          oz = o.pos.z - a.pos.z;
        const od = Math.hypot(ox, oz);
        if (od > 26) continue;
        // closing on the junction: too near, or moving and I'm in its path
        const oFwd =
          (a.leftTurn.x - o.pos.x) * Math.sin(o.heading) +
          (a.leftTurn.z - o.pos.z) * Math.cos(o.heading);
        if (od < 15 || (o.speed > 2 && oFwd > 0 && oFwd < 22)) {
          gap = false;
          break;
        }
      }
      if (!gap && fwdD > 4)
        target = Math.min(target, Math.max(0, (fwdD - 4) * 0.5));
    }
  }

  const rightX = fwdZ,
    rightZ = -fwdX;
  for (const o of others) {
    const rx = o.pos.x - a.pos.x,
      rz = o.pos.z - a.pos.z;
    const fwdD = rx * fwdX + rz * fwdZ;
    if (fwdD <= 0.3 || fwdD > 12) continue;
    const lat = Math.abs(rx * rightX + rz * rightZ);
    if (lat > 1.9) continue;
    if (fwdD < 5) target = Math.min(target, Math.max(0, o.speed * 0.4));
    else target = Math.min(target, o.speed * 0.9 + (fwdD - 5) * 0.4);
  }

  // --- speed ---
  if (a.speed < target) a.speed = Math.min(target, a.speed + opts.accel * dt);
  else a.speed = Math.max(target, a.speed - opts.brake * dt);

  // --- steering toward lookahead waypoint (shifted by lane-change offset) ---
  const look = a.wps[Math.min(a.wpIdx + 1, a.wps.length - 1)];
  let lx = look.x,
    lz = look.z;
  if (a.lat !== 0) {
    const nxt = a.wps[Math.min(a.wpIdx + 2, a.wps.length - 1)];
    const dx = nxt.x - look.x,
      dz = nxt.z - look.z;
    const len = Math.hypot(dx, dz) || 1;
    lx += (dz / len) * a.lat;
    lz += (-dx / len) * a.lat;
  }
  const desired = Math.atan2(lx - a.pos.x, lz - a.pos.z);
  const turnAmount = Math.min(
    1,
    dt * opts.turnRate * THREE.MathUtils.clamp(a.speed / 5, 0.35, 1),
  );
  a.heading = lerpAngle(a.heading, desired, turnAmount);

  a.pos.x += Math.sin(a.heading) * a.speed * dt;
  a.pos.z += Math.cos(a.heading) * a.speed * dt;
  a.wobblePhase += dt * (1 + a.speed * 0.3);

  return true;
}
