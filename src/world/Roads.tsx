import { useMemo, useRef } from "react";
import * as THREE from "three";
import {
  CITY,
  junctionNear,
  roadsNear,
  useCityVersion,
  type Vec2,
} from "./cityModel";
import { ribbonGeometry, mergeGeometries, discGeometry } from "./geometry";

const ASPHALT = "#50505a";
const ASPHALT_LIGHT = "#585862";
const FREEWAY = "#64646d"; // concrete
const DIRT = "#8a6f4d";
const LANE_W = 3.2;
const isFreeway = (kind: string) => kind === "motorway" || kind === "trunk";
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

interface RibbonGroup {
  sig: string;
  road: THREE.BufferGeometry | null;
  freeway: THREE.BufferGeometry | null;
  path: THREE.BufferGeometry | null;
}

/** Global instanced dressing: center dashes + freeway furniture. */
interface DressGroup {
  dash: THREE.InstancedMesh | null;
  fDash: THREE.InstancedMesh | null;
  barrier: THREE.InstancedMesh | null;
  railStrip: THREE.InstancedMesh | null;
  posts: THREE.InstancedMesh | null;
  trusses: THREE.InstancedMesh | null;
  panels: THREE.InstancedMesh | null;
}
function disposeDress(g: DressGroup) {
  for (const k of Object.keys(g) as (keyof DressGroup)[]) g[k]?.dispose();
}

/** Raw dressing transforms, cached per district so only changed districts
 *  recompute; the InstancedMeshes themselves stay global (draw-call count). */
interface DressTransforms {
  sig: string;
  dashT: DressTransform[];
  fDashT: DressTransform[];
  barrierT: DressTransform[];
  railT: DressTransform[];
  gantries: Gantry[];
}

interface DressTransform {
  x: number;
  z: number;
  angle: number;
}

/** Instanced boxes from dash-style transforms (null when empty). */
function instFrom(
  transforms: DressTransform[],
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  y: number,
): THREE.InstancedMesh | null {
  if (!transforms.length) return null;
  const m = new THREE.InstancedMesh(geo, mat, transforms.length);
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  transforms.forEach((d, i) => {
    q.setFromAxisAngle(up, d.angle);
    mtx.compose(new THREE.Vector3(d.x, y, d.z), q, new THREE.Vector3(1, 1, 1));
    m.setMatrixAt(i, mtx);
  });
  m.instanceMatrix.needsUpdate = true;
  return m;
}

interface Gantry {
  x: number;
  z: number;
  angle: number;
  w: number;
}

