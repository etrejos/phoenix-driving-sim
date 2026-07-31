import { CITY, getCityVersion } from "./cityModel";

export interface StreetInfo {
  /** named street the position is on (or nearest within range) */
  street: string | null;
  /** nearest differently-named street — the upcoming/at crossing */
  cross: string | null;
  crossDist: number;
}

interface NamedRoad {
  name: string;
  points: { x: number; z: number }[];
  width: number;
}

// Rebuilt as districts stream in (module would otherwise freeze downtown-only).
let namedV = -1;
let NAMED: NamedRoad[] = [];
function namedRoads(): NamedRoad[] {
  if (namedV === getCityVersion()) return NAMED;
  namedV = getCityVersion();
  NAMED = CITY.roads
    .filter((r): r is typeof r & { name: string } => r.name !== null)
    .map((r) => ({ name: r.name, points: r.points, width: r.width }));
  return NAMED;
}

function segDist(
  x: number,
  z: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax,
    abz = bz - az;
  const len2 = abx * abx + abz * abz || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / len2));
  const dx = x - (ax + abx * t),
    dz = z - (az + abz * t);
  return Math.hypot(dx, dz);
}

function roadDist(
  x: number,
  z: number,
  r: NamedRoad,
): { d: number; dirX: number; dirZ: number } {
  let best = Infinity,
    dirX = 0,
    dirZ = 0;
  for (let i = 0; i < r.points.length - 1; i++) {
    const d = segDist(
      x,
      z,
      r.points[i].x,
      r.points[i].z,
      r.points[i + 1].x,
      r.points[i + 1].z,
    );
    if (d < best) {
      best = d;
      const sx = r.points[i + 1].x - r.points[i].x,
        sz = r.points[i + 1].z - r.points[i].z;
      const l = Math.hypot(sx, sz) || 1;
      dirX = sx / l;
      dirZ = sz / l;
    }
  }
  return { d: best, dirX, dirZ };
}

/** Current street + nearest cross street for a world position.
 *  At intersections, heading breaks the tie toward the aligned street. */
export function streetAt(x: number, z: number, heading = 0): StreetInfo {
  const hx = Math.sin(heading),
    hz = Math.cos(heading);
  let street: string | null = null;
  let streetScore = Infinity,
    streetD = 0,
    streetReach = 0;
  for (const r of namedRoads()) {
    const { d, dirX, dirZ } = roadDist(x, z, r);
    const aligned = Math.abs(dirX * hx + dirZ * hz) > 0.7;
    const score = d + (aligned ? 0 : 3.5);
    if (score < streetScore) {
      streetScore = score;
      streetD = d;
      street = r.name;
      streetReach = Math.max(11, r.width / 2 + 7);
    }
  }
  if (streetD > streetReach) street = null;

  let cross: string | null = null;
  let crossD = Infinity;
  for (const r of namedRoads()) {
    if (r.name === street) continue;
    const { d } = roadDist(x, z, r);
    if (d < crossD) {
      crossD = d;
      cross = r.name;
    }
  }
  if (!cross || crossD > 90) cross = null;

  return { street, cross, crossDist: crossD };
}
