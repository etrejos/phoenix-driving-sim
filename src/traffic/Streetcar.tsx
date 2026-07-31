import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, useCityVersion, type Vec2 } from "../world/cityModel";

const SPEED = 8; // m/s
const DWELL = 9; // s at stops

/** Chain clipped tram runs into one continuous path (nearest-endpoint greedy). */
function buildPath(): Vec2[] {
  const runs = CITY.tram.map((r) => r.points).filter((p) => p.length > 1);
  if (!runs.length) return [];
  runs.sort((a, b) => b.length - a.length);
  const chain = runs.shift()!.slice();
  const d = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.z - b.z);
  for (;;) {
    const tail = chain[chain.length - 1];
    let best = -1,
      bestD = 30,
      flip = false;
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      const dS = d(tail, r[0]);
      const dE = d(tail, r[r.length - 1]);
      if (dS < bestD) {
        bestD = dS;
        best = i;
        flip = false;
      }
      if (dE < bestD) {
        bestD = dE;
        best = i;
        flip = true;
      }
    }
    if (best < 0) break;
    const r = runs.splice(best, 1)[0];
    chain.push(...(flip ? r.slice().reverse() : r));
  }
  // subdivide to <=6m
  const out: Vec2[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i],
      b = chain[i + 1];
    const len = d(a, b);
    const n = Math.max(1, Math.ceil(len / 6));
    for (let k = 0; k < n; k++)
      out.push({
        x: a.x + ((b.x - a.x) * k) / n,
        z: a.z + ((b.z - a.z) * k) / n,
      });
  }
  out.push(chain[chain.length - 1]);
  return out;
}

function guidewayGeometry(path: Vec2[]): THREE.BufferGeometry | null {
  if (path.length < 2) return null;
  const W = 2.4;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    const q = path[Math.min(i + 1, path.length - 1)];
    const q0 = path[Math.max(i - 1, 0)];
    let dx = q.x - q0.x,
      dz = q.z - q0.z;
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    pos.push(p.x - dz * (W / 2), 0.22, p.z + dx * (W / 2));
    pos.push(p.x + dz * (W / 2), 0.22, p.z - dx * (W / 2));
    if (i > 0) {
      const b = i * 2;
      idx.push(b - 2, b - 1, b, b - 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildTramMesh(): THREE.Group {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: "#eef0ee",
    roughness: 0.4,
    metalness: 0.25,
  });
  const skirtMat = new THREE.MeshStandardMaterial({
    color: "#2e7d5b", // Tempe streetcar green
    roughness: 0.5,
    metalness: 0.2,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: "#24333c",
    roughness: 0.15,
    metalness: 0.6,
  });
  const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 20), skirtMat);
  skirt.position.y = 0.85;
  const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.5, 20), bodyMat);
  body.position.y = 2.1;
  const glass = new THREE.Mesh(
    new THREE.BoxGeometry(2.66, 0.8, 18.4),
    glassMat,
  );
  glass.position.y = 2.35;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.4, 16), bodyMat);
  roof.position.y = 3.05;
  const equip = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 5), skirtMat);
  equip.position.y = 3.4;
  g.add(skirt, body, glass, roof, equip);
  g.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  return g;
}

interface CarState {
  s: number;
  dir: 1 | -1;
  dwell: number;
  served: Set<number>;
}

export function Streetcar() {
  const cv = useCityVersion();
  const carsRef = useRef<THREE.Group[]>([]);
  const { track, stops, cum, cars, trams, path } = useMemo(() => {
    const path = buildPath();
    const track = guidewayGeometry(path);
    const cum: number[] = [0];
    for (let i = 1; i < path.length; i++)
      cum.push(
        cum[i - 1] +
          Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z),
      );
    const total = cum[cum.length - 1] ?? 0;

    // project tram/light-rail stop nodes near the path onto s
    const stops: number[] = [];
    if (total > 0) {
      for (const st of CITY.stops) {
        let bestD = 20,
          bestS = -1;
        for (let i = 0; i < path.length; i++) {
          const dd = Math.hypot(path[i].x - st.x, path[i].z - st.z);
          if (dd < bestD) {
            bestD = dd;
            bestS = cum[i];
          }
        }
        if (bestS >= 0 && !stops.some((s) => Math.abs(s - bestS) < 40))
          stops.push(bestS);
      }
      stops.sort((a, b) => a - b);
    }

    const cars: CarState[] =
      total > 200
        ? [
            { s: 0, dir: 1, dwell: 0, served: new Set() },
            { s: total, dir: -1, dwell: 0, served: new Set() },
          ]
        : [];
    const trams = cars.map(() => buildTramMesh());

    (window as unknown as Record<string, unknown>).__streetcar = {
      pathLen: Math.round(total),
      stops: stops.length,
      cars,
      path: path.map((p) => ({ x: Math.round(p.x), z: Math.round(p.z) })),
    };
    return { track, stops, cum, cars, trams, path };
  }, [cv]);

  useFrame((_, dtRaw) => {
    const dt = Math.min(dtRaw, 0.1);
    if (!path.length || !cars.length) return;
    const total = cum[cum.length - 1];
    for (let ci = 0; ci < cars.length; ci++) {
      const c = cars[ci];
      if (c.dwell > 0) {
        c.dwell -= dt;
      } else {
        // next stop ahead in travel direction
        let target: number | null = null;
        for (const s of stops) {
          const ahead = c.dir === 1 ? s > c.s + 2 : s < c.s - 2;
          if (ahead && !c.served.has(s)) {
            if (target === null || Math.abs(s - c.s) < Math.abs(target - c.s))
              target = s;
          }
        }
        let v = SPEED;
        if (target !== null) {
          const gap = Math.abs(target - c.s);
          if (gap < 35) v = Math.max(1.6, SPEED * (gap / 35));
          if (gap < 1.6) {
            c.served.add(target);
            c.dwell = DWELL;
            v = 0;
          }
        }
        c.s += v * dt * c.dir;
        if (c.s >= total) {
          c.s = total;
          c.dir = -1;
          c.served.clear();
          c.dwell = DWELL;
        } else if (c.s <= 0) {
          c.s = 0;
          c.dir = 1;
          c.served.clear();
          c.dwell = DWELL;
        }
      }
      // place mesh
      const g = carsRef.current[ci];
      if (!g) continue;
      let lo = 0,
        hi = cum.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= c.s) lo = mid;
        else hi = mid;
      }
      const segLen = cum[hi] - cum[lo] || 1;
      const t = (c.s - cum[lo]) / segLen;
      const a = path[lo],
        b = path[hi];
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      g.position.set(x, 0.22, z);
      const fwd =
        c.dir === 1
          ? { x: b.x - a.x, z: b.z - a.z }
          : { x: a.x - b.x, z: a.z - b.z };
      if (Math.hypot(fwd.x, fwd.z) > 0.01)
        g.rotation.y = Math.atan2(fwd.x, fwd.z);
    }
  });

  if (!track || !cars.length) return null;
  return (
    <group>
      <mesh geometry={track}>
        <meshStandardMaterial color="#3a3835" roughness={0.9} />
      </mesh>
      {cars.map((_, i) => (
        <group
          key={i}
          ref={(el) => {
            if (el) carsRef.current[i] = el;
          }}
        >
          <primitive object={trams[i]} />
        </group>
      ))}
    </group>
  );
}
