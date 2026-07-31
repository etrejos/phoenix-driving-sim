import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, useCityVersion, type Vec2 } from "./cityModel";
import { ribbonGeometry, mergeGeometries } from "./geometry";

const APRON = "#8f8f96";
const TAXIWAY = "#6b6b73";
const TAXI_LINE = "#d8b73a";
const RUNWAY = "#45454e";
const MARKING = "#e8e8e2";
const TOWER_Y = 84;
const GUIDEWAY_Y = 9.2;

function dist(a: Vec2, b: Vec2) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Dash transforms along a polyline (center-line style). */
function dashes(pts: Vec2[], dashLen: number, gap: number) {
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
      out.push({
        x: a.x + ux * (s + dashLen / 2),
        z: a.z + uz * (s + dashLen / 2),
        angle: Math.atan2(ux, uz),
      });
      s += dashLen + gap;
    }
    carry = Math.max(0, s - segLen);
  }
  return out;
}

/** Instanced white boxes from dash transforms. */
function dashMesh(
  transforms: { x: number; z: number; angle: number }[],
  w: number,
  l: number,
  y: number,
): THREE.InstancedMesh | null {
  if (!transforms.length) return null;
  const m = new THREE.InstancedMesh(
    new THREE.BoxGeometry(w, 0.03, l),
    new THREE.MeshStandardMaterial({ color: MARKING, roughness: 0.75 }),
    transforms.length,
  );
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

/** B737-ish airliner: one merged geometry, +z forward. */
function planeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const fus = new THREE.CylinderGeometry(1.55, 1.55, 24, 12);
  fus.rotateX(Math.PI / 2);
  fus.translate(0, 3.1, 0.5);
  parts.push(fus);
  const nose = new THREE.ConeGeometry(1.55, 5, 12);
  nose.rotateX(Math.PI / 2);
  nose.translate(0, 3.1, 15);
  parts.push(nose);
  const tailCone = new THREE.ConeGeometry(1.5, 6, 12);
  tailCone.rotateX(-Math.PI / 2);
  tailCone.translate(0, 3.4, -14);
  parts.push(tailCone);
  const wing = new THREE.BoxGeometry(30, 0.35, 4.4);
  wing.translate(0, 2.5, 1.5);
  parts.push(wing);
  const stab = new THREE.BoxGeometry(9.6, 0.3, 2.3);
  stab.translate(0, 4.4, -12.6);
  parts.push(stab);
  const fin = new THREE.BoxGeometry(0.4, 4.6, 3.4);
  fin.translate(0, 6.4, -13.4);
  parts.push(fin);
  for (const s of [-1, 1]) {
    const eng = new THREE.CylinderGeometry(0.85, 0.85, 3.1, 8);
    eng.rotateX(Math.PI / 2);
    eng.translate(s * 5.4, 1.5, 2.6);
    parts.push(eng);
    const gear = new THREE.CylinderGeometry(0.16, 0.16, 1.6, 6);
    gear.translate(s * 2.2, 0.8, 1.5);
    parts.push(gear);
  }
  const noseGear = new THREE.CylinderGeometry(0.14, 0.14, 1.6, 6);
  noseGear.translate(0, 0.8, 11);
  parts.push(noseGear);
  return mergeGeometries(parts);
}

/** Follow a single guideway beam end-to-end: start at the run endpoint
 *  nearest `start`, then always append the continuation whose direction is
 *  most aligned with the current heading (straight beam beats the parallel
 *  track's switch stubs at crossovers). */
