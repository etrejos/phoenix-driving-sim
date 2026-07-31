import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  CITY,
  junctionNear,
  roadsNear,
  sidewalksFor,
  useCityVersion,
  type Road,
  type Vec2,
} from "./cityModel";
import { SIGNALS } from "../traffic/signals";
import { mergeGeometries } from "./geometry";
import { dayNight } from "./dayNight";

const hash01 = (n: number) => Math.abs(Math.sin(n * 91.17) * 43758.5453) % 1;

/** Group roads by district with a change signature, so prop layers only
 *  rebuild instanced meshes for districts that actually changed on merge. */
function roadsByDistrict(
  skip: (kind: string) => boolean,
): Map<string, { sig: string; roads: Road[] }> {
  const byDistrict = new Map<string, Road[]>();
  for (const road of CITY.roads) {
    if (skip(road.kind)) continue;
    const d = road.district ?? "downtown-core";
    const arr = byDistrict.get(d) ?? [];
    arr.push(road);
    byDistrict.set(d, arr);
  }
  const out = new Map<string, { sig: string; roads: Road[] }>();
  for (const [d, roads] of byDistrict) {
    let pts = 0;
    for (const r of roads) pts += r.points.length;
    out.set(d, { sig: `${roads.length}:${pts}`, roads });
  }
  return out;
}

/** Roads that get no street props (alleys, trails, freeways, ramps). */
const noProps = (kind: string) =>
  kind === "service" ||
  kind === "path" ||
  kind === "motorway" ||
  kind === "trunk" ||
  kind.endsWith("_link");

// ---------- Palms ----------

function palmCrownGeometry(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const g = new THREE.ConeGeometry(0.32, 2.6, 4);
    g.translate(0, 1.3, 0);
    g.rotateX(Math.PI / 2 + 0.55); // droop outward
    g.rotateY((i / 8) * Math.PI * 2);
    g.translate(0, 0.15, 0);
    fronds.push(g.toNonIndexed());
  }
  return mergeGeometries(fronds);
}

interface PalmSpot {
  x: number;
  z: number;
  s: number;
  rot: number;
}

export function Palms() {
  const cv = useCityVersion();
  // Spots are cached per district (generation scans roads + junctions);
  // the two global InstancedMeshes rebuild only when a district changed —
  // ~180 extra per-district draw calls cost ~10 fps, so meshes stay global.
  const cache = useRef(new Map<string, { sig: string; spots: PalmSpot[] }>());
  const built = useRef<{
    trunk: THREE.InstancedMesh;
    crown: THREE.InstancedMesh;
  } | null>(null);
  const shared = useMemo(() => {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.22, 6, 6);
    trunkGeo.translate(0, 3, 0);
    return {
      trunkGeo,
      trunkMat: new THREE.MeshStandardMaterial({
        color: "#8a6f4d",
        roughness: 1,
      }),
      crownGeo: palmCrownGeometry(),
      crownMat: new THREE.MeshStandardMaterial({
        color: "#4a7a3a",
        roughness: 0.9,
        side: THREE.DoubleSide,
      }),
    };
  }, []);
  const { trunk: trunkMesh, crown: crownMesh } = useMemo(() => {
    void cv;
    const byDistrict = roadsByDistrict(noProps);
    let dirty = false;
    for (const [d, { sig, roads }] of byDistrict) {
      const prev = cache.current.get(d);
      if (prev && prev.sig === sig) continue;
      dirty = true;
      const spots: PalmSpot[] = [];
      for (const road of roads) {
        const { left, right } = sidewalksFor(road);
        for (const side of [left, right]) {
          let acc = hash01(road.id) * 14;
          for (let i = 1; i < side.length; i++) {
            const a = side[i - 1],
              b = side[i];
            const segLen = Math.hypot(b.x - a.x, b.z - a.z);
            acc += segLen;
            if (acc > 22) {
              acc = 0;
              if (hash01(road.id * 31 + i) < 0.5) continue;
              const p = b;
              if (junctionNear(p.x, p.z, 5)) continue;
              spots.push({
                x: p.x,
                z: p.z,
                s: 0.8 + hash01(i * 7 + road.id) * 0.5,
                rot: hash01(i + road.id) * Math.PI * 2,
              });
            }
          }
        }
      }
      cache.current.set(d, { sig, spots });
    }
    for (const [d] of cache.current) {
      if (!byDistrict.has(d)) {
        cache.current.delete(d);
        dirty = true;
      }
    }
    if (!dirty && built.current) return built.current;
    const spots = [...cache.current.values()].flatMap((v) => v.spots);
    const trunk = new THREE.InstancedMesh(
      shared.trunkGeo,
      shared.trunkMat,
      spots.length,
    );
    const crown = new THREE.InstancedMesh(
      shared.crownGeo,
      shared.crownMat,
      spots.length,
    );
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    spots.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      mtx.compose(
        new THREE.Vector3(p.x, 0, p.z),
        q,
        new THREE.Vector3(1, p.s, 1),
      );
      trunk.setMatrixAt(i, mtx);
      mtx.compose(
        new THREE.Vector3(p.x, 6 * p.s, p.z),
        q,
        new THREE.Vector3(p.s, p.s, p.s),
      );
      crown.setMatrixAt(i, mtx);
    });
    trunk.instanceMatrix.needsUpdate = true;
    crown.instanceMatrix.needsUpdate = true;
    trunk.castShadow = true;
    if (built.current) {
      built.current.trunk.dispose();
      built.current.crown.dispose();
    }
    built.current = { trunk, crown };
    return built.current;
  }, [cv, shared]);

  return (
    <group>
      <primitive object={trunkMesh} />
      <primitive object={crownMesh} />
    </group>
  );
}

