import { useSyncExternalStore } from "react";
import { CITY, type Lane, type Vec2 } from "../world/cityModel";
import { playerState } from "../vehicle/PlayerCar";
import { wanted } from "../traffic/wanted";
import { emergencyUnits } from "../traffic/Emergency";
import {
  raceBeginGig,
  raceCheckpointSplit,
  raceEndGig,
  raceStartPlayback,
  raceStopPlayback,
} from "../vehicle/ReplayGhost";

// ---------------------------------------------------------------------------
// Gigs: point-to-point checkpoint runs routed over the live lane graph.
// G starts the next uncompleted gig, X abandons the active one. Checkpoints
// are plain coordinates, so mid-run district rebuilds can't invalidate them.
// ---------------------------------------------------------------------------

export interface DeliveryDef {
  id: string;
  name: string;
  stops: { x: number; z: number; label: string }[];
  /** base $ + $ per routed meter, scaled by cargo condition at the end */
  base: number;
  perMeter: number;
}

export const DELIVERIES: DeliveryDef[] = [
  {
    id: "courier-loop",
    name: "Courier Loop",
    stops: [
      { x: -1900, z: 370, label: "Wesley Bolin Plaza" },
      { x: 678, z: 679, label: "Chase Field" },
      { x: 6136, z: 1903, label: "Sky Harbor T4" },
    ],
    base: 40,
    perMeter: 0.02,
  },
];

// session earnings, persisted
type Wallet = { total: number; v: number };
export const wallet: Wallet = {
  total: (() => {
    try {
      return parseFloat(localStorage.getItem("phx-earnings") ?? "0") || 0;
    } catch {
      return 0;
    }
  })(),
  v: 0,
};
function pay(amount: number): void {
  wallet.total += amount;
  wallet.v++;
  try {
    localStorage.setItem("phx-earnings", String(wallet.total));
  } catch {
    /* storage unavailable */
  }
}

export interface MissionDef {
  id: string;
  name: string;
  kind: "sprint" | "cruise";
  /** destination in city coords (snapped to the nearest lane at start) */
  dest: Vec2;
  destLabel: string;
  /** sustained speed the clock assumes, m/s */
  speedTarget: number;
  /** flat slack seconds on top of path/speedTarget */
  slack: number;
}

export const MISSIONS: MissionDef[] = [
  {
    id: "ballpark-sprint",
    name: "Ballpark Sprint",
    kind: "sprint",
    dest: { x: 678, z: 679 }, // Chase Field
    destLabel: "Chase Field",
    speedTarget: 12,
    slack: 18,
  },
  {
    id: "capitol-delivery",
    name: "Capitol Delivery",
    kind: "cruise",
    dest: { x: -1900, z: 370 }, // Wesley Bolin Plaza
    destLabel: "Wesley Bolin Plaza",
    speedTarget: 10,
    slack: 22,
  },
  {
    id: "stack-sprint",
    name: "The Stack",
    kind: "sprint",
    dest: { x: 3500, z: -800 }, // I-10 × Loop 202 interchange
    destLabel: "the Stack interchange",
    speedTarget: 16,
    slack: 20,
  },
  {
    id: "airport-shuttle",
    name: "Sky Harbor Shuttle",
    kind: "cruise",
    dest: { x: 6136, z: 1903 }, // Terminal 4
    destLabel: "Sky Harbor T4",
    speedTarget: 13,
    slack: 25,
  },
  {
    id: "esplanade-cruise",
    name: "Esplanade Cruise",
    kind: "cruise",
    dest: { x: 4071, z: -6456 }, // 24th St & Camelback
    destLabel: "the Esplanade",
    speedTarget: 12,
    slack: 28,
  },
  {
    id: "mill-ave-run",
    name: "Mill Ave Run",
    kind: "sprint",
    dest: { x: 12479, z: 2872 }, // Tempe / ASU
    destLabel: "Mill Ave, Tempe",
    speedTarget: 15,
    slack: 25,
  },
];