/** Gantry posts / trusses / green sign panels for one district. */
function buildGantries(
  gantries: Gantry[],
  shared: {
    postGeo: THREE.BufferGeometry;
    postMat: THREE.Material;
    trussGeo: THREE.BufferGeometry;
    panelGeo: THREE.BufferGeometry;
    panelMat: THREE.Material;
  },
): Pick<DressGroup, "posts" | "trusses" | "panels"> {
  if (!gantries.length) return { posts: null, trusses: null, panels: null };
  const posts = new THREE.InstancedMesh(
    shared.postGeo,
    shared.postMat,
    gantries.length * 2,
  );
  const trusses = new THREE.InstancedMesh(
    shared.trussGeo,
    shared.postMat,
    gantries.length,
  );
  const panels = new THREE.InstancedMesh(
    shared.panelGeo,
    shared.panelMat,
    gantries.length * 2,
  );
  const mtx = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  let pi = 0,
    si = 0;
  gantries.forEach((g, i) => {
    q.setFromAxisAngle(up, g.angle);
    const rx = Math.cos(g.angle),
      rz = -Math.sin(g.angle); // right vector
    const half = g.w / 2 + 1.2;
    for (const s of [-1, 1]) {
      mtx.compose(
        new THREE.Vector3(g.x + rx * half * s, 3.7, g.z + rz * half * s),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      posts.setMatrixAt(pi++, mtx);
    }
    mtx.compose(
      new THREE.Vector3(g.x, 7.1, g.z),
      q,
      new THREE.Vector3(g.w + 3.6, 1, 1),
    );
    trusses.setMatrixAt(i, mtx);
    for (const s of [-0.26, 0.26]) {
      mtx.compose(
        new THREE.Vector3(g.x + rx * g.w * s, 5.6, g.z + rz * g.w * s),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      panels.setMatrixAt(si++, mtx);
    }
  });
  posts.instanceMatrix.needsUpdate = true;
  trusses.instanceMatrix.needsUpdate = true;
  panels.instanceMatrix.needsUpdate = true;
  return { posts, trusses, panels };
}

export function Roads() {
  const cv = useCityVersion();
  // Shared geometries/materials for the per-district dressing layers.
  const shared = useMemo(
    () => ({
      dashGeo: new THREE.BoxGeometry(0.18, 0.02, 2.4),
      dashMat: new THREE.MeshStandardMaterial({
        color: MARKING_YELLOW,
        roughness: 0.8,
      }),
      fDashGeo: new THREE.BoxGeometry(0.15, 0.02, 3.0),
      fDashMat: new THREE.MeshStandardMaterial({
        color: MARKING_WHITE,
        roughness: 0.8,
      }),
      barrierGeo: new THREE.BoxGeometry(0.5, 0.9, 6.1),
      barrierMat: new THREE.MeshStandardMaterial({
        color: "#8b8b90",
        roughness: 0.95,
      }),
      railGeo: new THREE.BoxGeometry(0.14, 0.6, 6.1),
      railMat: new THREE.MeshStandardMaterial({
        color: "#a0a3a8",
        roughness: 0.45,
        metalness: 0.6,
      }),
      postGeo: new THREE.BoxGeometry(0.55, 7.4, 0.55),
      postMat: new THREE.MeshStandardMaterial({
        color: "#6f7276",
        roughness: 0.55,
        metalness: 0.55,
      }),
      trussGeo: new THREE.BoxGeometry(1, 0.8, 0.8),
      panelGeo: new THREE.BoxGeometry(4.6, 2.4, 0.22),
      panelMat: new THREE.MeshStandardMaterial({
        color: "#0a5c3f",
        roughness: 0.8,
        metalness: 0.55,
      }),
    }),
    [],
  );
  // Ribbons are the expensive merge: cache merged meshes per district and
  // only rebuild groups whose road set changed (arrivals / boundary stitches).
  const ribbonCache = useRef(new Map<string, RibbonGroup>());
  const dressCache = useRef(new Map<string, DressTransforms>());
  const builtDress = useRef<DressGroup | null>(null);
  const {
    roadGeos,
    pathGeos,
    freewayGeos,
    junctionGeo,
    railGeo,
    bikeGeo,
    dressMeshes,
    crosswalkTransforms,
  } = useMemo(() => {
    const cache = ribbonCache.current;
    const dress = dressCache.current;
    // Center-line dashes skip inside junctions (junction grid covers all
    // loaded districts, so cross-district seams are handled too)
    const nearJunction = (p: Vec2) => junctionNear(p.x, p.z, 3) !== null;
    const nowhere = () => false;
    const byDistrict = new Map<string, typeof CITY.roads>();
    for (const r of CITY.roads) {
      const d = r.district ?? "downtown-core";
      const arr = byDistrict.get(d) ?? [];
      arr.push(r);
      byDistrict.set(d, arr);
    }
    let dressDirty = false;
    for (const [d, roads] of byDistrict) {
      let pts = 0;
      for (const r of roads) pts += r.points.length;
      const sig = `${roads.length}:${pts}`;
      const prev = cache.get(d);
      if (prev && prev.sig === sig) continue;
      if (prev) {
        prev.road?.dispose();
        prev.freeway?.dispose();
        prev.path?.dispose();
      }
      const roadGeos: THREE.BufferGeometry[] = [];
      const pathGeos: THREE.BufferGeometry[] = [];
      const freewayGeos: THREE.BufferGeometry[] = [];
      for (const r of roads) {
        if (r.kind === "path")
          pathGeos.push(ribbonGeometry(r.points, r.width, 0.018));
        else if (isFreeway(r.kind))
          freewayGeos.push(ribbonGeometry(r.points, r.width, 0.05));
        else roadGeos.push(ribbonGeometry(r.points, r.width, 0.02));
      }
      cache.set(d, {
        sig,
        road: roadGeos.length ? mergeGeometries(roadGeos) : null,
        freeway: freewayGeos.length ? mergeGeometries(freewayGeos) : null,
        path: pathGeos.length ? mergeGeometries(pathGeos) : null,
      });

      // Per-district dressing transforms: center dashes on two-way streets;
      // lane dashes, median barrier, guardrail, sign gantries on freeways.
      const dashT: DressTransform[] = [];
      const fDashT: DressTransform[] = [];
      const barrierT: DressTransform[] = [];
      const railT: DressTransform[] = [];
      const gantries: Gantry[] = [];
      for (const r of roads) {
        if (!isFreeway(r.kind)) {
          if (r.oneway === 0 && r.kind !== "service" && r.kind !== "path")
            dashT.push(...dashesAlong(r.points, 2.4, 4.5, nearJunction));
          continue;
        }
        for (let k = 1; k * LANE_W < r.width - 1.2; k++) {
          const off = -r.width / 2 + 0.5 + k * LANE_W;
          fDashT.push(
            ...dashesAlong(offsetPolyline(r.points, off), 3, 9, nearJunction),
          );
        }
        barrierT.push(
          ...dashesAlong(
            offsetPolyline(r.points, -r.width / 2 + 0.2),
            6,
            0.4,
            nowhere,
          ),
        );
        railT.push(
          ...dashesAlong(
            offsetPolyline(r.points, r.width / 2 - 0.2),
            6,
            0.4,
            nowhere,
          ),
        );
        if (r.kind === "motorway") {
          let acc = 500 * ((r.id % 7) / 7); // stagger gantries along the way
          for (let i = 1; i < r.points.length; i++) {
            const a = r.points[i - 1],
              b = r.points[i];
            const segLen = Math.hypot(b.x - a.x, b.z - a.z);
            acc += segLen;
            if (acc < 700) continue;
            acc = 0;
            gantries.push({
              x: b.x,
              z: b.z,
              angle: Math.atan2(b.x - a.x, b.z - a.z),
              w: r.width,
            });
          }
        }
      }
      dress.set(d, { sig, dashT, fDashT, barrierT, railT, gantries });
      dressDirty = true;
    }
    for (const [d, g] of cache) {
      if (!byDistrict.has(d)) {
        g.road?.dispose();
        g.freeway?.dispose();
        g.path?.dispose();
        cache.delete(d);
        dress.delete(d);
        dressDirty = true;
      }
    }
    if (dressDirty || !builtDress.current) {
      const all = [...dress.values()];
      const dashT = all.flatMap((v) => v.dashT);
      const fDashT = all.flatMap((v) => v.fDashT);
      const barrierT = all.flatMap((v) => v.barrierT);
      const railT = all.flatMap((v) => v.railT);
      const gantries = all.flatMap((v) => v.gantries);
      if (builtDress.current) disposeDress(builtDress.current);
      builtDress.current = {
        dash: instFrom(dashT, shared.dashGeo, shared.dashMat, 0.04),
        fDash: instFrom(fDashT, shared.fDashGeo, shared.fDashMat, 0.065),
        barrier: instFrom(barrierT, shared.barrierGeo, shared.barrierMat, 0.5),
        railStrip: instFrom(railT, shared.railGeo, shared.railMat, 0.62),
        ...buildGantries(gantries, shared),
      };
    }
    const groups = [...cache.values()];
    const roadGeos = groups.flatMap((g) => (g.road ? [g.road] : []));
    const pathGeos = groups.flatMap((g) => (g.path ? [g.path] : []));
    const freewayGeos = groups.flatMap((g) => (g.freeway ? [g.freeway] : []));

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

    // Crosswalk stripes at signal clusters (grid city: 4 cardinal approaches)
    const crosswalkTransforms: { x: number; z: number; angle: number }[] = [];
    for (const c of CITY.clusters) {
      // find roads near cluster to size the crosswalks
      const near = roadsNear(c.x, c.z, 32).filter((r) =>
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
      roadGeos,
      pathGeos,
      freewayGeos,
      junctionGeo,
      railGeo,
      bikeGeo,
      dressMeshes: builtDress.current,
      crosswalkTransforms,
    };
    // cv re-derives cheap layers when districts stream in; ribbons + dressing
    // transforms are cached per district, meshes rebuilt only when changed
  }, [cv, shared]);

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
      {roadGeos.map((g, i) => (
        <mesh key={`r${i}`} geometry={g} receiveShadow>
          <meshStandardMaterial color={ASPHALT} roughness={0.94} />
        </mesh>
      ))}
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
      {pathGeos.map((g, i) => (
        <mesh key={`p${i}`} geometry={g} receiveShadow>
          <meshStandardMaterial color={DIRT} roughness={1} />
        </mesh>
      ))}
      {freewayGeos.map((g, i) => (
        <mesh key={`f${i}`} geometry={g} receiveShadow>
          <meshStandardMaterial color={FREEWAY} roughness={0.96} />
        </mesh>
      ))}
      {dressMeshes && (
        <group>
          {dressMeshes.dash && <primitive object={dressMeshes.dash} />}
          {dressMeshes.fDash && <primitive object={dressMeshes.fDash} />}
          {dressMeshes.barrier && <primitive object={dressMeshes.barrier} />}
          {dressMeshes.railStrip && (
            <primitive object={dressMeshes.railStrip} />
          )}
          {dressMeshes.posts && <primitive object={dressMeshes.posts} />}
          {dressMeshes.trusses && <primitive object={dressMeshes.trusses} />}
          {dressMeshes.panels && <primitive object={dressMeshes.panels} />}
        </group>
      )}
      <primitive object={crosswalkMesh} />
    </group>
  );
}
