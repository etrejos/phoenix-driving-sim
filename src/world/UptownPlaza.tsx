import { useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "./geometry";

// Uptown Plaza shopping center, NE corner of Central & Camelback.
// The retail row itself renders from OSM footprints (See's Candies & co.
// at z ~ -6470); this adds the 1950s pylon sign at the corner.
const SIGN = { x: 300, z: -6448 };

/** 1950s pylon sign facing the Camelback arterial. */
export function UptownPlaza() {
  const meshes = useMemo(() => {
    const sign: THREE.BufferGeometry[] = [];
    const pole = new THREE.CylinderGeometry(0.5, 0.6, 13, 10);
    pole.translate(SIGN.x, 6.5, SIGN.z);
    sign.push(pole);
    const board = new THREE.BoxGeometry(7.5, 4.5, 0.7);
    board.translate(SIGN.x, 13.5, SIGN.z);
    sign.push(board);
    const crown = new THREE.BoxGeometry(8.1, 0.6, 1.0);
    crown.translate(SIGN.x, 15.9, SIGN.z);
    sign.push(crown);

    const m = new THREE.Mesh(
      mergeGeometries(sign),
      new THREE.MeshStandardMaterial({ color: "#3d5a80", roughness: 0.6 }),
    );
    m.castShadow = true;
    return [m];
  }, []);

  return (
    <group>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}
