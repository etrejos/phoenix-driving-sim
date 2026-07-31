import { useMemo } from "react";
import * as THREE from "three";
import { CITY, useCityVersion, type Vec2 } from "./cityModel";
import { mergeGeometries } from "./geometry";

/** Intersection point of segments ab and cd, or null. */
function segX(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const rX = b.x - a.x,
    rZ = b.z - a.z;
  const sX = d.x - c.x,
    sZ = d.z - c.z;
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((c.x - a.x) * sZ - (c.z - a.z) * sX) / denom;
  const u = ((c.x - a.x) * rZ - (c.z - a.z) * rX) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: a.x + t * rX, z: a.z + t * rZ };
}

interface Crossing {
  x: number;
  z: number;
  angle: number; // road tangent direction
  width: number;
}

function findCrossings(): Crossing[] {
  const out: Crossing[] = [];
  for (const rw of CITY.freightRail) {
    for (let i = 0; i < rw.points.length - 1; i++) {
      const a = rw.points[i],
        b = rw.points[i + 1];
      const rMinX = Math.min(a.x, b.x) - 1,
        rMaxX = Math.max(a.x, b.x) + 1;
      const rMinZ = Math.min(a.z, b.z) - 1,
        rMaxZ = Math.max(a.z, b.z) + 1;
      for (const road of CITY.roads) {
        if (road.kind === "service") continue;
        // cheap bbox reject on the road
        let hit = false;
        for (let j = 0; j < road.points.length - 1 && !hit; j++) {
          const c = road.points[j],
            d = road.points[j + 1];
          if (Math.max(c.x, d.x) < rMinX || Math.min(c.x, d.x) > rMaxX)
            continue;
          if (Math.max(c.z, d.z) < rMinZ || Math.min(c.z, d.z) > rMaxZ)
            continue;
          const p = segX(a, b, c, d);
          if (!p) continue;
          const ang = Math.atan2(d.x - c.x, d.z - c.z);
          if (
            !out.some((o) => Math.hypot(o.x - p.x, o.z - p.z) < 20) &&
            out.length < 14
          ) {
            out.push({ x: p.x, z: p.z, angle: ang, width: road.width });
          }
          hit = true;
        }
      }
    }
  }
  return out;
}

/** Crossbuck posts (white X on a post) on both sides of the road at each
 *  freight-rail crossing. */
export function FreightCrossings() {
  const cv = useCityVersion();
  const mesh = useMemo(() => {
    void cv;
    const crossings = findCrossings();
    if (!crossings.length) return null;
    const geos: THREE.BufferGeometry[] = [];
    for (const c of crossings) {
      const tx = Math.sin(c.angle),
        tz = Math.cos(c.angle);
      for (const side of [-1, 1]) {
        const px = c.x + tx * side * (c.width / 2 + 1.3);
        const pz = c.z + tz * side * (c.width / 2 + 1.3);
        const post = new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6);
        post.translate(px, 1.3, pz);
        geos.push(post);
        // X blades face along the road
        for (const rot of [Math.PI / 4, -Math.PI / 4]) {
          const blade = new THREE.BoxGeometry(1.15, 0.16, 0.05);
          blade.rotateZ(rot);
          blade.rotateY(c.angle + (side < 0 ? Math.PI : 0));
          blade.translate(px, 2.45, pz);
          geos.push(blade);
        }
      }
    }
    const m = new THREE.Mesh(
      mergeGeometries(geos),
      new THREE.MeshStandardMaterial({
        color: "#e8e6e0",
        roughness: 0.5,
        emissive: "#777777",
        emissiveIntensity: 0.12,
      }),
    );
    m.castShadow = true;
    return m;
  }, [cv]);

  if (!mesh) return null;
  return <primitive object={mesh} />;
}
