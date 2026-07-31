import { useMemo } from "react";
import * as THREE from "three";
import { CITY, useCityVersion } from "./cityModel";
import { mergeGeometries } from "./geometry";

// Curb-parked car palette: washed-out desert daily drivers
const COLORS = [
  "#d8d8d8",
  "#8a8f94",
  "#20242a",
  "#8e2f2f",
  "#2f4e8e",
  "#3d7a6a",
];

export function ParkedCars() {
  const cv = useCityVersion();
  const meshes = useMemo(() => {
    void cv;
    const body = new THREE.BoxGeometry(1.86, 0.62, 4.5);
    body.translate(0, 0.55, 0);
    const cabin = new THREE.BoxGeometry(1.64, 0.52, 2.3);
    cabin.translate(0, 1.1, -0.15);
    const geo = mergeGeometries([body, cabin]);

    const groups: { x: number; z: number; heading: number }[][] = COLORS.map(
      () => [],
    );
    for (const p of CITY.parked) groups[p.color].push(p);

    const out: THREE.InstancedMesh[] = [];
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const one = new THREE.Vector3(1, 1, 1);
    for (let c = 0; c < COLORS.length; c++) {
      const list = groups[c];
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(
        geo,
        new THREE.MeshStandardMaterial({
          color: COLORS[c],
          roughness: 0.55,
          metalness: 0.3,
        }),
        list.length,
      );
      list.forEach((p, i) => {
        q.setFromAxisAngle(up, p.heading);
        m4.compose(new THREE.Vector3(p.x, 0, p.z), q, one);
        im.setMatrixAt(i, m4);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = true;
      out.push(im);
    }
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
