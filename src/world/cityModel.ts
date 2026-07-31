import rawDowntown from "../assets/city/downtown-core.json";
import rawRoosevelt from "../assets/city/roosevelt-row.json";
import rawWarehouse from "../assets/city/warehouse.json";
import rawMidtown from "../assets/city/midtown.json";
import rawHeritage from "../assets/city/heritage.json";
import rawCapitol from "../assets/city/capitol.json";
import rawUptown from "../assets/city/uptown.json";
import rawArcadia from "../assets/city/arcadia.json";
import rawScottsdale from "../assets/city/scottsdale.json";
import rawTempe from "../assets/city/tempe.json";
import rawPreserve from "../assets/city/preserve.json";
import rawSouthMountain from "../assets/city/south-mountain.json";
import rawFreeways from "../assets/city/freeways.json";
import rawSkyHarbor from "../assets/city/sky-harbor.json";

export interface Vec2 {
  x: number;
  z: number;
}

export interface RoadRaw {
  id: number;
  name: string | null;
  kind: string;
  oneway: number;
  lanes: number | null;
  cycleway?: string | null;
  turnLanes?: string | null;
  turnLanesForward?: string | null;
  turnLanesBackward?: string | null;
  maxspeed: number;
  nodeIds: number[];
  points: [number, number][];
}
export interface BuildingRaw {
  id: number;
  name: string | null;
  type: string;
  height: number;
  footprint: [number, number][];
}
export interface SignalRaw {
  id: number;
  signalized?: boolean; // crossings only: OSM crossing:signals=yes
  x: number;
  z: number;
}
export interface StopRaw {
  id: number;
  x: number;
  z: number;
  name: string | null;
}
export interface RailRaw {
  id: number;
  points: [number, number][];
  /** railway tag: light_rail (default for older fetches) or rail (freight) */
  kind?: string;
  /** source district (provenance for tram vs Sky Train split) */
  district?: string;
}

export interface AerowayRaw {
  id: number;
  kind: string; // runway | taxiway | apron | hangar
  ref: string | null;
  width: number | null;
  closed: boolean;
  nodeIds: number[];
  points: [number, number][];
}

export interface TowerRaw {
  id: number;
  x: number;
  z: number;
  height: number | null;
}

export interface LaneEvent {
  x: number;
  z: number;
  clusterId: number;
  axis: "NS" | "EW";
}

export interface Lane {
  id: string;
  roadId: number;
  kind: string;
  dir: 1 | -1;
  laneIndex: number;
  points: Vec2[]; // subdivided (~3 m) polyline, in travel direction
  speedLimit: number; // m/s
  events: LaneEvent[]; // signal stops, in order of travel
  startNodeId: number;
  endNodeId: number;
  drivable: boolean; // false for alleys/service (render only)
  /** curb lane reserved for buses (Midtown Central Ave) */
  busOnly?: boolean;
}

export interface Road {
  id: number;
  name: string | null;
  kind: string;
  oneway: number;
  cycleway: string | null;
  turnLanes: string | null;
  turnLanesForward: string | null;
  turnLanesBackward: string | null;
  width: number;
  points: Vec2[];
  nodeIds: number[];
}

export interface SignalCluster {
  id: number;
  x: number;
  z: number;
  signals: { x: number; z: number }[];
  offset: number; // seconds, phase offset
  /** does the approach on this axis have a dedicated left-turn lane */
  leftLanes: { NS: boolean; EW: boolean };
  /** audible ped beacon present (OSM crossing:signals nearby) */
  audible: boolean;
}

export interface Junction {
  nodeId: number;
  x: number;
  z: number;
  radius: number;
}

export interface ParkedCar {
  x: number;
  z: number;
  heading: number;
  color: number; // palette index
}

export interface CityModel {
  roads: Road[];
  lanes: Lane[];
  buildings: BuildingRaw[];
  clusters: SignalCluster[];
  junctions: Junction[];
  /** light-rail stations (Valley Metro stop nodes) */
  stops: { id: number; x: number; z: number; name: string | null }[];
  rail: { id: number; points: Vec2[] }[];
  /** freight rail (Union Pacific spur through the warehouse district) */
  freightRail: { id: number; points: Vec2[] }[];
  /** irrigation canals (Arizona Canal through Arcadia) */
  canals: { id: number; name: string | null; points: Vec2[] }[];
  /** Tempe streetcar (tram) rails */
  tram: { id: number; points: Vec2[] }[];
  /** open water rings (Tempe Town Lake) */
  water: { id: number; name: string | null; points: Vec2[] }[];
  /** Sky Harbor airfield: runways/taxiways (open) + aprons (closed rings) */
  aeroways: {
    id: number;
    kind: string;
    ref: string | null;
    width: number | null;
    closed: boolean;
    points: Vec2[];
  }[];
  /** air-traffic control tower(s) */
  towers: { x: number; z: number; height: number | null }[];
  /** PHX Sky Train guideway (elevated airport people mover) */
  skyTrain: { id: number; points: Vec2[] }[];
  /** Sky Train station nodes (44th St .. Rental Car Center) */
  skyTrainStops: { id: number; x: number; z: number; name: string | null }[];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** nodeId -> lane indices that can be ENTERED from that node */
  lanesFromNode: Map<number, Lane[]>;
  /** nodeId -> road indices passing through it */
  roadsAtNode: Map<number, Road[]>;
  collisionGrid: Map<string, BuildingRaw[]>;
  gridCell: number;
  parked: ParkedCar[];
}

const LANE_W = 3.2;
const SIDEWALK_W = 2.6;