function beamPath(runs: Vec2[][], start: Vec2, end?: Vec2): Vec2[] {
  const pool = runs.filter((p) => p.length > 1).map((p) => p.slice());
  if (!pool.length) return [];
  let si = -1,
    nearFirst = true,
    sD = 150;
  pool.forEach((r, i) => {
    const d0 = dist(r[0], start),
      d1 = dist(r[r.length - 1], start);
    if (d0 < sD) {
      sD = d0;
      si = i;
      nearFirst = true;
    }
    if (d1 < sD) {
      sD = d1;
      si = i;
      nearFirst = false;
    }
  });
  if (si < 0) return [];
  const first = pool.splice(si, 1)[0];
  const chain = nearFirst ? first : first.slice().reverse();
  let chainLen = 0;
  for (let i = 1; i < chain.length; i++)
    chainLen += dist(chain[i], chain[i - 1]);
  let done = false;
  for (;;) {
    const tail = chain[chain.length - 1];
    const ref = chain[Math.max(0, chain.length - 8)];
    let hx = tail.x - ref.x,
      hz = tail.z - ref.z;
    const hl = Math.hypot(hx, hz) || 1;
    hx /= hl;
    hz /= hl;
    let best = -1,
      flip = false,
      bestScore = Infinity;
    pool.forEach((r, i) => {
      for (const atEnd of [false, true]) {
        const p = atEnd ? r[r.length - 1] : r[0];
        const d = dist(p, tail);
        if (d > 45) continue;
        const inward = atEnd
          ? r[Math.max(0, r.length - 8)]
          : r[Math.min(7, r.length - 1)];
        let dx = inward.x - p.x,
          dz = inward.z - p.z;
        const dl = Math.hypot(dx, dz) || 1;
        const align = (dx / dl) * hx + (dz / dl) * hz;
        const score = d - 25 * align;
        if (score < bestScore) {
          bestScore = score;
          best = i;
          flip = atEnd;
        }
      }
    });
    if (best < 0) break;
    const r = pool.splice(best, 1)[0];
    const run = flip ? r.slice().reverse() : r;
    let skip = 0;
    while (skip < run.length && dist(run[skip], chain[chain.length - 1]) < 3)
      skip++;
    for (let i = Math.max(1, skip); i < run.length; i++)
      chainLen += dist(run[i], run[i - 1]);
    chain.push(...run.slice(skip));
    // reached the far terminus mid-run — truncate there so the turn-around
    // loop never sends the path back along the opposite track
    if (end && chainLen > 2000) {
      const base = chain.length - (run.length - skip);
      for (let i = base; i < chain.length; i++) {
        if (dist(chain[i], end) < 90) {
          chain.length = i + 1;
          done = true;
          break;
        }
      }
    }
    if (done) break;
  }
  return chain;
}

interface PlaneFlight {
  phase: number;
  x: number;
  z: number;
  alt: number;
  heading: number;
  pitch: number;
}

