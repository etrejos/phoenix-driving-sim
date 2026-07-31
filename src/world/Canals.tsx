import { useMemo } from "react";
import * as THREE from "three";
import { CITY, useCityVersion } from "./cityModel";
import { ribbonGeometry, mergeGeometries } from "./geometry";

/** Irrigation canals: dirt embankment ribbon + a slower-moving water ribbon. */
export function Canals() {
  const cv = useCityVersion();
  const meshes = useMemo(() => {
    void cv;
    const bank: THREE.BufferGeometry[] = [];
    const water: THREE.BufferGeometry[] = [];
    for (const c of CITY.canals) {
      if (c.points.length < 2) continue;
      bank.push(ribbonGeometry(c.points, 16, 0.04));
      water.push(ribbonGeometry(c.points, 9.5, 0.12));
    }
    const out: THREE.Mesh[] = [];
    if (bank.length) {
      const m = new THREE.Mesh(
        mergeGeometries(bank),
        new THREE.MeshStandardMaterial({ color: "#9b8b70", roughness: 1 }),
      );
      m.receiveShadow = true;
      out.push(m);
    }
    if (water.length) {
      out.push(
        new THREE.Mesh(
          mergeGeometries(water),
          new THREE.MeshStandardMaterial({
            color: "#3f6f63",
            roughness: 0.22,
            metalness: 0.35,
          }),
        ),
      );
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
