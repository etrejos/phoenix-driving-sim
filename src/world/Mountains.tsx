import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, useCityVersion } from "./cityModel";

/** A distant ridge silhouette: vertical triangle strip along an arc around the city. */
function ridgeGeometry(
  cx: number,
  cz: number,
  radius: number,
  a0: number,
  a1: number,
  baseH: number,
  varH: number,
  seed: number,
  segs = 72,
): THREE.BufferGeometry {
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const ang = a0 + (a1 - a0) * t;
    const x = cx + Math.cos(ang) * radius;
    const z = cz + Math.sin(ang) * radius;
    const n =
      Math.sin(t * 16 + seed) * 0.42 +
      Math.sin(t * 43 + seed * 2.7) * 0.27 +
      Math.sin(t * 6.5 + seed * 1.3) * 0.5;
    const envelope = Math.sin(t * Math.PI) * 0.55 + 0.45;
    const h = baseH + varH * (n * 0.5 + 0.5) * envelope;
    const o = i * 6;
    positions[o] = x;
    positions[o + 1] = -5;
    positions[o + 2] = z;
    positions[o + 3] = x;
    positions[o + 4] = h;
    positions[o + 5] = z;
    if (i < segs) {
      const a = i * 2,
        b = i * 2 + 1,
        c = i * 2 + 2,
        d = i * 2 + 3;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

interface Ridge {
  geo: THREE.BufferGeometry;
  color: string;
  crisp?: boolean;
}

/** A rocky cone with radial noise: base ring at y=-5 rising to a peak.
 *  Squash/rotate to elongate along a ridge line. */
function peakGeometry(
  cx: number,
  cz: number,
  r: number,
  h: number,
  squashX: number,
  squashZ: number,
  rot: number,
  seed: number,
): THREE.BufferGeometry {
  const RINGS = 9,
    SEGS = 44;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let ri = 0; ri <= RINGS; ri++) {
    const t = ri / RINGS; // 0 apex .. 1 base
    const rad = r * Math.pow(t, 0.8);
    const y = h * (1 - Math.pow(t, 1.15)) - (ri === RINGS ? 5 : 0);
    for (let si = 0; si <= SEGS; si++) {
      const a = (si / SEGS) * Math.PI * 2;
      const n =
        Math.sin(a * 7 + seed) * 0.1 + Math.sin(a * 17 + seed * 2.3) * 0.055;
      const rr = rad * (1 + n * (0.35 + t));
      let lx = Math.cos(a) * rr * squashX,
        lz = Math.sin(a) * rr * squashZ;
      const x = cx + lx * Math.cos(rot) - lz * Math.sin(rot);
      const z = cz + lx * Math.sin(rot) + lz * Math.cos(rot);
      const yy =
        y + (ri > 0 && ri < RINGS ? Math.sin(a * 23 + seed * 5) * 6 * t : 0);
      positions.push(x, yy, z);
    }
  }
  const cols = SEGS + 1;
  for (let ri = 0; ri < RINGS; ri++) {
    for (let si = 0; si < SEGS; si++) {
      const a = ri * cols + si,
        b = a + 1,
        c = a + cols,
        d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Camelback Mountain: a close, straight ridge at the NE edge of Arcadia
 *  with the two-hump camel profile (head + hump). */
function camelbackGeometry(): THREE.BufferGeometry {
  const x0 = CITY.bounds.maxX - 900,
    x1 = CITY.bounds.maxX + 3400;
  const zBase = CITY.bounds.minZ - 550; // just beyond the north edge
  const segs = 64;
  const positions = new Float32Array((segs + 1) * 2 * 3);
  const indices: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = x0 + (x1 - x0) * t;
    // head (east hump) + taller hump (west)
    const head = 300 * Math.exp(-(((t - 0.78) / 0.11) ** 2));
    const hump = 380 * Math.exp(-(((t - 0.34) / 0.17) ** 2));
    const rough = Math.sin(t * 47) * 9 + Math.sin(t * 23 + 2.1) * 14;
    const h = 40 + head + hump + rough;
    const z = zBase + Math.sin(t * Math.PI) * 350; // slight bow toward viewer
    const o = i * 6;
    positions[o] = x;
    positions[o + 1] = -5;
    positions[o + 2] = z;
    positions[o + 3] = x;
    positions[o + 4] = h;
    positions[o + 5] = z;
    if (i < segs) {
      const a = i * 2,
        b = i * 2 + 1,
        c = i * 2 + 2,
        d = i * 2 + 3;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Phoenix horizon: South Mountain (south), Piestewa/Dreamy Draw (north),
 * Camelback (north-east). Unlit hazy silhouettes softened by fog.
 */
export function Mountains() {
  const cv = useCityVersion();
  const ridges = useMemo<Ridge[]>(() => {
    void cv;
    const cx = (CITY.bounds.minX + CITY.bounds.maxX) / 2;
    const cz = (CITY.bounds.minZ + CITY.bounds.maxZ) / 2;
    return [
      {
        // South Mountain — long, rolling (angle: 0 = +x east, π/2 = +z south)
        geo: ridgeGeometry(cx, cz, 3400, 0.35, 2.75, 120, 220, 3.1),
        color: "#9d8894",
      },
      {
        // Piestewa Peak area — north
        geo: ridgeGeometry(cx, cz, 3600, -1.65, -0.85, 90, 260, 7.7),
        color: "#93808e",
      },
      {
        // Camelback — distinct hump to the north-east
        geo: ridgeGeometry(cx, cz, 3200, -0.8, -0.1, 110, 300, 12.9),
        color: "#a08a92",
      },
      {
        // Camelback Mountain backdrop — close ridge over Arcadia
        geo: camelbackGeometry(),
        color: "#8a6a5c",
        crisp: true,
      },
      {
        // Piestewa Peak — sharp cone at the true summit coords (33.5476,
        // -112.0228); base radius matches the trail clip in cityModel.
        geo: peakGeometry(4757, -10709, 430, 300, 1.35, 0.95, -0.5, 3.7),
        color: "#7d5f4e",
        crisp: true,
      },
      {
        // Dreamy Draw hill — lower, rounder, NE of Piestewa
        geo: peakGeometry(5667, -11867, 520, 150, 1.5, 0.9, -0.9, 8.2),
        color: "#86685a",
        crisp: true,
      },
      // South Mountain range — three overlapping lobes running E-W just
      // south of the park bbox edge (z +11288). The real crest (~z +10980)
      // sits inside the drivable bbox, so the range is pushed ~1.3 km
      // south to keep Summit Rd and the trails out of the rock.
      {
        geo: peakGeometry(-1500, 12300, 1100, 260, 1.6, 0.9, 0.15, 5.1),
        color: "#7a5a48",
        crisp: true,
      },
      {
        // Main lobe (Mount Suppoa area) — carries the TV mast cluster
        geo: peakGeometry(800, 12300, 1100, 300, 1.6, 0.9, -0.1, 2.6),
        color: "#7d5c4a",
        crisp: true,
      },
      {
        geo: peakGeometry(3000, 12350, 1100, 240, 1.7, 0.9, -0.3, 9.4),
        color: "#7a5a48",
        crisp: true,
      },
    ];
  }, [cv]);

  return (
    <group>
      {ridges.map((r, i) => (
        <mesh key={i} geometry={r.geo}>
          {r.crisp ? (
            <meshStandardMaterial
              color={r.color}
              side={THREE.DoubleSide}
              roughness={1}
              metalness={0}
              flatShading
              fog={false}
            />
          ) : (
            <meshBasicMaterial color={r.color} side={THREE.DoubleSide} />
          )}
        </mesh>
      ))}
      <SouthMountainTowers />
    </group>
  );
}

/** The iconic South Mountain antenna farm: three steel masts on the main
 *  lobe summit (~y 300) with pulsing red obstruction beacons. */
function SouthMountainTowers() {
  const masts = useMemo(
    () => [
      { x: 740, z: 12290, h: 70 },
      { x: 810, z: 12275, h: 95 },
      { x: 880, z: 12305, h: 80 },
    ],
    [],
  );
  const beaconMat = useRef<THREE.MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    const m = beaconMat.current;
    if (m) m.emissiveIntensity = 1.6 + Math.sin(clock.elapsedTime * 2.2) * 1.3;
  });
  return (
    <group>
      {masts.map((m, i) => (
        <group key={i} position={[m.x, 0, m.z]}>
          {/* lattice mast */}
          <mesh position={[0, 292 + m.h / 2, 0]}>
            <cylinderGeometry args={[0.7, 2.4, m.h, 6]} />
            <meshStandardMaterial
              color="#3d3a3a"
              roughness={0.6}
              metalness={0.6}
              fog={false}
            />
          </mesh>
          {/* red beacon at the tip */}
          <mesh position={[0, 292 + m.h + 2.5, 0]}>
            <sphereGeometry args={[2.2, 10, 8]} />
            <meshStandardMaterial
              ref={i === 0 ? beaconMat : undefined}
              color="#5a1010"
              emissive="#ff2020"
              emissiveIntensity={2}
              fog={false}
            />
          </mesh>
        </group>
      ))}
    </group>
  );
}
