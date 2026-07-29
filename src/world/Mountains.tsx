import { useMemo } from "react";
import * as THREE from "three";
import { CITY } from "./cityModel";

/** A distant ridge silhouette: vertical triangle strip along an arc around the city. */
function ridgeGeometry(
  cx: number,
  cz: number,
  radius: number,
  a0: number,
  a1: number,
  baseH: number,
  varH: number,
  seed: number,
  segs = 72,
): THREE.BufferGeometry {
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = a0 + (a1 - a0) * t;
    const x = cx + Math.cos(ang) * radius;
    const z = cz + Math.sin(ang) * radius;
    const n =
      Math.sin(t * 16 + seed) * 0.42 +
      Math.sin(t * 43 + seed * 2.7) * 0.27 +
      Math.sin(t * 6.5 + seed * 1.3) * 0.5;
    const envelope = Math.sin(t * Math.PI) * 0.55 + 0.45;
    const h = baseH + varH * (n * 0.5 + 0.5) * envelope;
    const o = i * 6;
    positions[o] = x; positions[o + 1] = -5; positions[o + 2] = z;
    positions[o + 3] = x; positions[o + 4] = h; positions[o + 5] = z;
    if (i < segs) {
      const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface Ridge {
  geo: THREE.BufferGeometry;
  color: string;
}

/**
 * Phoenix horizon: South Mountain (south), Piestewa/Dreamy Draw (north),
 * Camelback (north-east). Unlit hazy silhouettes softened by fog.
 */
export function Mountains() {
  const ridges = useMemo<Ridge[]>(() => {
    const cx = (CITY.bounds.minX + CITY.bounds.maxX) / 2;
    const cz = (CITY.bounds.minZ + CITY.bounds.maxZ) / 2;
    return [
      { // South Mountain — long, rolling (angle: 0 = +x east, π/2 = +z south)
        geo: ridgeGeometry(cx, cz, 3400, 0.35, 2.75, 120, 220, 3.1),
        color: "#9d8894",
      },
      { // Piestewa Peak area — north
        geo: ridgeGeometry(cx, cz, 3600, -1.65, -0.85, 90, 260, 7.7),
        color: "#93808e",
      },
      { // Camelback — distinct hump to the north-east
        geo: ridgeGeometry(cx, cz, 3200, -0.8, -0.1, 110, 300, 12.9),
        color: "#a08a92",
      },
    ];
  }, []);

  return (
    <group>
      {ridges.map((r, i) => (
        <mesh key={i} geometry={r.geo}>
          <meshBasicMaterial color={r.color} side={THREE.DoubleSide} fog />
        </mesh>
      ))}
    </group>
  );
}
