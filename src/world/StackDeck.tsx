import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { CITY, roadsNear, useCityVersion, type Vec2 } from "./cityModel";
import { mergeGeometries } from "./geometry";

// The Stack: the 4-level I-10 × Loop 202 (Red Mountain) stack at ~(3500,-800)
// — the only layer≤4 interchange in the fetched network (layer tags from OSM).
export const STACK = { x0: 2600, x1: 4400, z0: -1900, z1: 300 };
const LEVEL_H = 5.6; // deck height per OSM layer level
const DECK_T = 1.1; // slab thickness
const BARRIER_H = 0.85; // Jersey barrier on deck edges
const PYLON_STEP = 42; // column spacing under elevated spans

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** Distance from (x,z) to a polyline. */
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

/** Per-point elevation along the way: plateau at layer height, smooth ramps
 *  back to ground at both ends (ways only carry the layer tag of their
 *  highest span, so the ends always return to grade). */
function elevationProfile(pts: Vec2[], layer: number) {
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

/** Triangle strip between two edges, each defined by lateral offset from the
 *  centerline (positive = left of travel) and vertical delta from the deck
 *  profile. Reused for slab top/bottom, side skirts, and barrier walls. */
function stripGeometry(
  pts: Vec2[],
  ys: number[],
  offA: number,
  dyA: number,
  offB: number,
  dyB: number,
  flip = false,
): THREE.BufferGeometry {
  const n = pts.length;
  if (n < 2) return new THREE.BufferGeometry();
  const positions = new Float32Array(n * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(n - 1, i + 1)];
    let dx = pNext.x - pPrev.x,
      dz = pNext.z - pPrev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const nx = dz,
      nz = -dx; // left normal
    positions[i * 2 * 3 + 0] = p.x + nx * offA;
    positions[i * 2 * 3 + 1] = ys[i] + dyA;
    positions[i * 2 * 3 + 2] = p.z + nz * offA;
    positions[(i * 2 + 1) * 3 + 0] = p.x + nx * offB;
    positions[(i * 2 + 1) * 3 + 1] = ys[i] + dyB;
    positions[(i * 2 + 1) * 3 + 2] = p.z + nz * offB;
    if (i < n - 1) {
      const a = i * 2,
        b = i * 2 + 1,
        c = i * 2 + 2,
        d = i * 2 + 3;
      if (flip) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Closed box-section deck (top, underside, two side skirts). */
function deckGeometry(
  pts: Vec2[],
  ys: number[],
  half: number,
): THREE.BufferGeometry {
  return mergeGeometries([
    stripGeometry(pts, ys, half, 0, -half, 0), // top
    stripGeometry(pts, ys, half, -DECK_T, -half, -DECK_T, true), // underside
    stripGeometry(pts, ys, half, 0, half, -DECK_T), // left skirt
    stripGeometry(pts, ys, -half, 0, -half, -DECK_T, true), // right skirt
  ]);
}

interface StackData {
  deckGeo: THREE.BufferGeometry | null;
  barrierGeo: THREE.BufferGeometry | null;
  pylons: { x: number; z: number; h: number }[];
  caps: { x: number; z: number; y: number; angle: number; w: number }[];
}

function buildStack(): StackData {
  const deckParts: THREE.BufferGeometry[] = [];
  const barrierParts: THREE.BufferGeometry[] = [];
  const pylons: StackData["pylons"] = [];
  const caps: StackData["caps"] = [];
  for (const r of CITY.roads) {
    if (r.layer < 1) continue;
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
    const { ys, cum } = elevationProfile(r.points, r.layer);
    const half = r.width / 2;
    deckParts.push(deckGeometry(r.points, ys, half));
    const bi = half - 0.28;
    barrierParts.push(stripGeometry(r.points, ys, bi, 0, bi, BARRIER_H));
    barrierParts.push(stripGeometry(r.points, ys, -bi, 0, -bi, BARRIER_H));
    // columns + bent caps under the elevated portion — skip where a ground
    // road runs underneath (columns would sprout through the drivable ribbon)
    let next = PYLON_STEP / 2;
    for (let i = 1; i < r.points.length; i++) {
      if (cum[i] < next) continue;
      next += PYLON_STEP;
      const y = ys[i];
      if (y < 3) continue;
      const p = r.points[i];
      const a = r.points[i - 1];
      if (
        roadsNear(p.x, p.z, 24).some(
          (g) => g.layer < 1 && polyDist(p.x, p.z, g.points) < g.width / 2 + 4,
        )
      )
        continue;
      pylons.push({ x: p.x, z: p.z, h: Math.max(2, y - DECK_T) });
      caps.push({
        x: p.x,
        z: p.z,
        y: Math.max(2, y - DECK_T),
        angle: Math.atan2(p.x - a.x, p.z - a.z),
        w: r.width + 1.6,
      });
    }
  }
  return {
    deckGeo: deckParts.length ? mergeGeometries(deckParts) : null,
    barrierGeo: barrierParts.length ? mergeGeometries(barrierParts) : null,
    pylons,
    caps,
  };
}

/** Signature of the elevated-way set inside the Stack bbox, so the merged
 *  landmark geometry only rebuilds when that set actually changes. */
function stackSig(): string {
  let ids = "";
  for (const r of CITY.roads) {
    if (r.layer < 1) continue;
    if (
      r.kind !== "motorway" &&
      r.kind !== "trunk" &&
      !r.kind.endsWith("_link")
    )
      continue;
    if (
      r.points.some(
        (p) =>
          p.x > STACK.x0 && p.x < STACK.x1 && p.z > STACK.z0 && p.z < STACK.z1,
      )
    )
      ids += `${r.id}.${r.points.length},`;
  }
  return ids;
}

/** Elevated multi-level decks over the I-10 × Loop 202 stack interchange.
 *  Visual-only: traffic stays on the flat drivable ribbons at grade, the
 *  real OSM layer≥1 flyovers are rendered as box-girder decks on pylons. */
export function StackDeck() {
  const cv = useCityVersion();
  const cache = useRef<{ sig: string; data: StackData } | null>(null);
  const data = useMemo(() => {
    void cv;
    const sig = stackSig();
    if (cache.current && cache.current.sig === sig) return cache.current.data;
    const next = buildStack();
    cache.current = { sig, data: next };
    return next;
  }, [cv]);
  // Dispose only after the new geometries have committed to the scene —
  // disposing during render would blank the deck for a frame.
  useEffect(
    () => () => {
      data.deckGeo?.dispose();
      data.barrierGeo?.dispose();
    },
    [data],
  );
  // debug/verification aid
  useEffect(() => {
    (window as unknown as { __stack: unknown }).__stack = {
      tris: data.deckGeo ? (data.deckGeo.index?.count ?? 0) / 3 : 0,
      pylons: data.pylons.length,
      caps: data.caps.length,
    };
  }, [data]);

  const pylonMesh = useMemo(() => {
    if (!data.pylons.length) return null;
    const m = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1.0, 1.35, 1, 10),
      new THREE.MeshStandardMaterial({ color: "#a3a3a8", roughness: 0.9 }),
      data.pylons.length,
    );
    const mtx = new THREE.Matrix4();
    data.pylons.forEach((p, i) => {
      mtx.makeScale(1, p.h, 1);
      mtx.setPosition(p.x, p.h / 2, p.z);
      m.setMatrixAt(i, mtx);
    });
    m.instanceMatrix.needsUpdate = true;
    return m;
  }, [data.pylons]);

  const capMesh = useMemo(() => {
    if (!data.caps.length) return null;
    const m = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1.0, 1.7),
      new THREE.MeshStandardMaterial({ color: "#a3a3a8", roughness: 0.9 }),
      data.caps.length,
    );
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    data.caps.forEach((c, i) => {
      q.setFromAxisAngle(up, c.angle);
      mtx.compose(
        new THREE.Vector3(c.x, c.y + 0.5, c.z),
        q,
        new THREE.Vector3(c.w, 1, 1),
      );
      m.setMatrixAt(i, mtx);
    });
    m.instanceMatrix.needsUpdate = true;
    return m;
  }, [data.caps]);

  if (!data.deckGeo) return null;
  return (
    <group>
      <mesh geometry={data.deckGeo}>
        <meshStandardMaterial
          color="#8f8f94"
          roughness={0.95}
          side={THREE.DoubleSide}
        />
      </mesh>
      {data.barrierGeo && (
        <mesh geometry={data.barrierGeo}>
          <meshStandardMaterial
            color="#b5b3ae"
            roughness={0.95}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
      {pylonMesh && <primitive object={pylonMesh} />}
      {capMesh && <primitive object={capMesh} />}
    </group>
  );
}
