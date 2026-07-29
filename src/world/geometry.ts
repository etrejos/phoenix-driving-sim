import * as THREE from "three";
import type { Vec2 } from "./cityModel";

/** Build a flat ribbon (triangle strip) following a polyline on the XZ plane. */
export function ribbonGeometry(
  pts: Vec2[],
  width: number,
  y: number,
): THREE.BufferGeometry {
  const n = pts.length;
  if (n < 2) return new THREE.BufferGeometry();
  const positions = new Float32Array(n * 2 * 3);
  const indices: number[] = [];
  const half = width / 2;

  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(n - 1, i + 1)];
    let dx = pNext.x - pPrev.x,
      dz = pNext.z - pPrev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    // normal (left): (dz, -dx)
    const nx = dz,
      nz = -dx;
    positions[i * 2 * 3 + 0] = p.x + nx * half;
    positions[i * 2 * 3 + 1] = y;
    positions[i * 2 * 3 + 2] = p.z + nz * half;
    positions[(i * 2 + 1) * 3 + 0] = p.x - nx * half;
    positions[(i * 2 + 1) * 3 + 1] = y;
    positions[(i * 2 + 1) * 3 + 2] = p.z - nz * half;
    if (i < n - 1) {
      const a = i * 2,
        b = i * 2 + 1,
        c = i * 2 + 2,
        d = i * 2 + 3;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Merge several simple geometries (indexed or not) into one indexed geometry. */
export function mergeGeometries(
  geos: THREE.BufferGeometry[],
): THREE.BufferGeometry {
  let vCount = 0,
    iCount = 0;
  for (const g of geos) {
    const c = g.getAttribute("position").count;
    vCount += c;
    iCount += g.getIndex() ? g.getIndex()!.count : c;
  }
  const positions = new Float32Array(vCount * 3);
  const indices = new Uint32Array(iCount);
  let vOff = 0,
    iOff = 0;
  for (const g of geos) {
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    positions.set(pos.array as Float32Array, vOff * 3);
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++)
        indices[iOff + i] = idx.getX(i) + vOff;
      iOff += idx.count;
    } else {
      for (let i = 0; i < pos.count; i++) indices[iOff + i] = i + vOff;
      iOff += pos.count;
    }
    vOff += pos.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeVertexNormals();
  return merged;
}

/** A flat filled circle on the XZ plane. */
export function discGeometry(
  x: number,
  z: number,
  radius: number,
  y: number,
  segments = 20,
): THREE.BufferGeometry {
  const geo = new THREE.CircleGeometry(radius, segments);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, y, z);
  return geo;
}