function roadWidth(kind: string, lanes: number | null, oneway: number): number {
  if (lanes && lanes > 0) return lanes * LANE_W + 1;
  switch (kind) {
    case "primary":
      return oneway ? 11 : 14;
    case "secondary":
      return oneway ? 10 : 13;
    case "tertiary":
      return 10;
    case "residential":
    case "unclassified":
      return 8;
    case "service":
      return 5;
    case "path":
      return 2.8; // preserve trails become narrow dirt drives
    case "motorway":
      return 22; // 3+3 lanes + shoulders (lanes tag refines this)
    case "trunk":
      return 16;
    case "motorway_link":
    case "trunk_link":
      return 6;
    default:
      return 8;
  }
}

/** Piestewa Peak summit (33.5476, -112.0228) in local meters. The 3D peak
 *  cone covers this footprint — trail runs entering it are clipped so the
 *  scenic drives end at the cone base, not inside the rock. */
const PIESTEWA = { x: 4757, z: -10709, r: 600 };

function clipSummit(
  points: [number, number][],
  nodeIds: number[],
): { points: [number, number][]; nodeIds: number[] } {
  const outside = (i: number) =>
    Math.hypot(points[i][0] - PIESTEWA.x, points[i][1] - PIESTEWA.z) >
    PIESTEWA.r;
  let best: { points: [number, number][]; nodeIds: number[] } = {
    points: [],
    nodeIds: [],
  };
  let curP: [number, number][] = [],
    curN: number[] = [];
  const flush = () => {
    if (curP.length > best.points.length)
      best = { points: curP, nodeIds: curN };
    curP = [];
    curN = [];
  };
  for (let i = 0; i < points.length; i++) {
    if (outside(i)) {
      curP.push(points[i]);
      curN.push(nodeIds[i]);
    } else flush();
  }
  flush();
  return best;
}

function lanesPerDirection(
  kind: string,
  lanes: number | null,
  oneway: number,
): number {
  if (oneway) return lanes && lanes > 0 ? lanes : 2;
  if (lanes && lanes > 0) return Math.max(1, Math.floor(lanes / 2));
  switch (kind) {
    case "primary":
    case "secondary":
      return 2;
    case "motorway":
      return 3;
    case "trunk":
      return 2;
    default:
      return 1;
  }
}

const v = (x: number, z: number): Vec2 => ({ x, z });
const dist = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);

/** Subdivide a polyline so no segment exceeds maxSeg. */
function subdivide(pts: Vec2[], maxSeg = 3): Vec2[] {
  if (pts.length < 2) return pts;
  const out: Vec2[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i];
    const d = dist(a, b);
    const n = Math.max(1, Math.ceil(d / maxSeg));
    for (let k = 1; k <= n; k++)
      out.push(v(a.x + ((b.x - a.x) * k) / n, a.z + ((b.z - a.z) * k) / n));
  }
  return out;
}

/** Offset a polyline sideways. offset > 0 = right of travel direction. */
export function offsetPolyline(pts: Vec2[], offset: number): Vec2[] {
  if (pts.length < 2) return pts.slice();
  const out: Vec2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(pts.length - 1, i + 1)];
    let dx = pNext.x - pPrev.x,
      dz = pNext.z - pPrev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    // right normal of (dx, dz) is (-dz, dx)
    out.push(v(p.x - dz * offset, p.z + dx * offset));
  }
  return out;
}

/** Bearing in degrees: 0 = north(-z), 90 = east(+x). */
function bearingDeg(a: Vec2, b: Vec2): number {
  return ((Math.atan2(b.x - a.x, -(b.z - a.z)) * 180) / Math.PI + 360) % 360;
}

function axisOf(bearing: number): "NS" | "EW" {
  const b = bearing % 180;
  return b < 45 || b > 135 ? "NS" : "EW";
}

interface RawCanal {
  id: number;
  name: string | null;
  points: [number, number][];
}

interface RawCity {
  meta?: { district?: string };
  roads: RoadRaw[];
  buildings: BuildingRaw[];
  signals: SignalRaw[];
  crossings: SignalRaw[];
  rail: RailRaw[];
  stops?: StopRaw[];
  canals?: RawCanal[];
  water?: RawCanal[];
  aeroways?: AerowayRaw[];
  towers?: TowerRaw[];
}

interface StopWithDistrict extends StopRaw {
  district?: string;
}

/** Splice two truncated chains of the same OSM element (same id, cut at a
 *  bbox edge) into one: tail/head anchor match, else the longer chain. */
function stitch<T>(
  aIds: T[],
  aPts: [number, number][],
  bIds: T[],
  bPts: [number, number][],
): { ids: T[]; pts: [number, number][] } {
  const splice = (
    xIds: T[],
    xPts: [number, number][],
    yIds: T[],
    yPts: [number, number][],
  ) => {
    const tail = xIds[xIds.length - 1];
    let i = yIds.indexOf(tail);
    if (i >= 0 && i < yIds.length - 1)
      return {
        ids: xIds.concat(yIds.slice(i + 1)),
        pts: xPts.concat(yPts.slice(i + 1)),
      };
    const head = xIds[0];
    i = yIds.indexOf(head);
    if (i > 0)
      return {
        ids: yIds.slice(0, i).concat(xIds),
        pts: yPts.slice(0, i).concat(xPts),
      };
    return null;
  };
  return (
    splice(aIds, aPts, bIds, bPts) ??
    splice(bIds, bPts, aIds, aPts) ??
    (aIds.length >= bIds.length
      ? { ids: aIds, pts: aPts }
      : { ids: bIds, pts: bPts })
  );
}

