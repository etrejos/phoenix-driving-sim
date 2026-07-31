import { useMemo } from "react";
import * as THREE from "three";
import { CITY, useCityVersion } from "./cityModel";
import { mergeGeometries } from "./geometry";

/** Monotone-chain convex hull over {x,z} points. */
function convexHull(
  pts: { x: number; z: number }[],
): { x: number; z: number }[] {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.z - b.z);
  if (p.length < 3) return p;
  const cross = (
    o: { x: number; z: number },
    a: { x: number; z: number },
    b: { x: number; z: number },
  ) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: { x: number; z: number }[] = [];
  for (const q of p) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0
    )
      lower.pop();
    lower.push(q);
  }
  const upper: { x: number; z: number }[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0
    )
      upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

interface P2 {
  x: number;
  z: number;
}

/** Point-in-convex-polygon (hull edges are consistently oriented). */
function inHull(hull: P2[], p: P2): boolean {
  let sign = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i],
      b = hull[(i + 1) % hull.length];
    const c = (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
    if (c === 0) continue;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function distToSeg(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const l2 = dx * dx + dz * dz;
  let t = l2 ? ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
}

/** Rasterize the lake's convex hull to a grid; carve cells near road
 *  corridors so bridges and shore roads stay dry. */
function gridGeometry(
  hull: P2[],
  roads: { points: P2[] }[],
): THREE.BufferGeometry | null {
  if (hull.length < 3) return null;
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const p of hull) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const roadSegs: [P2, P2][] = [];
  for (const r of roads) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const a = r.points[i],
        b = r.points[i + 1];
      if (
        Math.max(a.x, b.x) < minX - 20 ||
        Math.min(a.x, b.x) > maxX + 20 ||
        Math.max(a.z, b.z) < minZ - 20 ||
        Math.min(a.z, b.z) > maxZ + 20
      )
        continue;
      roadSegs.push([a, b]);
    }
  }

  const CELL = 30;
  const CARVE = 14;
  const cells = new Set<string>();
  const key = (ix: number, iz: number) => `${ix},${iz}`;
  for (let x = minX + CELL / 2; x < maxX; x += CELL) {
    for (let z = minZ + CELL / 2; z < maxZ; z += CELL) {
      const p = { x, z };
      if (!inHull(hull, p)) continue;
      let near = false;
      for (const [a, b] of roadSegs) {
        if (distToSeg(p, a, b) < CARVE) {
          near = true;
          break;
        }
      }
      if (near) continue;
      cells.add(key(Math.round(x / CELL), Math.round(z / CELL)));
    }
  }

  // emit a quad for each cell (merge-wise: only top edges between present cells)
  const pos: number[] = [];
  const idx: number[] = [];
  let vi = 0;
  for (const k of cells) {
    const [ix, iz] = k.split(",").map(Number);
    const x0 = ix * CELL - CELL / 2,
      x1 = ix * CELL + CELL / 2,
      z0 = iz * CELL - CELL / 2,
      z1 = iz * CELL + CELL / 2;
    pos.push(x0, 0.45, z0, x0, 0.45, z1, x1, 0.45, z0, x1, 0.45, z1);
    idx.push(vi, vi + 1, vi + 2, vi + 1, vi + 3, vi + 2);
    vi += 4;
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Tempe Town Lake (water rings from OSM) + Tempe Butte ("A" Mountain)
 *  north of the Mill Ave bridge. */
export function TempeLake() {
  const cv = useCityVersion();
  const { waterMesh, butteGroup } = useMemo(() => {
    void cv;
    const fills: THREE.BufferGeometry[] = [];
    let lake: {
      name: string | null;
      points: { x: number; z: number }[];
    } | null = null;
    let biggest = 0;
    for (const w of CITY.water) {
      if (w.points.length < 3) continue;
      const isLake = /^Tempe Town Lake$/i.test(w.name ?? "");
      if (isLake) {
        // rasterized hull with road carve-outs (raw ring self-intersects)
        const g = gridGeometry(convexHull(w.points), CITY.roads);
        if (g) fills.push(g);
      } else {
        // small convex-ish ponds/marinas: hull fill
        const ring = convexHull(w.points);
        if (ring.length < 3) continue;
        const shape = new THREE.Shape();
        ring.forEach((p, i) => {
          if (i === 0) shape.moveTo(p.x, -p.z);
          else shape.lineTo(p.x, -p.z);
        });
        shape.closePath();
        const g = new THREE.ShapeGeometry(shape);
        g.rotateX(-Math.PI / 2);
        g.translate(0, 0.45, 0);
        fills.push(g);
      }
      // pick the lake: named match else the biggest ring
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (const p of w.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const area = (maxX - minX) * (maxZ - minZ);
      if (/^Tempe Town Lake$/i.test(w.name ?? "")) {
        lake = { name: w.name, points: w.points };
        biggest = Infinity; // exact name always wins
      } else if (biggest !== Infinity && area > biggest) {
        biggest = area;
        lake = { name: w.name, points: w.points };
      }
    }

    const mergedWater = fills.length ? mergeGeometries(fills) : null;
    const waterMesh = mergedWater
      ? new THREE.Mesh(
          mergedWater,
          new THREE.MeshStandardMaterial({
            color: "#2b6f8f",
            roughness: 0.12,
            metalness: 0.5,
            side: THREE.DoubleSide,
          }),
        )
      : null;
    if (waterMesh) waterMesh.receiveShadow = true;
    (window as unknown as Record<string, unknown>).__tempeWater = {
      fills: fills.length,
      verts: mergedWater?.attributes.position?.count ?? 0,
    };

    // --- Tempe Butte ("A" Mountain): south shore, north end of Mill Ave ---
    let butteGroup: THREE.Group | null = null;
    if (lake) {
      let minX = Infinity,
        maxX = -Infinity,
        minZ = Infinity,
        maxZ = -Infinity;
      for (const p of lake.points) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const bx = minX + (maxX - minX) * 0.28;
      const bz = maxZ + 620;

      const g = new THREE.Group();
      const rockMat = new THREE.MeshStandardMaterial({
        color: "#8a5a40",
        roughness: 0.95,
        flatShading: true,
      });
      const base = new THREE.CylinderGeometry(60, 130, 30, 18, 3);
      const baseMesh = new THREE.Mesh(base, rockMat);
      baseMesh.position.set(bx, 15, bz);
      baseMesh.castShadow = true;
      g.add(baseMesh);
      const top = new THREE.CylinderGeometry(22, 62, 22, 14, 2);
      const topMesh = new THREE.Mesh(top, rockMat);
      topMesh.position.set(bx - 12, 39, bz + 8);
      topMesh.castShadow = true;
      g.add(topMesh);

      // gold "A" on the south face, tilted toward the road
      const goldMat = new THREE.MeshStandardMaterial({
        color: "#ffc627", // ASU gold
        roughness: 0.4,
        metalness: 0.3,
      });
      const a = new THREE.Group();
      const legL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 14, 0.6), goldMat);
      legL.rotation.z = 0.28;
      legL.position.x = -3.4;
      const legR = legL.clone();
      legR.rotation.z = -0.28;
      legR.position.x = 3.4;
      const bar = new THREE.Mesh(new THREE.BoxGeometry(6.4, 1.6, 0.6), goldMat);
      bar.position.y = -1.8;
      a.add(legL, legR, bar);
      a.position.set(bx, 26, bz + 96);
      a.rotation.x = -0.32; // lean back onto the slope
      g.add(a);

      butteGroup = g;
      (window as unknown as Record<string, unknown>).__tempe = {
        water: CITY.water.map((w) => ({ name: w.name, pts: w.points.length })),
        lake: {
          name: lake.name,
          pts: lake.points.length,
          minX: Math.round(minX),
          maxX: Math.round(maxX),
          minZ: Math.round(minZ),
          maxZ: Math.round(maxZ),
        },
        butte: { x: Math.round(bx), z: Math.round(bz) },
      };
    } else {
      (window as unknown as Record<string, unknown>).__tempe = {
        water: CITY.water.map((w) => ({ name: w.name, pts: w.points.length })),
        butte: null,
      };
    }
    return { waterMesh, butteGroup };
  }, [cv]);

  return (
    <group>
      {waterMesh && <primitive object={waterMesh} />}
      {butteGroup && <primitive object={butteGroup} />}
    </group>
  );
}
