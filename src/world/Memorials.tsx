import { useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "./geometry";

// Wesley Bolin Memorial Plaza, on the capitol mall grounds between the
// State Capitol (-2149, 365) and the Courts Building (-1702, 422).
const PLAZA = { x: -1900, z: 370 };

/** USS Arizona anchor + gun barrel, obelisks, and flag poles. */
export function Memorials() {
  const meshes = useMemo(() => {
    const steel: THREE.BufferGeometry[] = [];
    const stone: THREE.BufferGeometry[] = [];
    const plinth: THREE.BufferGeometry[] = [];

    // --- USS Arizona anchor (dark steel on a concrete pad) ---
    const ax = PLAZA.x + 25,
      az = PLAZA.z - 22;
    const pad = new THREE.BoxGeometry(5, 0.5, 5);
    pad.translate(ax, 0.25, az);
    plinth.push(pad);
    const stock = new THREE.BoxGeometry(0.5, 4.6, 0.5);
    stock.translate(ax, 2.8, az);
    steel.push(stock);
    // crown arc (the curved arms)
    const arms = new THREE.TorusGeometry(1.5, 0.28, 8, 18, Math.PI);
    arms.rotateZ(Math.PI);
    arms.translate(ax, 2.2, az);
    steel.push(arms);
    // flukes
    for (const s of [-1, 1]) {
      const fluke = new THREE.ConeGeometry(0.5, 1.0, 6);
      fluke.rotateZ(s * 1.1);
      fluke.translate(ax + s * 1.5, 2.5, az);
      steel.push(fluke);
    }
    // anchor ring
    const ring = new THREE.TorusGeometry(0.45, 0.14, 8, 14);
    ring.translate(ax, 5.3, az);
    steel.push(ring);

    // --- 14" gun barrel (angled up off a low mount) ---
    const gx = PLAZA.x + 5,
      gz = PLAZA.z + 16;
    const mount = new THREE.BoxGeometry(3.4, 1.1, 3.4);
    mount.translate(gx, 0.55, gz);
    plinth.push(mount);
    const barrel = new THREE.CylinderGeometry(0.22, 0.3, 7.5, 10);
    barrel.rotateZ(-1.15);
    barrel.rotateY(0.6);
    barrel.translate(gx + 2.2, 2.6, gz);
    steel.push(barrel);

    // --- obelisks (granite memorials) ---
    for (const [ox, oz] of [
      [70, -12],
      [-30, -42],
    ] as const) {
      const x = PLAZA.x + ox,
        z = PLAZA.z + oz;
      const base = new THREE.BoxGeometry(2.6, 1.0, 2.6);
      base.translate(x, 0.5, z);
      plinth.push(base);
      const shaft = new THREE.CylinderGeometry(0.55, 0.95, 5.5, 4);
      shaft.rotateY(Math.PI / 4);
      shaft.translate(x, 3.75, z);
      stone.push(shaft);
      const cap = new THREE.ConeGeometry(0.62, 0.9, 4);
      cap.rotateY(Math.PI / 4);
      cap.translate(x, 6.95, z);
      stone.push(cap);
    }

    // --- flag poles (circle of three) ---
    for (const [fx, fz] of [
      [38, 8],
      [45, 2],
      [52, 8],
    ] as const) {
      const x = PLAZA.x + fx,
        z = PLAZA.z + fz;
      const fpad = new THREE.CylinderGeometry(0.6, 0.7, 0.4, 10);
      fpad.translate(x, 0.2, z);
      plinth.push(fpad);
      const pole = new THREE.CylinderGeometry(0.07, 0.09, 9, 8);
      pole.translate(x, 4.9, z);
      steel.push(pole);
      const finial = new THREE.SphereGeometry(0.16, 8, 8);
      finial.translate(x, 9.5, z);
      steel.push(finial);
      // stiff pennant hint: small flag slab near the top
      const flag = new THREE.BoxGeometry(1.4, 0.9, 0.05);
      flag.translate(x + 0.75, 8.9, z);
      stone.push(flag);
    }

    const out: THREE.Mesh[] = [];
    const add = (
      geos: THREE.BufferGeometry[],
      color: string,
      roughness: number,
      metalness: number,
    ) => {
      if (!geos.length) return;
      const m = new THREE.Mesh(
        mergeGeometries(geos),
        new THREE.MeshStandardMaterial({ color, roughness, metalness }),
      );
      m.castShadow = true;
      out.push(m);
    };
    add(steel, "#2f3438", 0.5, 0.8);
    add(stone, "#8d8d90", 0.85, 0.05);
    add(plinth, "#b8b2a6", 0.95, 0.0);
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