/** Merge district fetches (overlapping bboxes, shared ORIGIN) into one raw
 *  dataset: same-id ways/rail stitched, buildings keep the fuller footprint,
 *  signals/crossings deduped. */
function mergeRaw(districts: RawCity[]): RawCity {
  const roads = new Map<number, RoadRaw>();
  const buildings = new Map<number, BuildingRaw>();
  const signals = new Map<number, SignalRaw>();
  const crossings = new Map<number, SignalRaw>();
  const rail = new Map<number, RailRaw>();
  const stops = new Map<number, StopWithDistrict>();
  const canals = new Map<number, RawCanal>();
  const water = new Map<number, RawCanal>();
  const aeroways = new Map<number, AerowayRaw>();
  const towers = new Map<number, TowerRaw>();
  for (const d of districts) {
    const district = d.meta?.district;
    for (const r of d.roads) {
      const prev = roads.get(r.id);
      if (!prev) {
        roads.set(r.id, r);
        continue;
      }
      const s = stitch(prev.nodeIds, prev.points, r.nodeIds, r.points);
      roads.set(r.id, { ...prev, nodeIds: s.ids as number[], points: s.pts });
    }
    for (const b of d.buildings) {
      const prev = buildings.get(b.id);
      if (!prev || b.footprint.length > prev.footprint.length)
        buildings.set(b.id, b);
    }
    for (const s of d.signals) if (!signals.has(s.id)) signals.set(s.id, s);
    for (const c of d.crossings)
      if (!crossings.has(c.id)) crossings.set(c.id, c);
    for (const st of d.stops ?? [])
      if (!stops.has(st.id)) stops.set(st.id, { ...st, district });
    for (const rl of d.rail) {
      const prev = rail.get(rl.id);
      if (!prev) {
        rail.set(rl.id, { ...rl, district });
        continue;
      }
      const key = (p: [number, number]) => `${p[0]},${p[1]}`;
      const s = stitch(
        prev.points.map(key),
        prev.points,
        rl.points.map(key),
        rl.points,
      );
      rail.set(rl.id, {
        id: rl.id,
        points: s.pts,
        kind: rl.kind ?? prev.kind,
        district: prev.district ?? district,
      });
    }
    for (const a of d.aeroways ?? []) {
      const prev = aeroways.get(a.id);
      if (!prev) {
        aeroways.set(a.id, a);
        continue;
      }
      const s = stitch(prev.nodeIds, prev.points, a.nodeIds, a.points);
      aeroways.set(a.id, {
        ...prev,
        nodeIds: s.ids as number[],
        points: s.pts,
      });
    }
    for (const t of d.towers ?? []) if (!towers.has(t.id)) towers.set(t.id, t);
    for (const c of d.canals ?? []) {
      const prev = canals.get(c.id);
      if (!prev) {
        canals.set(c.id, c);
        continue;
      }
      const key = (p: [number, number]) => `${p[0]},${p[1]}`;
      const s = stitch(
        prev.points.map(key),
        prev.points,
        c.points.map(key),
        c.points,
      );
      canals.set(c.id, { id: c.id, name: c.name ?? prev.name, points: s.pts });
    }
    for (const w of d.water ?? []) {
      const prev = water.get(w.id);
      if (!prev) {
        water.set(w.id, w);
        continue;
      }
      const key = (p: [number, number]) => `${p[0]},${p[1]}`;
      const s = stitch(
        prev.points.map(key),
        prev.points,
        w.points.map(key),
        w.points,
      );
      water.set(w.id, { id: w.id, name: w.name ?? prev.name, points: s.pts });
    }
  }
  return {
    roads: [...roads.values()],
    buildings: [...buildings.values()],
    signals: [...signals.values()],
    crossings: [...crossings.values()],
    rail: [...rail.values()],
    stops: [...stops.values()],
    canals: [...canals.values()],
    water: [...water.values()],
    aeroways: [...aeroways.values()],
    towers: [...towers.values()],
  };
}

const RAW: RawCity = mergeRaw([
  rawDowntown as unknown as RawCity,
  rawRoosevelt as unknown as RawCity,
  rawWarehouse as unknown as RawCity,
  rawMidtown as unknown as RawCity,
  rawHeritage as unknown as RawCity,
  rawCapitol as unknown as RawCity,
  rawUptown as unknown as RawCity,
  rawArcadia as unknown as RawCity,
  rawScottsdale as unknown as RawCity,
  rawTempe as unknown as RawCity,
  rawPreserve as unknown as RawCity,
  rawSouthMountain as unknown as RawCity,
  rawFreeways as unknown as RawCity,
  rawSkyHarbor as unknown as RawCity,
]);