export function Airport() {
  const cv = useCityVersion();
  const data = useMemo(() => {
    void cv;
    const runways = CITY.aeroways.filter((a) => a.kind === "runway");
    const taxiways = CITY.aeroways.filter((a) => a.kind === "taxiway");
    const aprons = CITY.aeroways.filter((a) => a.kind === "apron" && a.closed);

    // --- apron fill ---
    const apronGeos: THREE.BufferGeometry[] = [];
    for (const a of aprons) {
      const shape = new THREE.Shape();
      a.points.forEach((p, i) =>
        i === 0 ? shape.moveTo(p.x, -p.z) : shape.lineTo(p.x, -p.z),
      );
      shape.closePath();
      const g = new THREE.ShapeGeometry(shape);
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.012, 0);
      apronGeos.push(g);
    }
    const apronGeo = apronGeos.length ? mergeGeometries(apronGeos) : null;

    // --- taxiway ribbons + yellow centerlines ---
    const taxiGeo = taxiways.length
      ? mergeGeometries(
          taxiways.map((t) => ribbonGeometry(t.points, t.width ?? 12, 0.03)),
        )
      : null;
    const taxiLineGeo = taxiways.length
      ? mergeGeometries(
          taxiways.map((t) => ribbonGeometry(t.points, 0.28, 0.048)),
        )
      : null;

    // --- runway ribbons + center dashes + threshold piano keys ---
    const runwayGeo = runways.length
      ? mergeGeometries(
          runways.map((r) => ribbonGeometry(r.points, r.width ?? 45, 0.06)),
        )
      : null;
    const centerDashes: { x: number; z: number; angle: number }[] = [];
    const thresholdKeys: { x: number; z: number; angle: number }[] = [];
    for (const r of runways) {
      centerDashes.push(...dashes(r.points, 20, 20));
      const w = r.width ?? 45;
      for (const end of [r.points[0], r.points[r.points.length - 1]]) {
        const near =
          end === r.points[0] ? r.points[1] : r.points[r.points.length - 2];
        const ux = end.x - near.x,
          uz = end.z - near.z;
        const l = Math.hypot(ux, uz) || 1;
        const fx = ux / l,
          fz = uz / l; // pointing outward off the runway end
        const rx = fz,
          rz = -fx;
        for (let k = 0; k < 8; k++) {
          const t = (k - 3.5) * (w / 9.5);
          thresholdKeys.push({
            x: end.x + fx * 12 + rx * t,
            z: end.z + fz * 12 + rz * t,
            angle: Math.atan2(fx, fz),
          });
        }
      }
    }
    const centerMesh = dashMesh(centerDashes, 0.9, 20, 0.075);
    const thresholdMesh = dashMesh(thresholdKeys, 1.7, 24, 0.075);

    // --- control tower: OSM node, else derived between T3/T4 centroids ---
    let tower: { x: number; z: number; h: number } | null = null;
    if (CITY.towers.length) {
      const t = CITY.towers[0];
      tower = { x: t.x, z: t.z, h: t.height ?? TOWER_Y };
    } else {
      const cent = (name: string) => {
        const b = CITY.buildings.find((bb) => bb.name === name);
        if (!b) return null;
        let x = 0,
          z = 0;
        for (const [px, pz] of b.footprint) {
          x += px;
          z += pz;
        }
        return { x: x / b.footprint.length, z: z / b.footprint.length };
      };
      const t3 = cent("Terminal 3");
      const t4 = cent("Terminal 4");
      if (t3 && t4)
        tower = {
          x: (t3.x + t4.x) / 2,
          z: Math.min(t3.z, t4.z) - 55,
          h: TOWER_Y,
        };
    }

    // --- parked planes along terminal/cargo apron rings ---
    const parked: { x: number; z: number; angle: number; scale: number }[] = [];
    const hash = (n: number) => Math.abs(Math.sin(n * 91.7) * 43758.5453) % 1;
    for (const a of aprons) {
      if (!a.ref || /Hold Bay/i.test(a.ref)) continue;
      const terminal = /Terminal/i.test(a.ref);
      const spacing = terminal ? 56 : 88;
      let acc = spacing * hash(a.id);
      for (let i = 1; i < a.points.length; i++) {
        const p0 = a.points[i - 1],
          p1 = a.points[i];
        const segLen = dist(p0, p1);
        if (segLen < 1e-3) continue;
        const ux = (p1.x - p0.x) / segLen,
          uz = (p1.z - p0.z) / segLen;
        for (let s = acc; s < segLen; s += spacing) {
          const px = p0.x + ux * s,
            pz = p0.z + uz * s;
          const seed = a.id * 31 + i * 7 + Math.round(s);
          if (hash(seed) < 0.42) continue;
          if (parked.some((p) => Math.hypot(p.x - px, p.z - pz) < 26)) continue;
          parked.push({
            x: px,
            z: pz,
            angle: Math.atan2(ux, uz) + (hash(seed * 3) - 0.5) * 0.5,
            scale: 0.82 + hash(seed * 7) * 0.3,
          });
          if (parked.length >= 28) break;
        }
        if (parked.length >= 28) break;
      }
      if (parked.length >= 28) break;
    }

    // --- Sky Train guideway path (start at the westernmost station) ---
    const westStop = CITY.skyTrainStops.length
      ? [...CITY.skyTrainStops].sort((a, b) => a.x - b.x)[0]
      : { x: 2748, z: 2291 };
    const eastStop = CITY.skyTrainStops.length
      ? [...CITY.skyTrainStops].sort((a, b) => b.x - a.x)[0]
      : undefined;
    const path = beamPath(
      CITY.skyTrain.map((r) => r.points).filter((p) => p.length > 1),
      { x: westStop.x, z: westStop.z },
      eastStop ? { x: eastStop.x, z: eastStop.z } : undefined,
    );
    const cum: number[] = [0];
    for (let i = 1; i < path.length; i++)
      cum.push(cum[i - 1] + dist(path[i], path[i - 1]));
    const total = cum[cum.length - 1] ?? 0;
    const guidewayGeo =
      path.length > 1 ? ribbonGeometry(path, 3.6, GUIDEWAY_Y) : null;
    // support columns every ~42 m
    const columns: { x: number; z: number }[] = [];
    if (total > 0) {
      let next = 21;
      for (let i = 1; i < path.length; i++) {
        if (cum[i] >= next) {
          columns.push({ x: path[i].x, z: path[i].z });
          next += 42;
        }
      }
    }
    // station s-positions projected on the path
    const stations: { s: number; x: number; z: number; name: string | null }[] =
      [];
    for (const st of CITY.skyTrainStops) {
      let bestD = 85,
        bestI = -1;
      for (let i = 0; i < path.length; i++) {
        const dd = dist(path[i], st);
        if (dd < bestD) {
          bestD = dd;
          bestI = i;
        }
      }
      if (bestI >= 0)
        stations.push({ s: cum[bestI], x: st.x, z: st.z, name: st.name });
    }
    stations.sort((a, b) => a.s - b.s);

    // --- animated approach/departure cycle on the longest runway ---
    let flight: { z: number; westX: number; eastX: number } | null = null;
    if (runways.length) {
      const rw = [...runways].sort(
        (a, b) =>
          b.points.reduce(
            (s, p, i) => (i ? s + dist(p, b.points[i - 1]) : 0),
            0,
          ) -
          a.points.reduce(
            (s, p, i) => (i ? s + dist(p, a.points[i - 1]) : 0),
            0,
          ),
      )[0];
      const xs = rw.points.map((p) => p.x);
      const zs = rw.points.map((p) => p.z);
      flight = {
        z: zs.reduce((a, b) => a + b, 0) / zs.length,
        westX: Math.min(...xs),
        eastX: Math.max(...xs),
      };
    }

    (window as unknown as Record<string, unknown>).__airport = {
      runways: runways.length,
      taxiways: taxiways.length,
      aprons: aprons.length,
      parked: parked.length,
      tower,
      skyTrainLen: Math.round(total),
      skyTrainStops: stations.length,
      flights: [] as PlaneFlight[],
    };
    return {
      apronGeo,
      taxiGeo,
      taxiLineGeo,
      runwayGeo,
      centerMesh,
      thresholdMesh,
      tower,
      parked,
      path,
      cum,
      total,
      guidewayGeo,
      columns,
      stations,
      flight,
    };
  }, [cv]);

  const parkedMesh = useMemo(() => {
    if (!data.parked.length) return null;
    const m = new THREE.InstancedMesh(
      planeGeometry(),
      new THREE.MeshStandardMaterial({
        color: "#f2f3f0",
        roughness: 0.45,
        metalness: 0.25,
      }),
      data.parked.length,
    );
    const mtx = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    data.parked.forEach((p, i) => {
      q.setFromAxisAngle(up, p.angle);
      mtx.compose(
        new THREE.Vector3(p.x, 0, p.z),
        q,
        new THREE.Vector3(p.scale, p.scale, p.scale),
      );
      m.setMatrixAt(i, mtx);
    });
    m.instanceMatrix.needsUpdate = true;
    m.castShadow = true;
    return m;
  }, [data.parked]);

  const columnMesh = useMemo(() => {
    if (!data.columns.length) return null;
    const m = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(1.0, 1.2, GUIDEWAY_Y, 8),
      new THREE.MeshStandardMaterial({ color: "#9c9ca2", roughness: 0.85 }),
      data.columns.length,
    );
    const mtx = new THREE.Matrix4();
    data.columns.forEach((c, i) => {
      mtx.makeTranslation(c.x, GUIDEWAY_Y / 2, c.z);
      m.setMatrixAt(i, mtx);
    });
    m.instanceMatrix.needsUpdate = true;
    return m;
  }, [data.columns]);

  const flightMeshes = useMemo(() => {
    if (!data.flight) return [];
    const geo = planeGeometry();
    const mat = new THREE.MeshStandardMaterial({
      color: "#f4f5f2",
      roughness: 0.4,
      metalness: 0.3,
    });
    return [0, 1].map(() => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(geo, mat);
      body.castShadow = true;
      const strobe = new THREE.Mesh(
        new THREE.SphereGeometry(0.5, 8, 6),
        new THREE.MeshStandardMaterial({
          color: "#ffffff",
          emissive: "#ffffff",
          emissiveIntensity: 4,
          fog: false,
        }),
      );
      strobe.position.set(0, 6.4, -15.2);
      g.add(body, strobe);
      return { group: g, strobe };
    });
  }, [data.flight]);

  const flightRefs = useRef<{ group: THREE.Group; strobe: THREE.Mesh }[]>([]);
  flightRefs.current = flightMeshes;

  const shuttleRef = useRef<THREE.Group>(null);
  const shuttle = useRef({ s: 0, dir: 1 as 1 | -1, dwell: 0, t: 0 });
  const beaconMat = useRef<THREE.MeshStandardMaterial>(null);

  useFrame(({ clock }, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    const m = beaconMat.current;
    if (m) m.emissiveIntensity = 1.7 + Math.sin(clock.elapsedTime * 2.4) * 1.4;

    // --- flights: west-flow approach -> touchdown -> rollout -> climb-out ---
    if (data.flight) {
      const dbg = (window as unknown as Record<string, unknown>).__airport as {
        flights: PlaneFlight[];
      };
      dbg.flights.length = 0;
      const { z, westX, eastX } = data.flight;
      const T = 95; // full cycle seconds
      const xApp0 = eastX + 2400,
        xTD = eastX - 420,
        xRot = westX + 850,
        xEnd = westX - 2400;
      for (let i = 0; i < flightRefs.current.length; i++) {
        const fm = flightRefs.current[i];
        if (!fm) continue;
        const t = ((((clock.elapsedTime + i * T * 0.53) % T) + T) % T) / T;
        let x: number, alt: number, pitch: number;
        if (t < 0.45) {
          const u = t / 0.45;
          x = xApp0 + (xTD - xApp0) * u;
          alt = 150 * (1 - u) * (1 - u * 0.35);
          pitch = 0.045 - u * 0.075; // flare near touchdown
        } else if (t < 0.62) {
          const u = (t - 0.45) / 0.17;
          x = xTD + (xRot - xTD) * u;
          alt = 0;
          pitch = -0.02;
        } else {
          const u = (t - 0.62) / 0.38;
          x = xRot + (xEnd - xRot) * u;
          alt = 175 * u * u;
          pitch = -0.16 + u * 0.1;
        }
        fm.group.position.set(x, alt, z);
        // moving toward -x: heading = atan2(-1, 0); YXZ so pitch is local
        fm.group.rotation.set(pitch, Math.atan2(-1, 0), 0, "YXZ");
        fm.strobe.visible = (clock.elapsedTime * 1.4 + i * 0.6) % 1 < 0.07;
        if (i === 0)
          dbg.flights.push({
            phase: Math.round(t * 100) / 100,
            x: Math.round(x),
            z: Math.round(z),
            alt: Math.round(alt),
            heading: Math.round(fm.group.rotation.y * 100) / 100,
            pitch: Math.round(pitch * 100) / 100,
          });
      }
    }

    // --- Sky Train shuttle: ping-pong with dwell at stations ---
    const g = shuttleRef.current;
    if (g && data.total > 100) {
      const sh = shuttle.current;
      if (sh.dwell > 0) {
        sh.dwell -= dt;
      } else {
        let target: number | null = null;
        for (const st of data.stations) {
          const ahead = sh.dir === 1 ? st.s > sh.s + 4 : st.s < sh.s - 4;
          if (
            ahead &&
            (target === null || Math.abs(st.s - sh.s) < Math.abs(target - sh.s))
          )
            target = st.s;
        }
        let v = 16;
        if (target !== null) {
          const gap = Math.abs(target - sh.s);
          if (gap < 45) v = Math.max(2, 16 * (gap / 45));
          if (gap < 2) {
            sh.dwell = 7;
            v = 0;
          }
        }
        sh.s += v * dt * sh.dir;
        if (sh.s >= data.total) {
          sh.s = data.total;
          sh.dir = -1;
          sh.dwell = 10;
        } else if (sh.s <= 0) {
          sh.s = 0;
          sh.dir = 1;
          sh.dwell = 10;
        }
      }
      let lo = 0,
        hi = data.cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (data.cum[mid] <= sh.s) lo = mid;
        else hi = mid;
      }
      const segLen = data.cum[hi] - data.cum[lo] || 1;
      const tt = (sh.s - data.cum[lo]) / segLen;
      const a = data.path[lo],
        b = data.path[hi];
      g.position.set(
        a.x + (b.x - a.x) * tt,
        GUIDEWAY_Y + 0.2,
        a.z + (b.z - a.z) * tt,
      );
      const fwd =
        sh.dir === 1
          ? { x: b.x - a.x, z: b.z - a.z }
          : { x: a.x - b.x, z: a.z - b.z };
      if (Math.hypot(fwd.x, fwd.z) > 0.01)
        g.rotation.y = Math.atan2(fwd.x, fwd.z);
    }
  });

  if (!data.runwayGeo && !data.guidewayGeo) return null;
  return (
    <group>
      {data.apronGeo && (
        <mesh geometry={data.apronGeo} receiveShadow>
          <meshStandardMaterial color={APRON} roughness={0.96} />
        </mesh>
      )}
      {data.taxiGeo && (
        <mesh geometry={data.taxiGeo} receiveShadow>
          <meshStandardMaterial color={TAXIWAY} roughness={0.96} />
        </mesh>
      )}
      {data.taxiLineGeo && (
        <mesh geometry={data.taxiLineGeo}>
          <meshStandardMaterial color={TAXI_LINE} roughness={0.85} />
        </mesh>
      )}
      {data.runwayGeo && (
        <mesh geometry={data.runwayGeo} receiveShadow>
          <meshStandardMaterial color={RUNWAY} roughness={0.97} />
        </mesh>
      )}
      {data.centerMesh && <primitive object={data.centerMesh} />}
      {data.thresholdMesh && <primitive object={data.thresholdMesh} />}
      {parkedMesh && <primitive object={parkedMesh} />}

      {data.tower && (
        <group position={[data.tower.x, 0, data.tower.z]}>
          {/* tapered shaft */}
          <mesh position={[0, data.tower.h / 2, 0]} castShadow>
            <cylinderGeometry args={[2.8, 6, data.tower.h, 12]} />
            <meshStandardMaterial color="#b9b4aa" roughness={0.8} />
          </mesh>
          {/* glass cab */}
          <mesh position={[0, data.tower.h + 2.6, 0]} castShadow>
            <cylinderGeometry args={[6.6, 5.4, 5.2, 12]} />
            <meshStandardMaterial
              color="#2c3d46"
              roughness={0.15}
              metalness={0.6}
            />
          </mesh>
          {/* cab roof + antenna */}
          <mesh position={[0, data.tower.h + 5.6, 0]}>
            <cylinderGeometry args={[7, 7, 0.8, 12]} />
            <meshStandardMaterial color="#8f8a80" roughness={0.8} />
          </mesh>
          <mesh position={[0, data.tower.h + 9, 0]}>
            <cylinderGeometry args={[0.25, 0.25, 6, 6]} />
            <meshStandardMaterial color="#6f7276" metalness={0.6} />
          </mesh>
          {/* pulsing red beacon */}
          <mesh position={[0, data.tower.h + 12.4, 0]}>
            <sphereGeometry args={[1.1, 10, 8]} />
            <meshStandardMaterial
              ref={beaconMat}
              color="#5a1010"
              emissive="#ff2020"
              emissiveIntensity={2}
              fog={false}
            />
          </mesh>
        </group>
      )}

      {flightMeshes.map((fm, i) => (
        <primitive key={i} object={fm.group} />
      ))}

      {data.guidewayGeo && (
        <mesh geometry={data.guidewayGeo}>
          <meshStandardMaterial color="#a7a7ad" roughness={0.9} />
        </mesh>
      )}
      {columnMesh && <primitive object={columnMesh} />}
      {data.stations.map((st, i) => (
        <group key={i} position={[st.x, 0, st.z]}>
          <mesh position={[0, GUIDEWAY_Y + 0.4, 0]}>
            <boxGeometry args={[20, 0.8, 6]} />
            <meshStandardMaterial color="#8b8b91" roughness={0.85} />
          </mesh>
          <mesh position={[0, GUIDEWAY_Y + 5.4, 0]}>
            <boxGeometry args={[22, 0.5, 7]} />
            <meshStandardMaterial color="#c8c4bc" roughness={0.7} />
          </mesh>
        </group>
      ))}
      {data.total > 100 && (
        <group ref={shuttleRef}>
          {[7.4, -7.4].map((off, i) => (
            <group key={i} position={[0, 0, off]}>
              <mesh position={[0, 1.7, 0]} castShadow>
                <boxGeometry args={[2.9, 2.9, 13.6]} />
                <meshStandardMaterial
                  color="#e8eaee"
                  roughness={0.35}
                  metalness={0.3}
                />
              </mesh>
              <mesh position={[0, 2.1, 0]}>
                <boxGeometry args={[2.96, 1.0, 12.6]} />
                <meshStandardMaterial
                  color="#24333c"
                  roughness={0.15}
                  metalness={0.6}
                />
              </mesh>
              <mesh position={[0, 3.4, 0]}>
                <boxGeometry args={[2.2, 0.5, 9]} />
                <meshStandardMaterial color="#c9ccd2" roughness={0.5} />
              </mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  );
}