export interface MissionState {
  phase: "idle" | "active" | "done" | "failed";
  /** gig = checkpoint run; escape = lose the 3-star pursuit in time; delivery = multi-stop courier */
  mode: "gig" | "escape" | "delivery";
  def: MissionDef | null;
  checkpoints: Vec2[];
  /** full routed lane polyline for guidance rendering */
  route: Vec2[];
  idx: number;
  timeLeft: number;
  elapsed: number;
  pathMeters: number;
  /** escape mode: consecutive seconds with no unit within ESCAPE_CLEAR_R */
  escapeClear: number;
  /** escape mode: wanted.citations baseline at challenge start */
  escapeCites: number;
  /** delivery mode */
  delivery: DeliveryDef | null;
  stopIdx: number;
  /** cargo condition %, drops on crashes/citations */
  cargo: number;
  /** citations baseline at delivery start */
  citeBase: number;
  /** total routed meters across all legs (for payout) */
  totalMeters: number;
  /** performance.now() stamp of the last done/failed transition */
  settledAt: number;
  message: string;
  v: number;
}

export const mission: MissionState = {
  phase: "idle",
  mode: "gig",
  def: null,
  checkpoints: [],
  route: [],
  idx: 0,
  timeLeft: 0,
  elapsed: 0,
  pathMeters: 0,
  escapeClear: 0,
  escapeCites: 0,
  delivery: null,
  stopIdx: 0,
  cargo: 100,
  citeBase: 0,
  totalMeters: 0,
  settledAt: 0,
  message: "",
  v: 0,
};

// debug/verification aid
(window as unknown as { __mission: typeof mission }).__mission = mission;
(window as unknown as { __startMission: unknown }).__startMission = (
  def: MissionDef,
) => startMission(def);
(window as unknown as { __missionDefs: unknown }).__missionDefs = MISSIONS;

// ---------- versioned subscribe (same pattern as cityVersion) ----------
const listeners = new Set<() => void>();
export function subscribeMission(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function getMissionVersion(): number {
  return mission.v;
}
export function useMissionVersion(): number {
  return useSyncExternalStore(subscribeMission, getMissionVersion);
}
function bump() {
  mission.v++;
  listeners.forEach((cb) => cb());
}

// ---------- best times ----------
const bestKey = (id: string) => `phx-gig-best-${id}`;
export function bestTime(id: string): number | null {
  try {
    const v = localStorage.getItem(bestKey(id));
    return v ? parseFloat(v) : null;
  } catch {
    return null;
  }
}
function recordBest(id: string, t: number): boolean {
  try {
    const prev = bestTime(id);
    if (prev === null || t < prev) {
      localStorage.setItem(bestKey(id), String(t));
      return true;
    }
  } catch {
    /* storage unavailable */
  }
  return false;
}

// ---------- geometry helpers ----------
function polyDist(x: number, z: number, pts: Vec2[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const abx = b.x - a.x,
      abz = b.z - a.z;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1),
      ),
    );
    const dx = x - (a.x + abx * t),
      dz = z - (a.z + abz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

function laneLength(l: Lane): number {
  let m = 0;
  for (let i = 1; i < l.points.length; i++)
    m += Math.hypot(
      l.points[i].x - l.points[i - 1].x,
      l.points[i].z - l.points[i - 1].z,
    );
  return m;
}

function nearestLane(x: number, z: number): { lane: Lane; d: number } | null {
  let best: Lane | null = null;
  let bestD = Infinity;
  for (const l of CITY.lanes) {
    if (!l.drivable) continue;
    // cheap bbox reject before polyline distance
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const p of l.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const bx = Math.max(minX - x, 0, x - maxX);
    const bz = Math.max(minZ - z, 0, z - maxZ);
    if (bx * bx + bz * bz > bestD * bestD) continue;
    const d = polyDist(x, z, l.points);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  return best ? { lane: best, d: bestD } : null;
}

// ---------- lane-graph router (Dijkstra, edge cost = lane meters) ----------
interface HeapItem {
  cost: number;
  lane: Lane;
}
function routeLanes(from: Lane, goal: Lane): Lane[] | null {
  const dist = new Map<string, number>();
  const prev = new Map<string, Lane>();
  const heap: HeapItem[] = [];
  const push = (it: HeapItem) => {
    heap.push(it);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].cost <= heap[i].cost) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = (): HeapItem | undefined => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let s = i;
        if (l < heap.length && heap[l].cost < heap[s].cost) s = l;
        if (r < heap.length && heap[r].cost < heap[s].cost) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };
  dist.set(from.id, 0);
  push({ cost: 0, lane: from });
  let goalLane: Lane | null = null;
  let guard = 60000;
  while (guard-- > 0) {
    const cur = pop();
    if (!cur) break;
    if (cur.cost > (dist.get(cur.lane.id) ?? Infinity)) continue;
    if (cur.lane.id === goal.id) {
      goalLane = cur.lane;
      break;
    }
    const next = CITY.lanesFromNode.get(cur.lane.endNodeId);
    if (!next) continue;
    const w = laneLength(cur.lane) + (cur.lane.busOnly ? 60 : 0);
    for (const n of next) {
      if (n.id === cur.lane.id) continue;
      const nd = cur.cost + w;
      if (nd < (dist.get(n.id) ?? Infinity)) {
        dist.set(n.id, nd);
        prev.set(n.id, cur.lane);
        push({ cost: nd, lane: n });
      }
    }
  }
  if (!goalLane) return null;
  const path: Lane[] = [];
  for (let l: Lane | undefined = goalLane; l; l = prev.get(l.id)) path.push(l);
  return path.reverse();
}