function buildModel(): CityModel {
  const data = RAW;

  // Midtown Central Corridor: boost mid-rise towers along Central Ave
  // (north of McDowell, |x| < 130) — OSM heights there are mostly absent.
  for (const b of data.buildings) {
    if (b.height >= 24) continue;
    let cx = 0,
      cz = 0;
    for (const [x, z] of b.footprint) {
      cx += x;
      cz += z;
    }
    cx /= b.footprint.length;
    cz /= b.footprint.length;
    if (cz < -1250 && Math.abs(cx) < 130) {
      const h = (Math.abs(Math.sin(b.id * 6.17)) * 10000) % 1;
      if (h < 0.7) b.height = Math.round((24 + h * 45) * 10) / 10;
    }
  }

  const signalByNode = new Map<number, SignalRaw>(
    data.signals.map((s) => [s.id, s]),
  );

  // --- Signal clusters (greedy merge within 45 m) ---
  const clusters: SignalCluster[] = [];
  const clusterOf = new Map<number, number>(); // signal nodeId -> cluster id
  for (const s of data.signals) {
    let best: SignalCluster | null = null;
    let bestD = 45;
    for (const c of clusters) {
      const d = Math.hypot(c.x - s.x, c.z - s.z);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    if (best) {
      best.signals.push({ x: s.x, z: s.z });
      best.x = best.signals.reduce((a, p) => a + p.x, 0) / best.signals.length;
      best.z = best.signals.reduce((a, p) => a + p.z, 0) / best.signals.length;
      clusterOf.set(s.id, best.id);
    } else {
      const id = clusters.length;
      clusters.push({
        id,
        x: s.x,
        z: s.z,
        signals: [{ x: s.x, z: s.z }],
        offset: (id * 17.3) % 62,
        leftLanes: { NS: false, EW: false },
        audible: true,
      });
      clusterOf.set(s.id, id);
    }
  }

  // --- Green-wave progression on the Washington/Jefferson one-way couplet ---
  // Real PHX couplets are timed for progression at the speed limit: consecutive
  // intersections turn green in sequence along the direction of travel.
  {
    const V = 11.176; // m/s, the 25 mph limit on the couplet
    const couplets: {
      name: string;
      travel: 1 | -1;
      zMed: number;
      xMin: number;
      xMax: number;
    }[] = [];
    for (const [name, travel] of [
      ["washington", -1], // westbound
      ["jefferson", 1], // eastbound
    ] as const) {
      const zs: number[] = [];
      let xMin = Infinity,
        xMax = -Infinity;
      for (const r of data.roads) {
        if (!r.name || !r.name.toLowerCase().includes(name)) continue;
        for (const [x, z] of r.points) {
          zs.push(z);
          if (x < xMin) xMin = x;
          if (x > xMax) xMax = x;
        }
      }
      if (zs.length < 8) continue;
      zs.sort((a, b) => a - b);
      couplets.push({
        name,
        travel,
        zMed: zs[Math.floor(zs.length / 2)],
        xMin,
        xMax,
      });
    }
    for (const c of clusters) {
      for (const cp of couplets) {
        if (Math.abs(c.z - cp.zMed) > 26) continue;
        if (c.x < cp.xMin - 40 || c.x > cp.xMax + 40) continue;
        // EW green onset is phase 32; choose offset so onset hits when a
        // driver moving at V (from x=0 at t=0) reaches this cluster
        const along = cp.travel * c.x; // distance along travel direction
        c.offset = (((32 - along / V) % 62) + 62) % 62;
        break;
      }
    }
  }

  // --- Node degree across road ways (junction detection) ---
  const roadsAtNode = new Map<number, Road[]>();
  const roads: Road[] = [];
  const drivableKinds = new Set([
    "primary",
    "secondary",
    "tertiary",
    "residential",
    "unclassified",
    "living_street",
    "path", // preserve trails as drivable scenic routes
    // freeway network: carriageways + ramps
    "motorway",
    "trunk",
    "motorway_link",
    "trunk_link",
    "primary_link",
    "secondary_link",
    "tertiary_link",
  ]);

  for (const r of data.roads) {
    let pts = r.points;
    let nids = r.nodeIds;
    if (r.kind === "path") {
      const clipped = clipSummit(pts, nids);
      if (clipped.points.length < 2) {
        // keep roads[] index-aligned with data.roads for the lane pass
        roads.push(null as unknown as Road);
        continue;
      }
      pts = clipped.points;
      nids = clipped.nodeIds;
    }
    const road: Road = {
      id: r.id,
      name: r.name,
      kind: r.kind,
      oneway: r.oneway,
      cycleway: r.cycleway ?? null,
      turnLanes: r.turnLanes ?? null,
      turnLanesForward: r.turnLanesForward ?? null,
      turnLanesBackward: r.turnLanesBackward ?? null,
      width: roadWidth(r.kind, r.lanes, r.oneway),
      points: pts.map(([x, z]) => v(x, z)),
      nodeIds: nids,
    };
    roads.push(road);
    for (const nid of nids) {
      const arr = roadsAtNode.get(nid) || [];
      arr.push(road);
      roadsAtNode.set(nid, arr);
    }
  }

  // --- Real-world left-turn lanes per cluster axis ---
  // OSM turn:lanes tags where available; else assume major streets (primary/
  // secondary) have left pockets at signals and minor streets don't.
  {
    const explicitLeft = (r: Road): boolean | null => {
      const specs = [
        r.turnLanes,
        r.turnLanesForward,
        r.turnLanesBackward,
      ].filter((s): s is string => !!s);
      if (!specs.length) return null;
      return specs.some((s) => s.split("|").some((l) => l.includes("left")));
    };
    for (const road of roads) {
      if (!road) continue;
      const lefty =
        explicitLeft(road) ??
        (road.kind === "primary" || road.kind === "secondary");
      if (!lefty) continue;
      for (let i = 0; i < road.nodeIds.length; i++) {
        const cid = clusterOf.get(road.nodeIds[i]);
        if (cid === undefined) continue;
        const p0 = road.points[Math.max(0, i - 1)];
        const p1 =
          road.points[Math.min(road.points.length - 1, Math.max(1, i))];
        clusters[cid].leftLanes[axisOf(bearingDeg(p0, p1))] = true;
      }
    }
  }

  // --- Audible ped beacons only where OSM marks signalized crossings ---
  if (data.crossings.some((c) => c.signalized)) {
    for (const c of clusters) c.audible = false;
    for (const cr of data.crossings) {
      if (!cr.signalized) continue;
      let best: SignalCluster | null = null;
      let bestD = 45;
      for (const c of clusters) {
        const d = Math.hypot(c.x - cr.x, c.z - cr.z);
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (best) best.audible = true;
    }
  }

  // --- Junctions: 3+ ways meet, or the street identity changes (different name/kind) ---
  const junctions: Junction[] = [];
  const junctionNodes = new Set<number>();
  for (const [nid, rs] of roadsAtNode) {
    const ids = new Set(rs.map((r) => r.id));
    if (ids.size < 2) continue;
    const names = new Set(rs.map((r) => r.name).filter(Boolean));
    const kinds = new Set(rs.map((r) => r.kind));
    const isJunction = ids.size >= 3 || names.size > 1 || kinds.size > 1;
    if (!isJunction) continue;
    junctionNodes.add(nid);
    const radius = Math.max(...rs.map((r) => r.width)) / 2 + 0.5;
    junctions.push({
      nodeId: nid,
      x: rs[0] && getNodePos(rs[0], nid).x,
      z: rs[0] && getNodePos(rs[0], nid).z,
      radius,
    });
  }

  function getNodePos(road: Road, nid: number): Vec2 {
    const i = road.nodeIds.indexOf(nid);
    return road.points[Math.max(0, i)] ?? road.points[0];
  }

  // --- Lanes ---
  const lanes: Lane[] = [];
  const lanesFromNode = new Map<number, Lane[]>();

  for (let ri = 0; ri < data.roads.length; ri++) {
    const r = data.roads[ri];
    const road = roads[ri];
    if (!road) continue; // trail fully inside the summit cone
    const drivable = drivableKinds.has(r.kind);
    const center = subdivide(road.points, 3);
    const perDir = lanesPerDirection(r.kind, r.lanes, r.oneway);

    const makeLane = (dir: 1 | -1, laneIndex: number, offset: number): Lane => {
      let pts = offsetPolyline(center, dir === 1 ? offset : -offset);
      if (dir === -1) pts = pts.slice().reverse();
      // Signal events along this lane (in travel order)
      const nodeOrder = dir === 1 ? r.nodeIds : r.nodeIds.slice().reverse();
      const events: LaneEvent[] = [];
      // map polyline index for a node: node i in nodeIds corresponds to subdivided position;
      // find nearest subdivided point to the raw node point
      for (const nid of nodeOrder) {
        const sig = signalByNode.get(nid);
        if (!sig) continue;
        const cid = clusterOf.get(nid);
        if (cid === undefined) continue;
        // bearing at that node along travel
        const rawIdx = r.nodeIds.indexOf(nid);
        const i0 = dir === 1 ? rawIdx - 1 : rawIdx;
        const i1 = dir === 1 ? rawIdx : rawIdx - 1;
        const last = road.points.length - 1;
        const p0 = road.points[Math.max(0, Math.min(last, i0))];
        const p1 = road.points[Math.max(0, Math.min(last, i1))];
        const ax = axisOf(bearingDeg(p0, p1));
        events.push({ x: sig.x, z: sig.z, clusterId: cid, axis: ax });
      }
      const lane: Lane = {
        id: `${r.id}:${dir}:${laneIndex}`,
        roadId: r.id,
        kind: r.kind,
        dir,
        laneIndex,
        points: pts,
        speedLimit: r.maxspeed,
        events,
        startNodeId: dir === 1 ? r.nodeIds[0] : r.nodeIds[r.nodeIds.length - 1],
        endNodeId: dir === 1 ? r.nodeIds[r.nodeIds.length - 1] : r.nodeIds[0],
        drivable,
      };
      return lane;
    };

    if (r.oneway !== 0) {
      const dir = (r.oneway === 1 ? 1 : -1) as 1 | -1;
      const n = perDir;
      for (let i = 0; i < n; i++) {
        // lanes fan out from center: lane 0 nearest center... for oneway, lane 0 = leftmost
        const off = (i - (n - 1) / 2) * LANE_W;
        lanes.push(makeLane(dir, i, dir === 1 ? -off : -off));
      }
    } else {
      for (let i = 0; i < perDir; i++) {
        const off = (i + 0.5) * LANE_W;
        lanes.push(makeLane(1, i, off)); // forward, right side
        lanes.push(makeLane(-1, i, off)); // backward, their right side
      }
    }
  }

  // --- Bus-only curb lanes: Central Ave north of McDowell (Midtown) ---
  const roadById = new Map(roads.filter(Boolean).map((r) => [r.id, r]));
  const centralCurb = new Map<string, Lane[]>();
  for (const l of lanes) {
    if (!l.drivable) continue;
    const road = roadById.get(l.roadId);
    if (!road?.name?.includes("Central Avenue")) continue;
    let cz = 0;
    for (const p of l.points) cz += p.z;
    cz /= l.points.length;
    if (cz > -1250) continue;
    const k = `${l.roadId}:${l.dir}`;
    const arr = centralCurb.get(k) ?? [];
    arr.push(l);
    centralCurb.set(k, arr);
  }
  for (const arr of centralCurb.values()) {
    arr.sort((a, b) => b.laneIndex - a.laneIndex);
    arr[0].busOnly = true; // highest laneIndex = curb lane
  }

  for (const lane of lanes) {
    if (!lane.drivable) continue;
    const arr = lanesFromNode.get(lane.startNodeId) || [];
    arr.push(lane);
    lanesFromNode.set(lane.startNodeId, arr);
  }

  // --- Bounds ---
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const b of data.buildings) {
    for (const [x, z] of b.footprint) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
  }
  const pad = 40;
  const bounds = {
    minX: minX - pad,
    maxX: maxX + pad,
    minZ: minZ - pad,
    maxZ: maxZ + pad,
  };

  // --- Collision grid for buildings ---
  const gridCell = 24;
  const collisionGrid = new Map<string, BuildingRaw[]>();
  for (const b of data.buildings) {
    let bMinX = Infinity,
      bMaxX = -Infinity,
      bMinZ = Infinity,
      bMaxZ = -Infinity;
    for (const [x, z] of b.footprint) {
      bMinX = Math.min(bMinX, x);
      bMaxX = Math.max(bMaxX, x);
      bMinZ = Math.min(bMinZ, z);
      bMaxZ = Math.max(bMaxZ, z);
    }
    for (
      let cx = Math.floor(bMinX / gridCell);
      cx <= Math.floor(bMaxX / gridCell);
      cx++
    ) {
      for (
        let cz = Math.floor(bMinZ / gridCell);
        cz <= Math.floor(bMaxZ / gridCell);
        cz++
      ) {
        const key = `${cx},${cz}`;
        const arr = collisionGrid.get(key) || [];
        arr.push(b);
        collisionGrid.set(key, arr);
      }
    }
  }

  // --- Parallel-parked cars along Roosevelt Row side streets ---
  // Slots every ~7.4 m just outside the outer lane, skipping junctions,
  // signal boxes, buildings, and duplicates; each is a collision footprint.
  const parked: ParkedCar[] = [];
  {
    const PARKED_KINDS = new Set([
      "residential",
      "tertiary",
      "unclassified",
      "living_street",
    ]);
    const hash = (n: number) => Math.abs(Math.sin(n * 91.7) * 43758.5453) % 1;
    const blockedNear = (x: number, z: number, margin: number): boolean => {
      const cx = Math.floor(x / gridCell);
      const cz = Math.floor(z / gridCell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gz = cz - 1; gz <= cz + 1; gz++) {
          const list = collisionGrid.get(`${gx},${gz}`);
          if (!list) continue;
          for (const b of list) {
            const fp = b.footprint;
            for (let i = 0; i < fp.length; i++) {
              const [ax, az] = fp[i];
              const [bx, bz] = fp[(i + 1) % fp.length];
              const abx = bx - ax,
                abz = bz - az;
              const len2 = abx * abx + abz * abz || 1e-9;
              const t = Math.max(
                0,
                Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2),
              );
              const dx = x - (ax + abx * t),
                dz = z - (az + abz * t);
              if (dx * dx + dz * dz < margin * margin) return true;
            }
          }
        }
      }
      return false;
    };
    for (const road of roads) {
      if (!road) continue;
      if (!PARKED_KINDS.has(road.kind) || road.cycleway) continue;
      let minZ = Infinity;
      for (const p of road.points) minZ = Math.min(minZ, p.z);
      if (minZ > -660) continue; // never enters Roosevelt Row (north of Fillmore)
      const off = road.width / 2 + 1.15;
      let acc = 0;
      let slot = 0;
      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i],
          b = road.points[i + 1];
        const segLen = Math.hypot(b.x - a.x, b.z - a.z);
        if (segLen < 1e-3) continue;
        const dx = (b.x - a.x) / segLen,
          dz = (b.z - a.z) / segLen;
        let d = 7.4 - (acc % 7.4);
        if (d >= 7.4) d = 0;
        for (; d < segLen; d += 7.4) {
          const px = a.x + dx * d,
            pz = a.z + dz * d;
          if (pz > -660) continue; // slot must be in Roosevelt Row
          for (const side of [-1, 1]) {
            const seed = road.id * 131 + slot * 17 + (side + 1) * 7;
            slot++;
            if (hash(seed) > 0.55) continue; // gaps
            const sx = px - dz * off * side,
              sz = pz + dx * off * side;
            if (sz > -660) continue;
            if (blockedNear(sx, sz, 1.5)) continue;
            if (
              junctions.some(
                (j) => Math.hypot(j.x - sx, j.z - sz) < j.radius + 9,
              )
            )
              continue;
            if (clusters.some((c) => Math.hypot(c.x - sx, c.z - sz) < 12))
              continue;
            if (parked.some((p) => Math.hypot(p.x - sx, p.z - sz) < 5))
              continue;
            const heading = Math.atan2(dx, dz) + (hash(seed * 3) - 0.5) * 0.04;
            const fx = Math.sin(heading),
              fz = Math.cos(heading);
            const rx = fz,
              rz = -fx;
            const hl = 2.3,
              hw = 0.95;
            const fp: [number, number][] = [
              [sx - fx * hl - rx * hw, sz - fz * hl - rz * hw],
              [sx + fx * hl - rx * hw, sz + fz * hl - rz * hw],
              [sx + fx * hl + rx * hw, sz + fz * hl + rz * hw],
              [sx - fx * hl + rx * hw, sz - fz * hl + rz * hw],
            ];
            parked.push({
              x: sx,
              z: sz,
              heading,
              color: Math.floor(hash(seed * 7) * 6),
            });
            // register as a low collision footprint
            const pseudo: BuildingRaw = {
              id: -1,
              name: null,
              type: "parked",
              height: 1.35,
              footprint: fp,
            };
            let bMinX = Infinity,
              bMaxX = -Infinity,
              bMinZ = Infinity,
              bMaxZ = -Infinity;
            for (const [fx2, fz2] of fp) {
              bMinX = Math.min(bMinX, fx2);
              bMaxX = Math.max(bMaxX, fx2);
              bMinZ = Math.min(bMinZ, fz2);
              bMaxZ = Math.max(bMaxZ, fz2);
            }
            for (
              let cx = Math.floor(bMinX / gridCell);
              cx <= Math.floor(bMaxX / gridCell);
              cx++
            ) {
              for (
                let cz = Math.floor(bMinZ / gridCell);
                cz <= Math.floor(bMaxZ / gridCell);
                cz++
              ) {
                const key = `${cx},${cz}`;
                const arr = collisionGrid.get(key) || [];
                arr.push(pseudo);
                collisionGrid.set(key, arr);
              }
            }
            if (parked.length >= 160) break;
          }
          if (parked.length >= 160) break;
        }
        if (parked.length >= 160) break;
        acc += segLen;
      }
      if (parked.length >= 160) break;
    }
  }

  const allStops = (data.stops ?? []) as StopWithDistrict[];
  return {
    roads: roads.filter(Boolean),
    lanes,
    buildings: data.buildings,
    clusters,
    junctions,
    stops: allStops
      .filter((s) => s.district !== "sky-harbor")
      .map((s) => ({ id: s.id, x: s.x, z: s.z, name: s.name })),
    skyTrainStops: allStops
      .filter((s) => s.district === "sky-harbor")
      .map((s) => ({ id: s.id, x: s.x, z: s.z, name: s.name })),
    canals: (data.canals ?? [])
      .filter((c) => c.points.length > 1)
      .map((c) => ({
        id: c.id,
        name: c.name,
        points: c.points.map(([x, z]) => v(x, z)),
      })),
    parked,
    rail: data.rail
      .filter((rw) => !rw.kind || rw.kind === "light_rail")
      .flatMap((rw) => {
        const pts = rw.points.map(([x, z]) => v(x, z));
        return clipToBounds(pts, bounds, 150).map((run) => ({
          id: rw.id,
          points: run,
        }));
      }),
    freightRail: data.rail
      .filter((rw) => rw.kind === "rail")
      .flatMap((rw) => {
        const pts = rw.points.map(([x, z]) => v(x, z));
        return clipToBounds(pts, bounds, 150).map((run) => ({
          id: rw.id,
          points: run,
        }));
      }),
    tram: data.rail
      .filter((rw) => rw.kind === "tram" && rw.district !== "sky-harbor")
      .flatMap((rw) => {
        const pts = rw.points.map(([x, z]) => v(x, z));
        return clipToBounds(pts, bounds, 150).map((run) => ({
          id: rw.id,
          points: run,
        }));
      }),
    skyTrain: data.rail
      .filter(
        (rw) =>
          (rw.kind === "tram" || rw.kind === "monorail") &&
          rw.district === "sky-harbor",
      )
      .flatMap((rw) => {
        const pts = rw.points.map(([x, z]) => v(x, z));
        return clipToBounds(pts, bounds, 150).map((run) => ({
          id: rw.id,
          points: run,
        }));
      }),
    aeroways: (data.aeroways ?? [])
      .filter((a) => a.points.length > 1)
      .flatMap((a): CityModel["aeroways"] => {
        const pts = a.points.map(([x, z]) => v(x, z));
        const base = {
          id: a.id,
          kind: a.kind,
          ref: a.ref,
          width: a.width,
        };
        if (a.closed) return [{ ...base, closed: true, points: pts }];
        return clipToBounds(pts, bounds, 150).map((run) => ({
          ...base,
          closed: false,
          points: run,
        }));
      }),
    towers: (data.towers ?? []).map((t) => ({
      x: t.x,
      z: t.z,
      height: t.height,
    })),
    water: (data.water ?? [])
      .filter((w) => w.points.length > 2)
      .map((w) => ({
        id: w.id,
        name: w.name,
        points: w.points.map(([x, z]) => v(x, z)),
      })),
    bounds,
    lanesFromNode,
    roadsAtNode,
    collisionGrid,
    gridCell,
  };
}

