import { CITY, getCityVersion, type Vec2 } from "./cityModel";

// ---------------------------------------------------------------------------
// Elevated roadway registry — the I-10 × Loop 202 stack is the only place in
// the fetched network with OSM layer>=1 freeway ways. Both the StackDeck
// renderer and the driving physics read from THIS one span list so the
// visible deck and the drivable surface can never drift apart.
// ---------------------------------------------------------------------------

export const STACK = { x0: 2600, x1: 4400, z0: -1900, z1: 300 };
export const LEVEL_H = 5.6; // deck height per OSM layer level

const smoothstep = (t: number) => t * t * (3 - 2 * t);

export interface ElevSpan {
  id: number;
  layer: number;
  half: number; // deck half-width (road width / 2)
  pts: Vec2[];
  /** per-point deck-top elevation (ramps to grade at both ends) */
  ys: number[];
  /** per-point cumulative arc length */
  cum: number[];
  total: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Per-point elevation along the way: plateau at layer height, smooth ramps
 *  back to ground at both ends (ways only carry the layer tag of their
 *  highest span, so the ends always return to grade). */
export function elevationProfile(pts: Vec2[], layer: number) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(
      cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z),
    );
  const total = cum[cum.length - 1] || 1;
  // long ramps plateau across the middle; short ways are mostly slope
  const ramp = Math.min(0.24, 110 / total);
  const target = layer * LEVEL_H;
  const ys = cum.map((s) => {
    const t = s / total;
    const k = Math.min(Math.min(1, t / ramp), Math.min(1, (1 - t) / ramp));
    return target * smoothstep(Math.max(0, k));
  });
  return { ys, cum };
}

let spanCacheV = -1;
let spans: ElevSpan[] = [];

function rebuild(): void {
  spanCacheV = getCityVersion();
  spans = [];
  for (const r of CITY.roads) {
    if ((r.layer ?? 0) < 1) continue;
    if (
      r.kind !== "motorway" &&
      r.kind !== "trunk" &&
      !r.kind.endsWith("_link")
    )
      continue;
    if (
      !r.points.some(
        (p) =>
          p.x > STACK.x0 && p.x < STACK.x1 && p.z > STACK.z0 && p.z < STACK.z1,
      )
    )
      continue;
    const { ys, cum } = elevationProfile(r.points, r.layer!);
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const p of r.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    spans.push({
      id: r.id,
      layer: r.layer!,
      half: r.width / 2,
      pts: r.points,
      ys,
      cum,
      total: cum[cum.length - 1] || 1,
      minX: minX - r.width,
      maxX: maxX + r.width,
      minZ: minZ - r.width,
      maxZ: maxZ + r.width,
    });
  }
  (window as unknown as { __elev: unknown }).__elev = {
    spans: spans.length,
    layers: spans.map((s) => s.layer),
  };
  (window as unknown as { __cityBounds: unknown }).__cityBounds = CITY.bounds;
  // debug/verification aid: simplified span polylines
  (window as unknown as { __elevSpans: unknown }).__elevSpans = spans.map(
    (s) => ({
      layer: s.layer,
      half: s.half,
      pts: s.pts.map((p) => [p.x, p.z]),
      ys: s.ys,
    }),
  );
}

/** All elevated spans (Stack interchange), rebuilt on district merges. */
export function elevatedSpans(): ElevSpan[] {
  if (spanCacheV !== getCityVersion()) rebuild();
  return spans;
}

export interface DeckHit {
  /** deck-top elevation at the closest point */
  y: number;
  /** lateral distance from the span centerline */
  dist: number;
  /** drivable half-width (road width / 2) */
  half: number;
  /** unit vector from the centerline toward the query point (outward) */
  nx: number;
  nz: number;
}

// debug/verification aid
(window as unknown as { __deckInfoAt: unknown }).__deckInfoAt = (
  x: number,
  z: number,
  y: number,
) => deckInfoAt(x, z, y);

/** Closest elevated deck at (x,z) reachable from curY, or null when the point
 *  is at grade under a deck / off the spans entirely. "Reachable" means the
 *  query sits within the deck's lateral extent and the deck surface is within
 *  a small vertical window of curY — that's what lets a car drive up a ramp
 *  (continuous capture) while a car at grade under a flyover stays down. */
export function deckInfoAt(x: number, z: number, curY: number): DeckHit | null {
  let best: DeckHit | null = null;
  let bestDy = Infinity;
  for (const s of elevatedSpans()) {
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const pts = s.pts;
    // closest point on the polyline, with y interpolated along the segment
    let bd = Infinity,
      by = 0,
      bnx = 0,
      bnz = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1],
        b = pts[i];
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
      const dx = x - px,
        dz = z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) {
        bd = d2;
        by = s.ys[i - 1] + (s.ys[i] - s.ys[i - 1]) * t;
        const len = Math.sqrt(d2);
        bnx = len > 1e-4 ? dx / len : 0;
        bnz = len > 1e-4 ? dz / len : 0;
      }
    }
    const dist = Math.sqrt(bd);
    if (dist > s.half + 1.2) continue;
    const dy = Math.abs(by - curY);
    if (dy > 3.2 || dy >= bestDy) continue;
    best = { y: by, dist, half: s.half, nx: bnx, nz: bnz };
    bestDy = dy;
  }
  return best;
}
