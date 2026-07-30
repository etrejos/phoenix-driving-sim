import { useMemo } from "react";
import * as THREE from "three";
import { CITY, type Vec2 } from "./cityModel";
import { ribbonGeometry, mergeGeometries, discGeometry } from "./geometry";

const ASPHALT = "#50505a";
const ASPHALT_LIGHT = "#585862";
const DIRT = "#8a6f4d";
const MARKING_YELLOW = "#c9a227";
const MARKING_WHITE = "#d8d8d2";
const BIKE_GREEN = "#1f7a4d";

/** Shift a polyline laterally by `off` meters (perpendicular to local direction). */
function offsetPolyline(pts: Vec2[], off: number): Vec2[] {
  return pts.map((p, i) => {
    const pPrev = pts[Math.max(0, i - 1)];
    const pNext = pts[Math.min(pts.length - 1, i + 1)];
    const dx = pNext.x - pPrev.x,
      dz = pNext.z - pPrev.z;
    const len = Math.hypot(dx, dz) || 1;
    return { x: p.x + (dz / len) * off, z: p.z - (dx / len) * off };
  });
}

function dist(a: Vec2, b: Vec2) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Dashes along a polyline, skipping near junctions. Returns box transforms. */
function dashesAlong(
  pts: Vec2[],
  dashLen: number,
  gap: number,
  skip: (p: Vec2) => boolean,
) {
  const out: { x: number; z: number; angle: number }[] = [];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1],
      b = pts[i];
    const segLen = dist(a, b);
    const ux = (b.x - a.x) / (segLen || 1),
      uz = (b.z - a.z) / (segLen || 1);
    let s = carry;
    while (s + dashLen <= segLen) {
      const mx = a.x + ux * (s + dashLen / 2);
      const mz = a.z + uz * (s + dashLen / 2);
      if (!skip({ x: mx, z: mz })) {
        out.push({ x: mx, z: mz, angle: Math.atan2(ux, uz) });
      }
      s += dashLen + gap;
    }
    carry = Math.max(0, s - segLen);
  }
  return out;
}