/** Split a polyline into runs of consecutive points inside the (padded) bounds. */
function clipToBounds(
  points: Vec2[],
  b: { minX: number; maxX: number; minZ: number; maxZ: number },
  margin: number,
): Vec2[][] {
  const inside = (p: Vec2) =>
    p.x >= b.minX - margin &&
    p.x <= b.maxX + margin &&
    p.z >= b.minZ - margin &&
    p.z <= b.maxZ + margin;
  const runs: Vec2[][] = [];
  let cur: Vec2[] = [];
  for (const p of points) {
    if (inside(p)) cur.push(p);
    else if (cur.length) {
      runs.push(cur);
      cur = [];
    }
  }
  if (cur.length) runs.push(cur);
  return runs.filter((r) => r.length >= 2);
}

/** Heritage Square historic block (Rosson House & bungalows): ~5th-6th St
 *  between Monroe and Washington. */
export const HERITAGE_BLOCK = {
  minX: 1080,
  maxX: 1330,
  minZ: -370,
  maxZ: -40,
};
/** Museum plaza gathering point (Heritage & Science Park plaza). */
export const HERITAGE_PLAZA = { x: 1200, z: -190 };

export const CITY = buildModel();

// debug/verification aid
(window as unknown as { __city: typeof CITY }).__city = CITY;