// ---------- Saguaros ----------

function saguaroGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.24, 0.3, 4.4, 7);
  trunk.translate(0, 2.2, 0);
  parts.push(trunk.toNonIndexed());
  const cap = new THREE.SphereGeometry(0.24, 7, 5);
  cap.translate(0, 4.4, 0);
  parts.push(cap.toNonIndexed());
  // one arm: out, then up, with a rounded tip
  const out = new THREE.CylinderGeometry(0.15, 0.17, 0.7, 6);
  out.rotateZ(Math.PI / 2);
  out.translate(0.58, 1.9, 0);
  parts.push(out.toNonIndexed());
  const up = new THREE.CylinderGeometry(0.15, 0.15, 1.5, 6);
  up.translate(0.9, 2.6, 0);
  parts.push(up.toNonIndexed());
  const tip = new THREE.SphereGeometry(0.15, 6, 5);
  tip.translate(0.9, 3.35, 0);
  parts.push(tip.toNonIndexed());
  return mergeGeometries(parts);
}

interface SaguaroSpot {
  x: number;
  z: number;
  s: number;
  rot: number;
}

/** Saguaro forest along the dirt trails (South Mountain + the preserve). */
export function Saguaros() {
  const cv = useCityVersion();
  const cache = useRef(
    new Map<string, { sig: string; spots: SaguaroSpot[] }>(),
  );
  const built = useRef<THREE.InstancedMesh | null>(null);
  const shared = useMemo(
    () => ({
      geo: saguaroGeometry(),
      mat: new THREE.MeshStandardMaterial({
        color: "#3e7d38",
        roughness: 0.95,
      }),
    }),
    [],
  );
  const mesh = useMemo(() => {
    void cv;
    const byDistrict = roadsByDistrict((kind) => kind !== "path");
    let dirty = false;
    for (const [d, { sig, roads }] of byDistrict) {
      const prev = cache.current.get(d);
      if (prev && prev.sig === sig) continue;
      dirty = true;
      const spots: SaguaroSpot[] = [];
      for (const road of roads) {
        let acc = hash01(road.id * 13) * 18;
        for (let i = 1; i < road.points.length; i++) {
          const a = road.points[i - 1],
            b = road.points[i];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          acc += segLen;
          if (acc <= 30) continue;
          acc = 0;
          const h = hash01(road.id * 7 + i * 3);
          if (h < 0.35) continue;
          const side = h < 0.67 ? 1 : -1;
          const off = 4.5 + hash01(i + road.id) * 6;
          const ux = (b.x - a.x) / (segLen || 1),
            uz = (b.z - a.z) / (segLen || 1);
          spots.push({
            x: b.x - uz * off * side,
            z: b.z + ux * off * side,
            s: 0.6 + hash01(i * 11 + road.id) * 0.75,
            rot: hash01(i + road.id * 5) * Math.PI * 2,
          });
        }
      }
      cache.current.set(d, { sig, spots });
    }
    for (const [d] of cache.current) {
      if (!byDistrict.has(d)) {
        cache.current.delete(d);
        dirty = true;
      }
    }
    if (!dirty && built.current) return built.current;
    const spots = [...cache.current.values()].flatMap((v) => v.spots);
    const mesh = new THREE.InstancedMesh(shared.geo, shared.mat, spots.length);
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    spots.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      mtx.compose(
        new THREE.Vector3(p.x, 0, p.z),
        q,
        new THREE.Vector3(p.s, p.s, p.s),
      );
      mesh.setMatrixAt(i, mtx);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    if (built.current) built.current.dispose();
    built.current = mesh;
    return mesh;
  }, [cv, shared]);

  return <primitive object={mesh} />;
}

