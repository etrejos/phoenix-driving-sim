import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, useCityVersion, type Vec2 } from "./cityModel";
import { mergeGeometries } from "./geometry";
import { dayNight } from "./dayNight";

const CORE = { x0: 13300, x1: 14600, z0: -5050, z1: -4300 };
const NEON = ["#ff4fa3", "#38e6e0", "#ffd76a", "#8dff57"];

/** Sample points every `step` metres along a polyline (with normals). */
function samplePolyline(pts: Vec2[], step: number) {
  const out: { p: Vec2; nx: number; nz: number }[] = [];
  let acc = step * 0.5;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i],
      b = pts[i + 1];
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len,
      uz = dz / len;
    let d = acc;
    while (d < len) {
      out.push({
        p: { x: a.x + ux * d, z: a.z + uz * d },
        nx: -uz,
        nz: ux,
      });
      d += step;
    }
    acc = d - len;
  }
  return out;
}

/** Old Town Scottsdale nightlife: neon storefront signs + string lights
 *  over Main St. Glows only at night. */
export function OldTownLights() {
  const cv = useCityVersion();
  const groupRef = useRef<THREE.Group>(null);

  const meshes = useMemo(() => {
    void cv;
    const neonByColor: THREE.BufferGeometry[][] = NEON.map(() => []);
    const bulbs: THREE.BufferGeometry[] = [];
    const wires: THREE.BufferGeometry[] = [];
    for (const r of CITY.roads) {
      if (!r.name || !/Main Street/.test(r.name)) continue;
      const pts = r.points.filter(
        (p) => p.x > CORE.x0 - 40 && p.x < CORE.x1 + 40,
      );
      if (pts.length < 2) continue;
      // neon storefront signs every ~32m, both sides
      let k = 0;
      for (const s of samplePolyline(pts, 32)) {
        k++;
        const side = k % 2 === 0 ? 1 : -1;
        const gx = s.p.x + s.nx * side * 10.5;
        const gz = s.p.z + s.nz * side * 10.5;
        const sign = new THREE.BoxGeometry(3.1, 1.05, 0.22);
        sign.rotateY(Math.atan2(s.nx, s.nz));
        sign.translate(gx, 4.6 + (k % 3) * 0.9, gz);
        neonByColor[k % NEON.length].push(sign);
      }
      // string lights across the street every ~52m
      for (const s of samplePolyline(pts, 52)) {
        const half = 12;
        const nBulbs = 9;
        for (let i = 0; i < nBulbs; i++) {
          const t = i / (nBulbs - 1);
          const off = (t - 0.5) * 2 * half;
          const sag = Math.sin(t * Math.PI) * -1.1;
          const bx = s.p.x + s.nx * off;
          const bz = s.p.z + s.nz * off;
          const bulb = new THREE.SphereGeometry(0.11, 6, 6);
          bulb.translate(bx, 6.6 + sag, bz);
          bulbs.push(bulb);
          if (i > 0) {
            // wire segment (thin box between bulbs)
            const pt = (j: number) => {
              const tj = j / (nBulbs - 1);
              const oj = (tj - 0.5) * 2 * half;
              return {
                x: s.p.x + s.nx * oj,
                y: 6.6 + Math.sin(tj * Math.PI) * -1.1,
                z: s.p.z + s.nz * oj,
              };
            };
            const p0 = pt(i - 1),
              p1 = pt(i);
            const mx = (p0.x + p1.x) / 2,
              my = (p0.y + p1.y) / 2,
              mz = (p0.z + p1.z) / 2;
            const len = Math.hypot(p1.x - p0.x, p1.y - p0.y, p1.z - p0.z);
            const wire = new THREE.BoxGeometry(0.03, 0.03, len);
            wire.rotateY(Math.atan2(p1.x - p0.x, p1.z - p0.z));
            wire.rotateX(
              Math.atan2(p0.y - p1.y, Math.hypot(p1.x - p0.x, p1.z - p0.z)),
            );
            wire.translate(mx, my, mz);
            wires.push(wire);
          }
        }
      }
    }
    const out: THREE.Mesh[] = [];
    neonByColor.forEach((geos, i) => {
      if (!geos.length) return;
      out.push(
        new THREE.Mesh(
          mergeGeometries(geos),
          new THREE.MeshBasicMaterial({ color: NEON[i] }),
        ),
      );
    });
    if (bulbs.length) {
      out.push(
        new THREE.Mesh(
          mergeGeometries(bulbs),
          new THREE.MeshBasicMaterial({ color: "#ffe9b0" }),
        ),
      );
    }
    if (wires.length) {
      out.push(
        new THREE.Mesh(
          mergeGeometries(wires),
          new THREE.MeshBasicMaterial({ color: "#1c1c1c" }),
        ),
      );
    }
    return out;
  }, [cv]);

  useFrame(() => {
    const g = groupRef.current;
    if (!g) return;
    const t = dayNight.t;
    g.visible = t < 5.4 || t > 19.0; // nightlife hours
  });

  return (
    <group ref={groupRef}>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}