/** Project (x,z) onto a lane polyline; returns the closest point. */
function projectOntoLane(x: number, z: number, pts: Vec2[]): Vec2 {
  let best: Vec2 = pts[0];
  let bestD = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const abx = b.x - a.x,
      abz = b.z - a.z;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz || 1),
      ),
    );
    const px = a.x + abx * t,
      pz = a.z + abz * t;
    const d = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d < bestD) {
      bestD = d;
      best = { x: px, z: pz };
    }
  }
  return best;
}

/** Flatten a lane path into world-space checkpoints: evenly spaced along the
 *  route, skipping the first meters so the start isn't an instant tick. */
function sampleCheckpoints(
  path: Lane[],
  pathMeters: number,
  finish: Vec2,
): Vec2[] {
  const step = Math.min(260, Math.max(90, pathMeters / 7));
  const out: Vec2[] = [];
  let acc = 0;
  let nextAt = Math.min(60, step); // first marker this far out
  for (const l of path) {
    for (let i = 1; i < l.points.length; i++) {
      const a = l.points[i - 1];
      const b = l.points[i];
      const seg = Math.hypot(b.x - a.x, b.z - a.z);
      while (acc + seg >= nextAt) {
        const t = (nextAt - acc) / (seg || 1);
        out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
        nextAt += step;
      }
      acc += seg;
    }
  }
  out.push(finish); // finish line: POI projected onto the goal lane
  return out;
}

// ---------- public API ----------
/** Which gig G would start: the first without a best time, else the next in
 *  rotation after the last-played one. */
export function nextMissionDef(): MissionDef {
  const order = MISSIONS;
  const startIdx = mission.def
    ? (order.findIndex((m) => m.id === mission.def!.id) + 1) % order.length
    : 0;
  for (let i = 0; i < order.length; i++) {
    const cand = order[(startIdx + i) % order.length];
    if (bestTime(cand.id) === null) return cand;
  }
  return order[startIdx];
}

/** Start the next uncompleted gig (wraps around for best-time replays). */
export function startNextMission(): void {
  if (mission.phase === "active") return;
  startMission(nextMissionDef());
}

export function startMission(def: MissionDef): void {
  const from = nearestLane(playerState.pos.x, playerState.pos.z);
  if (!from || from.d > 120) {
    mission.message = "no road nearby — drive onto a street first";
    mission.settledAt = performance.now();
    bump();
    return;
  }
  // POIs sit inside blocks (stadium footprint, plaza) — snap to the lane
  // that actually serves the destination and route to it by id.
  const goal = nearestLane(def.dest.x, def.dest.z);
  if (!goal || goal.d > 200) {
    mission.message = `no road near ${def.destLabel} yet`;
    mission.settledAt = performance.now();
    bump();
    return;
  }
  const path = routeLanes(from.lane, goal.lane);
  if (!path || path.length === 0) {
    mission.message = `can't route to ${def.destLabel} yet`;
    mission.settledAt = performance.now();
    bump();
    return;
  }
  let meters = 0;
  for (const l of path) meters += laneLength(l);
  const finish = projectOntoLane(def.dest.x, def.dest.z, goal.lane.points);
  // flattened route polyline (dedupe seam points between lanes)
  const route: Vec2[] = [];
  for (const l of path)
    for (const p of l.points) {
      const last = route[route.length - 1];
      if (!last || last.x !== p.x || last.z !== p.z) route.push(p);
    }
  mission.phase = "active";
  mission.mode = "gig";
  mission.def = def;
  mission.checkpoints = sampleCheckpoints(path, meters, finish);
  mission.route = route;
  mission.idx = 0;
  mission.pathMeters = meters;
  mission.elapsed = 0;
  mission.timeLeft = meters / def.speedTarget + def.slack;
  mission.message = "";
  // race ghost: record this run; replay the gig's best line if we have one
  raceBeginGig();
  raceStartPlayback(def.id);
  bump();
}