// ---------- Streetlights ----------

function cobraPoleGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pole = new THREE.CylinderGeometry(0.09, 0.13, 7.5, 6);
  pole.translate(0, 3.75, 0);
  parts.push(pole.toNonIndexed());
  const arm = new THREE.CylinderGeometry(0.06, 0.08, 3.4, 5);
  arm.rotateZ(Math.PI / 2 - 0.12);
  arm.translate(1.6, 7.4, 0);
  parts.push(arm.toNonIndexed());
  const head = new THREE.BoxGeometry(0.9, 0.16, 0.28);
  head.translate(3.2, 7.15, 0);
  parts.push(head.toNonIndexed());
  return mergeGeometries(parts);
}

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, "rgba(255, 222, 156, 0.95)");
  grad.addColorStop(0.5, "rgba(255, 200, 110, 0.32)");
  grad.addColorStop(1, "rgba(255, 190, 90, 0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

interface LightSpot {
  x: number;
  z: number;
  rot: number;
}

export function Streetlights() {
  const cv = useCityVersion();
  const cache = useRef(new Map<string, { sig: string; spots: LightSpot[] }>());
  const built = useRef<{
    mesh: THREE.InstancedMesh;
    glowMesh: THREE.InstancedMesh;
    poolMesh: THREE.InstancedMesh;
  } | null>(null);
  const shared = useMemo(() => {
    const poolGeo = new THREE.CircleGeometry(8, 20);
    poolGeo.rotateX(-Math.PI / 2);
    return {
      geo: cobraPoleGeometry(),
      poleMat: new THREE.MeshStandardMaterial({
        color: "#3f4448",
        roughness: 0.6,
        metalness: 0.5,
      }),
      headGeo: new THREE.BoxGeometry(0.95, 0.18, 0.32),
      headMat: new THREE.MeshStandardMaterial({
        color: "#3f4448",
        emissive: "#ffd98a",
        emissiveIntensity: 0.05,
      }),
      poolGeo,
      poolMat: new THREE.MeshBasicMaterial({
        map: glowTexture(),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    };
  }, []);
  const { mesh, glowMesh, poolMesh } = useMemo(() => {
    void cv;
    const byDistrict = roadsByDistrict(noProps);
    let dirty = false;
    for (const [d, { sig, roads }] of byDistrict) {
      const prev = cache.current.get(d);
      if (prev && prev.sig === sig) continue;
      dirty = true;
      const spots: LightSpot[] = [];
      for (const road of roads) {
        const pts = road.points;
        let acc = hash01(road.id * 3) * 20;
        let side = 1;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1],
            b = pts[i];
          const segLen = Math.hypot(b.x - a.x, b.z - a.z);
          acc += segLen;
          if (acc > 34) {
            acc = 0;
            side = -side;
            let dx = (b.x - a.x) / (segLen || 1),
              dz = (b.z - a.z) / (segLen || 1);
            const off = (road.width / 2 + 0.9) * side;
            const x = b.x - dz * off,
              z = b.z + dx * off;
            if (junctionNear(x, z, 3)) continue;
            // arm (+x local) should point back toward the road center
            const tx = dz * Math.sign(off),
              tz = -dx * Math.sign(off);
            const rot = Math.atan2(-tz, tx);
            spots.push({ x, z, rot });
          }
        }
      }
      cache.current.set(d, { sig, spots });
    }
    for (const [d] of cache.current) {
      if (!byDistrict.has(d)) {
        cache.current.delete(d);
        dirty = true;
      }
    }
    if (!dirty && built.current) return built.current;
    const spots = [...cache.current.values()].flatMap((v) => v.spots);
    const mesh = new THREE.InstancedMesh(
      shared.geo,
      shared.poleMat,
      spots.length,
    );
    const glowMesh = new THREE.InstancedMesh(
      shared.headGeo,
      shared.headMat,
      spots.length,
    );
    const poolMesh = new THREE.InstancedMesh(
      shared.poolGeo,
      shared.poolMat,
      spots.length,
    );
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    spots.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      mtx.compose(
        new THREE.Vector3(p.x, 0, p.z),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      mesh.setMatrixAt(i, mtx);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;

    // glowing lamp heads at the tips + warm light pools on the ground
    const hm = new THREE.Matrix4();
    spots.forEach((p, i) => {
      // head tip: local (3.2, 7.15, 0) under rotation.y = p.rot
      const hx = p.x + Math.cos(p.rot) * 3.2;
      const hz = p.z - Math.sin(p.rot) * 3.2;
      q.setFromAxisAngle(up, p.rot);
      hm.compose(
        new THREE.Vector3(hx, 7.15, hz),
        q,
        new THREE.Vector3(1, 1, 1),
      );
      glowMesh.setMatrixAt(i, hm);
      hm.compose(
        new THREE.Vector3(hx, 0.07, hz),
        new THREE.Quaternion(),
        new THREE.Vector3(1, 1, 1),
      );
      poolMesh.setMatrixAt(i, hm);
    });
    glowMesh.instanceMatrix.needsUpdate = true;
    poolMesh.instanceMatrix.needsUpdate = true;
    if (built.current) {
      built.current.mesh.dispose();
      built.current.glowMesh.dispose();
      built.current.poolMesh.dispose();
    }
    built.current = { mesh, glowMesh, poolMesh };
    return built.current;
  }, [cv, shared]);

  useFrame(() => {
    const n = dayNight.night;
    shared.headMat.emissiveIntensity = 0.05 + n * 3.2;
    shared.poolMat.opacity = n * 0.55;
  });

  return (
    <group>
      <primitive object={mesh} />
      <primitive object={glowMesh} />
      <primitive object={poolMesh} />
    </group>
  );
}

// ---------- Traffic signals (live) ----------

interface SignalHeadRefs {
  clusterId: number;
  axis: "NS" | "EW";
  mats: THREE.MeshStandardMaterial[]; // [red, yellow, green]
  arrow: THREE.MeshStandardMaterial; // left-turn arrow lamp
  hasLeft: boolean; // approach has a dedicated left-turn lane (OSM)
}

function mastGeometry(armLen: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pole = new THREE.CylinderGeometry(0.12, 0.16, 6.2, 6);
  pole.translate(0, 3.1, 0);
  parts.push(pole.toNonIndexed());
  const arm = new THREE.CylinderGeometry(0.07, 0.1, armLen, 5);
  arm.rotateZ(Math.PI / 2);
  arm.translate(armLen / 2, 6.1, 0);
  parts.push(arm.toNonIndexed());
  return mergeGeometries(parts);
}

interface ClusterBuild {
  group: THREE.Group;
  heads: SignalHeadRefs[];
}

/** Geometries unique to a cluster (mast arms sized to the road width). */
function disposeCluster(b: ClusterBuild) {
  b.group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.geometry.dispose();
  });
}