export function Roads() {
  const {
    roadGeo,
    pathGeo,
    junctionGeo,
    railGeo,
    bikeGeo,
    dashTransforms,
    crosswalkTransforms,
  } = useMemo(() => {
    // Road ribbons (preserve trails get their own dirt mesh)
    const roadGeos: THREE.BufferGeometry[] = [];
    const pathGeos: THREE.BufferGeometry[] = [];
    for (const r of CITY.roads) {
      if (r.kind === "path")
        pathGeos.push(ribbonGeometry(r.points, r.width, 0.018));
      else roadGeos.push(ribbonGeometry(r.points, r.width, 0.02));
    }
    const roadGeo = mergeGeometries(roadGeos);
    const pathGeo = pathGeos.length ? mergeGeometries(pathGeos) : null;

    // Junction discs (slightly lighter asphalt patches)
    const jGeos = CITY.junctions.map((j) =>
      discGeometry(j.x, j.z, j.radius + 1.5, 0.028, 24),
    );
    const junctionGeo = mergeGeometries(jGeos);

    // Light rail + freight spur tracks: pairs of thin steel ribbons
    const railGeos: THREE.BufferGeometry[] = [];
    for (const rw of [...CITY.rail, ...CITY.freightRail]) {
      for (const off of [-0.72, 0.72]) {
        const shifted = rw.points.map((p, i) => {
          const pPrev = rw.points[Math.max(0, i - 1)];
          const pNext = rw.points[Math.min(rw.points.length - 1, i + 1)];
          let dx = pNext.x - pPrev.x,
            dz = pNext.z - pPrev.z;
          const len = Math.hypot(dx, dz) || 1;
          return { x: p.x + (dz / len) * off, z: p.z - (dx / len) * off };
        });
        railGeos.push(ribbonGeometry(shifted, 0.16, 0.035));
      }
    }
    const railGeo = railGeos.length ? mergeGeometries(railGeos) : null;

    // Protected bike lanes: green paint bands near both road edges
    const bikeGeos: THREE.BufferGeometry[] = [];
    for (const r of CITY.roads) {
      if (!r.cycleway || r.cycleway === "shared_lane" || r.cycleway === "no")
        continue;
      const off = r.width / 2 - 1.9;
      if (off < 2) continue;
      bikeGeos.push(ribbonGeometry(offsetPolyline(r.points, off), 1.6, 0.045));
      if (r.cycleway !== "left")
        bikeGeos.push(
          ribbonGeometry(offsetPolyline(r.points, -off), 1.6, 0.045),
        );
    }
    const bikeGeo = bikeGeos.length ? mergeGeometries(bikeGeos) : null;

    // Center-line dashes on two-way roads (skip inside junctions)
    const nearJunction = (p: Vec2) =>
      CITY.junctions.some(
        (j) => Math.hypot(p.x - j.x, p.z - j.z) < j.radius + 3,
      );
    const dashTransforms: { x: number; z: number; angle: number }[] = [];
    for (const r of CITY.roads) {
      if (r.oneway !== 0 || r.kind === "service" || r.kind === "path") continue;
      dashTransforms.push(...dashesAlong(r.points, 2.4, 4.5, nearJunction));
    }

    // Crosswalk stripes at signal clusters (grid city: 4 cardinal approaches)
    const crosswalkTransforms: { x: number; z: number; angle: number }[] = [];
    for (const c of CITY.clusters) {
      // find roads near cluster to size the crosswalks
      const near = CITY.roads.filter((r) =>
        r.points.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 30),
      );
      const w = Math.max(10, ...near.map((r) => r.width));
      const arms: { dx: number; dz: number; across: "x" | "z" }[] = [
        { dx: 0, dz: -1, across: "x" }, // north arm, stripes run E-W
        { dx: 0, dz: 1, across: "x" },
        { dx: -1, dz: 0, across: "z" },
        { dx: 1, dz: 0, across: "z" },
      ];
      for (const arm of arms) {
        const cxp = c.x + arm.dx * (w / 2 + 2.5);
        const czp = c.z + arm.dz * (w / 2 + 2.5);
        const stripes = Math.floor(w / 1.4);
        for (let i = 0; i < stripes; i++) {
          const t = (i - (stripes - 1) / 2) * 1.4;
          crosswalkTransforms.push({
            x: cxp + (arm.across === "x" ? t : 0),
            z: czp + (arm.across === "x" ? 0 : t),
            angle: arm.across === "x" ? Math.PI / 2 : 0,
          });
        }
      }
    }

    return {
      roadGeo,
      pathGeo,
      junctionGeo,
      railGeo,
      bikeGeo,
      dashTransforms,
      crosswalkTransforms,
    };
  }, []);

  const dashMesh = useMemo(() => {
    const geo = new THREE.BoxGeometry(0.18, 0.02, 2.4);
    const mat = new THREE.MeshStandardMaterial({
      color: MARKING_YELLOW,
      roughness: 0.8,
    });
    const m = new THREE.InstancedMesh(geo, mat, dashTransforms.length);
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    dashTransforms.forEach((d, i) => {
      q.setFromAxisAngle(up, d.angle);
      mtx.compose(
        new THREE.Vector3(d.x, 0.04, d.z),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      m.setMatrixAt(i, mtx);
    });
    m.instanceMatrix.needsUpdate = true;
    return m;
  }, [dashTransforms]);

  const crosswalkMesh = useMemo(() => {
    const geo = new THREE.BoxGeometry(2.2, 0.02, 0.55);
    const mat = new THREE.MeshStandardMaterial({
      color: MARKING_WHITE,
      roughness: 0.8,
    });
    const m = new THREE.InstancedMesh(geo, mat, crosswalkTransforms.length);
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    crosswalkTransforms.forEach((d, i) => {
      q.setFromAxisAngle(up, d.angle);
      mtx.compose(
        new THREE.Vector3(d.x, 0.04, d.z),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      m.setMatrixAt(i, mtx);
    });
    m.instanceMatrix.needsUpdate = true;
    return m;
  }, [crosswalkTransforms]);

  return (
    <group>
      <mesh geometry={roadGeo} receiveShadow>
        <meshStandardMaterial color={ASPHALT} roughness={0.94} />
      </mesh>
      <mesh geometry={junctionGeo} receiveShadow>
        <meshStandardMaterial color={ASPHALT_LIGHT} roughness={0.94} />
      </mesh>
      {railGeo && (
        <mesh geometry={railGeo}>
          <meshStandardMaterial
            color="#7a7d82"
            metalness={0.8}
            roughness={0.35}
          />
        </mesh>
      )}
      {bikeGeo && (
        <mesh geometry={bikeGeo} receiveShadow>
          <meshStandardMaterial color={BIKE_GREEN} roughness={0.9} />
        </mesh>
      )}
      {pathGeo && (
        <mesh geometry={pathGeo} receiveShadow>
          <meshStandardMaterial color={DIRT} roughness={1} />
        </mesh>
      )}
      <primitive object={dashMesh} />
      <primitive object={crosswalkMesh} />
    </group>
  );
}