// ---------- escape challenge (P): spawn at 3 stars, break the pursuit ----------
export const ESCAPE_LIMIT = 90; // s on the clock
export const ESCAPE_CLEAR_R = 130; // m — no unit this close...
export const ESCAPE_CLEAR_S = 6; // ...for this many consecutive seconds

export function startEscape(): void {
  if (mission.phase === "active") return;
  mission.mode = "escape";
  mission.phase = "active";
  mission.def = null;
  mission.checkpoints = [];
  mission.route = [];
  mission.idx = 0;
  mission.elapsed = 0;
  mission.timeLeft = ESCAPE_LIMIT;
  mission.escapeClear = 0;
  mission.escapeCites = wanted.citations;
  mission.message = "";
  wanted.level = 3;
  wanted.decayT = 9999; // no natural cool-off while the challenge runs
  bump();
}

function settleEscape(phase: "done" | "failed", message: string): void {
  mission.phase = phase;
  mission.message = message;
  mission.settledAt = performance.now();
  wanted.decayT = 28;
  if (phase === "done") {
    wanted.level = 0;
    recordBest("escape-challenge", mission.elapsed);
  }
  bump();
}

function updateEscape(dt: number): void {
  mission.elapsed += dt;
  mission.timeLeft -= dt;
  // busted: a unit got close enough to write a citation
  if (wanted.citations > mission.escapeCites) {
    settleEscape("failed", "busted — cited at 3 stars");
    return;
  }
  if (mission.timeLeft <= 0) {
    mission.timeLeft = 0;
    settleEscape("failed", "the cordon closed in");
    return;
  }
  let nearest = Infinity;
  for (const u of emergencyUnits) {
    const dx = u.pos.x - playerState.pos.x,
      dz = u.pos.z - playerState.pos.z;
    const d = dx * dx + dz * dz;
    if (d < nearest) nearest = d;
  }
  nearest = Math.sqrt(nearest);
  if (nearest > ESCAPE_CLEAR_R) mission.escapeClear += dt;
  else mission.escapeClear = 0;
  if (mission.escapeClear >= ESCAPE_CLEAR_S)
    settleEscape("done", `shook the heat — ${mission.elapsed.toFixed(1)}s`);
}

// ---------- delivery chains (B): multi-stop courier, cargo condition ----------
let prevDeliveryCrash = false;

/** Route the leg to stop i from the player's position. */
function routeDeliveryLeg(i: number): boolean {
  const def = mission.delivery;
  if (!def) return false;
  const stop = def.stops[i];
  const from = nearestLane(playerState.pos.x, playerState.pos.z);
  const goal = nearestLane(stop.x, stop.z);
  if (!from || !goal) return false;
  const path = routeLanes(from.lane, goal.lane);
  if (!path || path.length === 0) return false;
  let meters = 0;
  for (const l of path) meters += laneLength(l);
  const finish = projectOntoLane(stop.x, stop.z, goal.lane.points);
  const route: Vec2[] = [];
  for (const l of path)
    for (const p of l.points) {
      const last = route[route.length - 1];
      if (!last || last.x !== p.x || last.z !== p.z) route.push(p);
    }
  mission.checkpoints = sampleCheckpoints(path, meters, finish);
  mission.route = route;
  mission.idx = 0;
  mission.pathMeters = meters;
  mission.totalMeters += meters;
  mission.timeLeft += meters / 12 + 40; // per-leg budget
  mission.stopIdx = i;
  return true;
}