export function TrafficSignals() {
  const cv = useCityVersion();
  // Clusters are rebuilt per city version but their geometry only depends on
  // position + road width + left-lane flags: cache per cluster and only
  // re-derive the (array-index) clusterId on each pass.
  const cache = useRef(new Map<string, ClusterBuild>());
  const shared = useMemo(
    () => ({
      poleMat: new THREE.MeshStandardMaterial({
        color: "#2e3235",
        roughness: 0.55,
        metalness: 0.6,
      }),
      housingMat: new THREE.MeshStandardMaterial({
        color: "#1c1e20",
        roughness: 0.7,
      }),
    }),
    [],
  );
  const { groups, heads } = useMemo(() => {
    void cv;
    const { poleMat, housingMat } = shared;
    const groups: THREE.Group[] = [];
    const heads: SignalHeadRefs[] = [];
    const seen = new Set<string>();

    for (const c of CITY.clusters) {
      const near = roadsNear(c.x, c.z, 34).filter((r) =>
        r.points.some((p) => Math.hypot(p.x - c.x, p.z - c.z) < 32),
      );
      const w = Math.max(9, ...near.map((r) => r.width));
      const key = `${Math.round(c.x)},${Math.round(c.z)}:${w}:${
        c.leftLanes.NS ? 1 : 0
      }${c.leftLanes.EW ? 1 : 0}`;
      seen.add(key);
      const hit = cache.current.get(key);
      if (hit) {
        for (const h of hit.heads) h.clusterId = c.id;
        groups.push(hit.group);
        heads.push(...hit.heads);
        continue;
      }
      const clusterHeads: SignalHeadRefs[] = [];
      const corner = w / 2 + 1.2;
      const armLen = w / 2 + 2;
      const mast = mastGeometry(armLen);

      // 4 corners; each mast arm reaches into the intersection
      const corners: {
        x: number;
        z: number;
        rot: number;
        axis: "NS" | "EW";
      }[] = [
        { x: c.x + corner, z: c.z - corner, rot: Math.PI, axis: "NS" }, // NE corner, arm south: faces NS road
        { x: c.x - corner, z: c.z + corner, rot: 0, axis: "NS" }, // SW corner
        { x: c.x - corner, z: c.z - corner, rot: -Math.PI / 2, axis: "EW" }, // NW corner, arm east
        { x: c.x + corner, z: c.z + corner, rot: Math.PI / 2, axis: "EW" }, // SE corner
      ];

      const g = new THREE.Group();
      for (const cor of corners) {
        const mastMesh = new THREE.Mesh(mast, poleMat);
        mastMesh.position.set(cor.x, 0, cor.z);
        mastMesh.rotation.y = cor.rot;
        mastMesh.castShadow = true;
        g.add(mastMesh);

        // signal head at arm tip (in mast local space, tip is at +x armLen)
        const mats = [0xe74c3c, 0xf1c40f, 0x2ecc71].map(
          (col) =>
            new THREE.MeshStandardMaterial({
              color: 0x151515,
              emissive: col,
              emissiveIntensity: 0.08,
            }),
        );
        const housing = new THREE.Mesh(
          new THREE.BoxGeometry(0.34, 1.0, 0.3),
          housingMat,
        );
        const tip = new THREE.Vector3(armLen, 5.6, 0).applyAxisAngle(
          new THREE.Vector3(0, 1, 0),
          cor.rot,
        );
        housing.position.set(cor.x + tip.x, tip.y, cor.z + tip.z);
        housing.rotation.y = cor.rot;
        g.add(housing);
        for (let li = 0; li < 3; li++) {
          const lamp = new THREE.Mesh(
            new THREE.SphereGeometry(0.11, 8, 8),
            mats[li],
          );
          const local = new THREE.Vector3(
            armLen + 0.16,
            5.92 - li * 0.32,
            0,
          ).applyAxisAngle(new THREE.Vector3(0, 1, 0), cor.rot);
          lamp.position.set(cor.x + local.x, local.y, cor.z + local.z);
          g.add(lamp);
        }
        // left-arrow lamp: small housing left of the main head (driver's left),
        // only where the approach really has a left-turn lane (OSM turn:lanes)
        const arrow = new THREE.MeshStandardMaterial({
          color: 0x151515,
          emissive: 0x2ecc71,
          emissiveIntensity: 0.08,
        });
        const hasLeft = c.leftLanes[cor.axis];
        if (hasLeft) {
          const arrowLamp = new THREE.Mesh(
            new THREE.SphereGeometry(0.1, 8, 8),
            arrow,
          );
          const arrowPos = new THREE.Vector3(
            armLen + 0.16,
            5.6,
            0.34,
          ).applyAxisAngle(new THREE.Vector3(0, 1, 0), cor.rot);
          arrowLamp.position.set(
            cor.x + arrowPos.x,
            arrowPos.y,
            cor.z + arrowPos.z,
          );
          g.add(arrowLamp);
        }

        clusterHeads.push({
          clusterId: c.id,
          axis: cor.axis,
          mats,
          arrow,
          hasLeft,
        });
      }
      groups.push(g);
      heads.push(...clusterHeads);
      cache.current.set(key, { group: g, heads: clusterHeads });
    }
    for (const [k, b] of cache.current) {
      if (!seen.has(k)) {
        disposeCluster(b);
        cache.current.delete(k);
      }
    }
    return { groups, heads };
  }, [cv, shared]);

  useFrame(({ clock }) => {
    const blink = clock.elapsedTime % 1.06 < 0.53;
    for (const h of heads) {
      const st = SIGNALS.state(h.clusterId, h.axis);
      h.mats[0].emissiveIntensity = st === "red" ? 2.4 : 0.08;
      h.mats[1].emissiveIntensity = st === "yellow" ? 2.4 : 0.08;
      h.mats[2].emissiveIntensity = st === "green" ? 2.4 : 0.08;
      if (!h.hasLeft) continue; // no arrow lamp on this approach
      const lt = SIGNALS.leftState(h.clusterId, h.axis);
      if (lt === "green-arrow") {
        h.arrow.emissive.setHex(0x2ecc71);
        h.arrow.emissiveIntensity = 2.4;
      } else if (lt === "flash-yellow") {
        h.arrow.emissive.setHex(0xf1c40f);
        h.arrow.emissiveIntensity = blink ? 2.4 : 0.08;
      } else if (lt === "yellow") {
        h.arrow.emissive.setHex(0xf1c40f);
        h.arrow.emissiveIntensity = 2.4;
      } else {
        h.arrow.emissiveIntensity = 0.08;
      }
    }
  });

  return (
    <group>
      {groups.map((g, i) => (
        <primitive key={i} object={g} />
      ))}
    </group>
  );
}
