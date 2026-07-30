import { useMemo } from "react";
import * as THREE from "three";
import { HERITAGE_PLAZA } from "./cityModel";
import { mergeGeometries } from "./geometry";

const TENT_COLORS = ["#e8e4da", "#0e8fa3", "#c0563a", "#e8e4da", "#5a8a5a"];
const TENT_OFFSETS: [number, number][] = [
  [-18, 7],
  [-9, 14],
  [1, 17],
  [11, 13],
  [19, 5],
];
const TABLE_OFFSETS: [number, number][] = [
  [-12, -6],
  [0, -10],
  [12, -5],
];

/** Heritage Square museum plaza: vendor canopy tents + picnic tables for the
 *  always-on plaza event. */
export function Plaza() {
  const meshes = useMemo(() => {
    const canopies: THREE.BufferGeometry[][] = TENT_COLORS.map(() => []);
    const poles: THREE.BufferGeometry[] = [];
    const tables: THREE.BufferGeometry[] = [];

    TENT_OFFSETS.forEach(([ox, oz], i) => {
      const cx = HERITAGE_PLAZA.x + ox,
        cz = HERITAGE_PLAZA.z + oz;
      const rot = (i * 0.7) % Math.PI;
      // canopy: shallow 4-sided pyramid
      const cap = new THREE.ConeGeometry(2.1, 0.9, 4);
      cap.rotateY(rot + Math.PI / 4);
      cap.translate(cx, 2.65, cz);
      canopies[i].push(cap);
      // poles at the corners
      for (const [px, pz] of [
        [-1.3, -1.3],
        [1.3, -1.3],
        [-1.3, 1.3],
        [1.3, 1.3],
      ]) {
        const pole = new THREE.CylinderGeometry(0.05, 0.05, 2.3, 6);
        pole.translate(cx + px, 1.15, cz + pz);
        poles.push(pole);
      }
      // a table under each tent
      const table = new THREE.BoxGeometry(1.8, 0.1, 0.9);
      table.rotateY(rot);
      table.translate(cx, 0.75, cz);
      tables.push(table);
      const legs = new THREE.BoxGeometry(1.5, 0.7, 0.6);
      legs.rotateY(rot);
      legs.translate(cx, 0.35, cz);
      tables.push(legs);
    });

    for (const [ox, oz] of TABLE_OFFSETS) {
      const table = new THREE.BoxGeometry(2.0, 0.12, 1.0);
      table.translate(HERITAGE_PLAZA.x + ox, 0.75, HERITAGE_PLAZA.z + oz);
      tables.push(table);
      const legs = new THREE.BoxGeometry(1.7, 0.7, 0.7);
      legs.translate(HERITAGE_PLAZA.x + ox, 0.35, HERITAGE_PLAZA.z + oz);
      tables.push(legs);
    }

    const out: THREE.Mesh[] = [];
    canopies.forEach((geos, i) => {
      if (!geos.length) return;
      const m = new THREE.Mesh(
        mergeGeometries(geos),
        new THREE.MeshStandardMaterial({
          color: TENT_COLORS[i],
          roughness: 0.85,
          side: THREE.DoubleSide,
        }),
      );
      m.castShadow = true;
      out.push(m);
    });
    if (poles.length)
      out.push(
        new THREE.Mesh(
          mergeGeometries(poles),
          new THREE.MeshStandardMaterial({ color: "#6a6d70", roughness: 0.6 }),
        ),
      );
    if (tables.length)
      out.push(
        new THREE.Mesh(
          mergeGeometries(tables),
          new THREE.MeshStandardMaterial({ color: "#7a5c40", roughness: 0.85 }),
        ),
      );
    return out;
  }, []);

  return (
    <group>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}
