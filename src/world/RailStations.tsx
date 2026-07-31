import { useMemo } from "react";
import * as THREE from "three";
import { CITY, useCityVersion } from "./cityModel";
import { mergeGeometries } from "./geometry";

/** Valley Metro station platforms: concrete pad + canopy at each fetched
 *  station node, oriented along the nearest rail segment. */
export function RailStations() {
  const cv = useCityVersion();
  const meshes = useMemo(() => {
    void cv;
    if (!CITY.stops.length || !CITY.rail.length) return [];
    const pads: THREE.BufferGeometry[] = [];
    const roofs: THREE.BufferGeometry[] = [];
    const posts: THREE.BufferGeometry[] = [];

    for (const st of CITY.stops) {
      // nearest rail segment gives the platform orientation
      let bestD = Infinity,
        ang = 0;
      for (const rw of CITY.rail) {
        for (let i = 0; i < rw.points.length - 1; i++) {
          const a = rw.points[i],
            b = rw.points[i + 1];
          const mx = (a.x + b.x) / 2,
            mz = (a.z + b.z) / 2;
          const d = Math.hypot(mx - st.x, mz - st.z);
          if (d < bestD) {
            bestD = d;
            ang = Math.atan2(b.x - a.x, b.z - a.z);
          }
        }
      }
      if (bestD > 20) continue; // station too far from a rendered track

      // concrete pad
      const pad = new THREE.BoxGeometry(3.4, 0.32, 14);
      pad.rotateY(ang);
      pad.translate(st.x, 0.16, st.z);
      pads.push(pad);
      // canopy roof
      const roof = new THREE.BoxGeometry(3.0, 0.16, 6.4);
      roof.rotateY(ang);
      roof.translate(st.x, 3.05, st.z);
      roofs.push(roof);
      // canopy posts (4 corners)
      const fx = Math.sin(ang),
        fz = Math.cos(ang);
      const rx = fz,
        rz = -fx;
      for (const [su, sv] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        const post = new THREE.CylinderGeometry(0.07, 0.07, 3.0, 6);
        post.translate(
          st.x + rx * su * 1.25 + fx * sv * 2.8,
          1.5,
          st.z + rz * su * 1.25 + fz * sv * 2.8,
        );
        posts.push(post);
      }
    }

    const out: THREE.Mesh[] = [];
    if (pads.length)
      out.push(
        new THREE.Mesh(
          mergeGeometries(pads),
          new THREE.MeshStandardMaterial({ color: "#b5b0a6", roughness: 0.95 }),
        ),
      );
    if (roofs.length)
      out.push(
        new THREE.Mesh(
          mergeGeometries(roofs),
          new THREE.MeshStandardMaterial({
            color: "#0e8fa3",
            roughness: 0.5,
            metalness: 0.3,
          }),
        ),
      );
    if (posts.length)
      out.push(
        new THREE.Mesh(
          mergeGeometries(posts),
          new THREE.MeshStandardMaterial({ color: "#5a5d60", roughness: 0.7 }),
        ),
      );
    return out;
  }, [cv]);

  return (
    <group>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}