export function startDelivery(): void {
  if (mission.phase === "active") return;
  mission.mode = "delivery";
  mission.phase = "active";
  mission.def = null;
  mission.delivery = DELIVERIES[0];
  mission.cargo = 100;
  mission.citeBase = wanted.citations;
  mission.totalMeters = 0;
  mission.elapsed = 0;
  mission.timeLeft = 0;
  mission.message = "";
  prevDeliveryCrash = false;
  if (!routeDeliveryLeg(0)) {
    mission.phase = "idle";
    mission.mode = "gig";
    mission.delivery = null;
    mission.message = "can't route the first stop yet";
    mission.settledAt = performance.now();
  }
  bump();
}

function settleDelivery(phase: "done" | "failed", message: string): void {
  mission.phase = phase;
  mission.message = message;
  mission.settledAt = performance.now();
  bump();
}

function updateDelivery(dt: number): void {
  const def = mission.delivery;
  if (!def) return;
  mission.elapsed += dt;
  mission.timeLeft -= dt;
  if (mission.timeLeft <= 0) {
    mission.timeLeft = 0;
    settleDelivery("failed", "ran out of time — cargo returned");
    return;
  }
  // cargo damage: crash edges -12, new citations -25
  const crashed = playerState.crashed;
  if (crashed && !prevDeliveryCrash) {
    mission.cargo = Math.max(0, mission.cargo - 12);
    bump();
  }
  prevDeliveryCrash = crashed;
  if (wanted.citations > mission.citeBase) {
    mission.citeBase = wanted.citations;
    mission.cargo = Math.max(0, mission.cargo - 25);
    bump();
  }
  const cp = mission.checkpoints[mission.idx];
  if (!cp) return;
  const dx = playerState.pos.x - cp.x,
    dz = playerState.pos.z - cp.z;
  if (dx * dx + dz * dz >= CHECKPOINT_R * CHECKPOINT_R) return;
  mission.idx++;
  if (mission.idx < mission.checkpoints.length) {
    bump();
    return;
  }
  // leg complete
  if (mission.stopIdx + 1 >= def.stops.length) {
    const payout = Math.round(
      (def.base + def.perMeter * mission.totalMeters) * (mission.cargo / 100),
    );
    pay(payout);
    recordBest(def.id, mission.elapsed);
    settleDelivery(
      "done",
      `${def.name} — $${payout} (cargo ${Math.round(mission.cargo)}%)`,
    );
    return;
  }
  if (!routeDeliveryLeg(mission.stopIdx + 1))
    settleDelivery("failed", "road network lost the next stop");
  else bump();
}

export function cancelMission(): void {
  if (mission.phase !== "active") return;
  if (mission.mode === "escape") wanted.decayT = 28;
  raceStopPlayback();
  mission.mode = "gig";
  mission.phase = "idle";
  mission.def = null;
  mission.delivery = null;
  mission.checkpoints = [];
  mission.route = [];
  bump();
}

const CHECKPOINT_R = 16;

/** Per-frame advance; called from MissionLayer's useFrame. */
export function updateMission(dt: number): void {
  if (mission.phase !== "active") return;
  if (mission.mode === "escape") {
    updateEscape(dt);
    return;
  }
  if (mission.mode === "delivery") {
    updateDelivery(dt);
    return;
  }
  if (!mission.def) return;
  mission.elapsed += dt;
  mission.timeLeft -= dt;
  if (mission.timeLeft <= 0) {
    mission.phase = "failed";
    mission.timeLeft = 0;
    mission.message = "out of time";
    raceStopPlayback();
    mission.settledAt = performance.now();
    bump();
    return;
  }
  const cp = mission.checkpoints[mission.idx];
  if (!cp) return;
  const dx = playerState.pos.x - cp.x,
    dz = playerState.pos.z - cp.z;
  if (dx * dx + dz * dz < CHECKPOINT_R * CHECKPOINT_R) {
    raceCheckpointSplit(mission.idx, mission.elapsed);
    mission.idx++;
    if (mission.idx >= mission.checkpoints.length) {
      mission.phase = "done";
      mission.message = `${mission.def.name} — ${mission.elapsed.toFixed(1)}s`;
      const isBest = recordBest(mission.def.id, mission.elapsed);
      raceEndGig(mission.def.id, mission.checkpoints, mission.elapsed, isBest);
      raceStopPlayback();
      mission.settledAt = performance.now();
    }
    bump();
  }
}

/** Clear a settled (done/failed) banner back to idle. */
export function clearSettled(): void {
  if (mission.phase === "done" || mission.phase === "failed") {
    mission.phase = "idle";
    bump();
  }
}