/** Pick a continuation lane when arriving at `nodeId` from `fromLane`.
 *  `avoid` demotes matching lanes (used only when nothing else continues). */
export function nextLane(
  lane: Lane,
  rand: () => number = Math.random,
  avoid?: (l: Lane) => boolean,
): Lane | null {
  const candidates = CITY.lanesFromNode.get(lane.endNodeId);
  if (!candidates || candidates.length === 0) return null;
  // Lanes matching the avoid predicate are only used as a last resort
  const preferred = avoid ? candidates.filter((c) => !avoid(c)) : candidates;
  const pool = preferred.length ? preferred : candidates;
  // Prefer continuing on same-named road / straightest heading change
  const endDir = dirAtEnd(lane);
  let best: Lane | null = null;
  let bestScore = -Infinity;
  const scored: { lane: Lane; score: number }[] = [];
  for (const c of pool) {
    if (c.roadId === lane.roadId && c.dir !== lane.dir) continue; // no U-turn onto same road
    const startDir = dirAtStart(c);
    const dot = endDir.x * startDir.x + endDir.z * startDir.z;
    const sameRoad = c.roadId === lane.roadId ? 0.5 : 0;
    const score = dot + sameRoad + rand() * 0.35;
    scored.push({ lane: c, score });
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best ?? scored[0]?.lane ?? null;
}

function dirAtEnd(lane: Lane): Vec2 {
  const n = lane.points.length;
  const a = lane.points[Math.max(0, n - 2)],
    b = lane.points[n - 1];
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const l = Math.hypot(dx, dz) || 1;
  return { x: dx / l, z: dz / l };
}
function dirAtStart(lane: Lane): Vec2 {
  const a = lane.points[0],
    b = lane.points[Math.min(1, lane.points.length - 1)];
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const l = Math.hypot(dx, dz) || 1;
  return { x: dx / l, z: dz / l };
}

/** Sidewalk polylines for a road (both sides). */
export function sidewalksFor(road: Road): { left: Vec2[]; right: Vec2[] } {
  const center = subdivide(road.points, 4);
  const off = road.width / 2 + SIDEWALK_W / 2 + 0.6;
  return {
    left: offsetPolyline(center, -off),
    right: offsetPolyline(center, off),
  };
}

/** True if (x,z) at the given y is inside/close to a building taller than y. */
export function occludedBelow(
  x: number,
  z: number,
  y: number,
  margin = 0.8,
): boolean {
  const cell = CITY.gridCell;
  const cx = Math.floor(x / cell);
  const cz = Math.floor(z / cell);
  for (let gx = cx - 1; gx <= cx + 1; gx++) {
    for (let gz = cz - 1; gz <= cz + 1; gz++) {
      const list = CITY.collisionGrid.get(`${gx},${gz}`);
      if (!list) continue;
      for (const b of list) {
        if (b.height <= y) continue;
        const fp = b.footprint;
        let inside = false;
        for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
          const [xi, zi] = fp[i];
          const [xj, zj] = fp[j];
          if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi)
            inside = !inside;
        }
        if (inside) return true;
        if (margin > 0) {
          for (let i = 0; i < fp.length; i++) {
            const [ax, az] = fp[i];
            const [bx, bz] = fp[(i + 1) % fp.length];
            const abx = bx - ax,
              abz = bz - az;
            const len2 = abx * abx + abz * abz || 1e-9;
            const t = Math.max(
              0,
              Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2),
            );
            const dx = x - (ax + abx * t),
              dz = z - (az + abz * t);
            if (dx * dx + dz * dz < margin * margin) return true;
          }
        }
      }
    }
  }
  return false;
}

/** True if (x,z) is inside a building footprint or within `margin` of one. */
export function isBlocked(x: number, z: number, margin = 0.8): boolean {
  const cell = CITY.gridCell;
  const cx = Math.floor(x / cell);
  const cz = Math.floor(z / cell);
  for (let gx = cx - 1; gx <= cx + 1; gx++) {
    for (let gz = cz - 1; gz <= cz + 1; gz++) {
      const list = CITY.collisionGrid.get(`${gx},${gz}`);
      if (!list) continue;
      for (const b of list) {
        const fp = b.footprint;
        let inside = false;
        for (let i = 0, j = fp.length - 1; i < fp.length; j = i++) {
          const [xi, zi] = fp[i];
          const [xj, zj] = fp[j];
          if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi)
            inside = !inside;
        }
        if (inside) return true;
        if (margin > 0) {
          for (let i = 0; i < fp.length; i++) {
            const [ax, az] = fp[i];
            const [bx, bz] = fp[(i + 1) % fp.length];
            const abx = bx - ax,
              abz = bz - az;
            const len2 = abx * abx + abz * abz || 1e-9;
            const t = Math.max(
              0,
              Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2),
            );
            const dx = x - (ax + abx * t),
              dz = z - (az + abz * t);
            if (dx * dx + dz * dz < margin * margin) return true;
          }
        }
      }
    }
  }
  return false;
}

/** Player spawn: midpoint of the drivable major-road lane nearest the origin. */
export function findSpawn(): { x: number; z: number; heading: number } {
  let best: Lane | null = null;
  let bestD = Infinity;
  for (const l of CITY.lanes) {
    if (!l.drivable || l.points.length < 8) continue;
    if (l.kind !== "primary" && l.kind !== "secondary" && l.kind !== "tertiary")
      continue;
    const mid = l.points[Math.floor(l.points.length / 2)];
    const d = Math.hypot(mid.x, mid.z);
    if (d < bestD) {
      bestD = d;
      best = l;
    }
  }
  if (!best) return { x: 0, z: 30, heading: Math.PI };
  const i = Math.floor(best.points.length / 2);
  const a = best.points[i];
  const b = best.points[Math.min(i + 2, best.points.length - 1)];
  return { x: a.x, z: a.z, heading: Math.atan2(b.x - a.x, b.z - a.z) };
}

export { SIDEWALK_W, LANE_W };
