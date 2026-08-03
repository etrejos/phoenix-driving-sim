import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  CITY,
  HERITAGE_BLOCK,
  useCityVersion,
  type BuildingRaw,
} from "./cityModel";
import { mergeGeometries } from "./geometry";
import { dayNight } from "./dayNight";

// Phoenix palette: sand stucco, warm beige, brick, modern gray, downtown glass
const BUCKETS = [
  { color: "#cbb59a", roughness: 0.95, metalness: 0.0 }, // sand stucco
  { color: "#bfa88c", roughness: 0.95, metalness: 0.0 }, // beige
  { color: "#9a6b52", roughness: 0.9, metalness: 0.0 }, // brick
  { color: "#8d8d90", roughness: 0.7, metalness: 0.15 }, // modern gray
  { color: "#5f7f92", roughness: 0.25, metalness: 0.65 }, // glass tower
  { color: "#7d7a75", roughness: 0.9, metalness: 0.05 }, // concrete/parking
  { color: "#9d968a", roughness: 0.8, metalness: 0.3 }, // corrugated warehouse
  { color: "#7a4034", roughness: 0.85, metalness: 0.02 }, // historic brick
];
const ROOF_COLOR = "#4e4a46";

// --- Night window lights ----------------------------------------------------
// Procedural emissive windows injected into the bucket materials: world-space
// grid on vertical faces, per-cell hash decides lit/dark + warm/cool. No UVs
// or extra geometry; one shared uniform ramps with dayNight.night.
const windowNight = { value: 0 };

function injectWindowLights(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWinNight = windowNight;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying vec3 vWinWorld;\nvarying vec3 vWinNormal;",
      )
      .replace(
        "#include <beginnormal_vertex>",
        "#include <beginnormal_vertex>\nvWinNormal = normalize(mat3(modelMatrix) * objectNormal);",
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvWinWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWinWorld;
varying vec3 vWinNormal;
uniform float uWinNight;
float winHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
{
  vec3 wn = normalize(vWinNormal);
  if (uWinNight > 0.01 && abs(wn.y) < 0.5 && vWinWorld.y > 4.5) {
    // u runs along the wall, v up it; cell size ~ window bay
    vec2 tang = normalize(vec2(-wn.z, wn.x));
    float u = dot(vWinWorld.xz, tang);
    float fu = fract(u / 2.6);
    float fv = fract(vWinWorld.y / 3.1);
    if (fu > 0.22 && fu < 0.78 && fv > 0.28 && fv < 0.72) {
      // wall-plane offset so parallel walls of one building don't mirror
      float planeOff = floor(dot(vWinWorld.xz, wn.xz) / 5.0) * 17.31;
      vec2 cell = vec2(floor(u / 2.6), floor(vWinWorld.y / 3.1)) + planeOff;
      float h = winHash(cell);
      if (h < 0.38) {
        float warm = step(0.25, winHash(cell + 19.7));
        vec3 winColor = mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.82, 0.55), warm);
        totalEmissiveRadiance += winColor * (0.35 + winHash(cell + 7.3) * 0.65) * uWinNight * 0.55;
      }
    }
  }
}`,
      );
  };
}

const shoelace = (fp: [number, number][]): number => {
  let a = 0;
  for (let i = 0; i < fp.length; i++) {
    const [x1, z1] = fp[i];
    const [x2, z2] = fp[(i + 1) % fp.length];
    a += x1 * z2 - x2 * z1;
  }
  return a / 2;
};

/** Clean an OSM ring; if it triangulates badly (self-intersections), fall back to its bbox. */
function sanitizeFootprint(fp: [number, number][]): [number, number][] | null {
  const clean: [number, number][] = [];
  for (const p of fp) {
    const last = clean[clean.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.05)
      clean.push(p);
  }
  if (clean.length < 3) return null;
  const area = Math.abs(shoelace(clean));
  if (area < 5) return null;

  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const [x, z] of clean) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const contour = clean.map(([x, z]) => new THREE.Vector2(x, z));
  let triArea = 0;
  try {
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [a, b, c] of tris) {
      triArea +=
        Math.abs(
          (contour[b].x - contour[a].x) * (contour[c].y - contour[a].y) -
            (contour[c].x - contour[a].x) * (contour[b].y - contour[a].y),
        ) / 2;
    }
  } catch {
    triArea = 0;
  }
  // broken triangulation (self-intersecting ring) -> bbox fallback (wound CCW in shape space)
  if (Math.abs(triArea - area) > area * 0.15) {
    return [
      [minX, minZ],
      [minX, maxZ],
      [maxX, maxZ],
      [maxX, minZ],
    ];
  }
  // Normalize winding: positive shoelace in (x,z) == CW in shape space (sy=-z) -> inverted normals
  if (shoelace(clean) > 0) clean.reverse();
  return clean;
}

/** Landmarks pulled out of the merged buckets for custom detailing. */
type LandmarkKind =
  | "chase"
  | "arena"
  | "capitol"
  | "gammage"
  | "stadium"
  | "esplanade"
  | "biltmore";
const LANDMARKS: Record<string, LandmarkKind> = {
  "Chase Field": "chase",
  "Mortgage Matchup Center": "arena",
  "Arizona State Capitol": "capitol",
  "Mullett Arena": "arena",
  "Grady Gammage Memorial Auditorium": "gammage",
  "Esplanade I": "esplanade",
  "Esplanade II": "esplanade",
  "Arizona Biltmore, LXR Hotels & Resorts": "biltmore",
};

/** Exact map first, then regex fallbacks for names that vary in OSM. */
function landmarkKindFor(name: string): LandmarkKind | undefined {
  const exact = LANDMARKS[name];
  if (exact) return exact;
  if (/Grady Gammage|Gammage Memorial/i.test(name)) return "gammage";
  if (
    /Sun Devil Stadium|Mountain America Stadium|Scottsdale Stadium/i.test(name)
  )
    return "stadium";
  if (/^Esplanade\b/i.test(name)) return "esplanade";
  if (/Arizona Biltmore/i.test(name)) return "biltmore";
  return undefined;
}

interface Landmark {
  kind: LandmarkKind;
  fp: [number, number][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

// ---------- Roosevelt Row murals ----------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MURAL_PALETTES = [
  ["#e76f51", "#2a9d8f", "#e9c46a", "#264653"],
  ["#d64078", "#5e4b8b", "#f4f1de", "#e9c46a"],
  ["#2a9d8f", "#b08968", "#f4f1de", "#e76f51"],
];

/** Procedural Southwest-style mural art, deterministic per seed. */
function makeMuralTexture(seed: number): THREE.CanvasTexture {
  const rng = mulberry32(seed);
  const pal = MURAL_PALETTES[Math.floor(rng() * MURAL_PALETTES.length)];
  const W = 256,
    H = 144;
  const cv = document.createElement("canvas");
  cv.width = W;
  cv.height = H;
  const ctx = cv.getContext("2d")!;
  const style = rng();
  if (style < 0.4) {
    // desert sun over mountains
    ctx.fillStyle = pal[2];
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = pal[0];
    ctx.beginPath();
    ctx.arc(W * (0.3 + rng() * 0.4), H * 0.42, 26 + rng() * 12, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + rng() * 0.2;
      ctx.save();
      ctx.translate(W / 2, H * 0.42);
      ctx.rotate(a);
      ctx.fillStyle = pal[0];
      ctx.globalAlpha = 0.55;
      ctx.fillRect(34, -3, 16 + rng() * 10, 6);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    for (let m = 0; m < 3; m++) {
      ctx.fillStyle = pal[(1 + m) % pal.length];
      const mx = m * W * 0.33 - W * 0.08;
      ctx.beginPath();
      ctx.moveTo(mx, H * 0.78);
      ctx.lineTo(mx + W * 0.22, H * (0.45 + rng() * 0.1));
      ctx.lineTo(mx + W * 0.46, H * 0.78);
      ctx.closePath();
      ctx.fill();
    }
    for (let b = 0; b < 4; b++) {
      ctx.fillStyle = pal[b % pal.length];
      ctx.fillRect(0, H * 0.8 + b * 9, W, 5);
    }
  } else if (style < 0.7) {
    // zigzag weave
    ctx.fillStyle = pal[3];
    ctx.fillRect(0, 0, W, H);
    for (let row = 0; row < 6; row++) {
      ctx.strokeStyle = pal[row % 3];
      ctx.lineWidth = 7;
      ctx.beginPath();
      const y0 = 14 + row * 22;
      ctx.moveTo(0, y0);
      for (let x = 0; x <= W; x += 16)
        ctx.lineTo(x + 8, y0 + ((x / 16) % 2 === 0 ? -8 : 8));
      ctx.stroke();
    }
  } else {
    // diamond lattice
    ctx.fillStyle = pal[2];
    ctx.fillRect(0, 0, W, H);
    for (let row = 0; row < 4; row++) {
      for (let col = 0; col < 8; col++) {
        ctx.fillStyle = pal[(row + col) % pal.length];
        const cx = col * 34 + (row % 2 ? 17 : 0) + 8;
        const cy = row * 36 + 20;
        ctx.beginPath();
        ctx.moveTo(cx, cy - 13);
        ctx.lineTo(cx + 13, cy);
        ctx.lineTo(cx, cy + 13);
        ctx.lineTo(cx - 13, cy);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Buildings along Roosevelt St get a mural on their longest street-facing wall. */
function buildMurals(): THREE.Mesh[] {
  const roosevelt: THREE.Vector2[] = [];
  for (const r of CITY.roads) {
    if (!r.name || !/roosevelt/i.test(r.name)) continue;
    for (const p of r.points) roosevelt.push(new THREE.Vector2(p.x, p.z));
  }
  if (!roosevelt.length) return [];
  const nearestStreet = (x: number, z: number): THREE.Vector2 => {
    let best = roosevelt[0],
      bd = Infinity;
    for (const p of roosevelt) {
      const d = (p.x - x) ** 2 + (p.y - z) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  };

  interface Cand {
    b: BuildingRaw;
    mid: [number, number];
    out: [number, number];
    len: number;
    score: number;
  }
  const cands: Cand[] = [];
  for (const b of CITY.buildings) {
    if (b.name && landmarkKindFor(b.name)) continue;
    const fp = sanitizeFootprint(b.footprint);
    if (!fp || b.height < 5) continue;
    let cx = 0,
      cz = 0;
    for (const [x, z] of fp) {
      cx += x;
      cz += z;
    }
    cx /= fp.length;
    cz /= fp.length;
    const st = nearestStreet(cx, cz);
    if (Math.hypot(st.x - cx, st.y - cz) > 42) continue;
    // deterministic ~55% inclusion
    if ((Math.abs(Math.sin(b.id * 3.7)) * 10000) % 1 > 0.55) continue;

    for (let i = 0; i < fp.length; i++) {
      const [x1, z1] = fp[i];
      const [x2, z2] = fp[(i + 1) % fp.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 9) continue;
      const mx = (x1 + x2) / 2,
        mz = (z1 + z2) / 2;
      // outward = edge perp pointing away from centroid
      let nx = -(z2 - z1) / len,
        nz = (x2 - x1) / len;
      if (nx * (mx - cx) + nz * (mz - cz) < 0) {
        nx = -nx;
        nz = -nz;
      }
      const sp = nearestStreet(mx, mz);
      const sd = Math.hypot(sp.x - mx, sp.y - mz) || 1;
      const score = (nx * (sp.x - mx) + nz * (sp.y - mz)) / sd;
      if (score > 0.5)
        cands.push({ b, mid: [mx, mz], out: [nx, nz], len, score });
    }
  }
  cands.sort((a, b) => b.len * b.score - a.len * a.score);

  const meshes: THREE.Mesh[] = [];
  for (const c of cands.slice(0, 22)) {
    const w = c.len * 0.84;
    const h = Math.min(c.b.height * 0.72, 8);
    const geo = new THREE.PlaneGeometry(w, h);
    const mat = new THREE.MeshStandardMaterial({
      map: makeMuralTexture(c.b.id),
      roughness: 0.92,
      metalness: 0,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(
      c.mid[0] + c.out[0] * 0.09,
      h / 2 + 0.9,
      c.mid[1] + c.out[1] * 0.09,
    );
    m.rotation.y = Math.atan2(c.out[0], c.out[1]);
    meshes.push(m);
  }
  return meshes;
}

/** Loading docks on the street-facing walls of warehouse-district buildings:
 *  a raised concrete apron + dark dock doors spaced along the wall. */
function buildDocks(): THREE.Mesh[] {
  const roadPts: THREE.Vector2[] = [];
  for (const r of CITY.roads)
    for (const p of r.points)
      if (p.z > 430) roadPts.push(new THREE.Vector2(p.x, p.z));
  if (!roadPts.length) return [];
  const nearestRoad = (x: number, z: number): THREE.Vector2 => {
    let best = roadPts[0],
      bd = Infinity;
    for (const p of roadPts) {
      const d = (p.x - x) ** 2 + (p.y - z) ** 2;
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  };

  const doors: THREE.BufferGeometry[] = [];
  const aprons: THREE.BufferGeometry[] = [];
  let used = 0;
  for (const b of CITY.buildings) {
    if (used >= 28) break;
    if (b.name && landmarkKindFor(b.name)) continue;
    const isWarehouse = /warehouse|industrial/.test(b.type);
    const fp = sanitizeFootprint(b.footprint);
    if (!fp || b.height < 5 || b.height > 24) continue;
    let cx = 0,
      cz = 0;
    for (const [x, z] of fp) {
      cx += x;
      cz += z;
    }
    cx /= fp.length;
    cz /= fp.length;
    if (cz < 430) continue;
    if (!isWarehouse && cz < 480) continue;
    if ((Math.abs(Math.sin(b.id * 2.9)) * 10000) % 1 > 0.6) continue;

    // longest edge facing the nearest road
    let best: {
      mid: [number, number];
      out: [number, number];
      len: number;
    } | null = null;
    for (let i = 0; i < fp.length; i++) {
      const [x1, z1] = fp[i];
      const [x2, z2] = fp[(i + 1) % fp.length];
      const len = Math.hypot(x2 - x1, z2 - z1);
      if (len < 14) continue;
      const mx = (x1 + x2) / 2,
        mz = (z1 + z2) / 2;
      let nx = -(z2 - z1) / len,
        nz = (x2 - x1) / len;
      if (nx * (mx - cx) + nz * (mz - cz) < 0) {
        nx = -nx;
        nz = -nz;
      }
      const sp = nearestRoad(mx, mz);
      const sd = Math.hypot(sp.x - mx, sp.y - mz) || 1;
      const score = (nx * (sp.x - mx) + nz * (sp.y - mz)) / sd;
      if (score > 0.5 && (!best || len > best.len))
        best = { mid: [mx, mz], out: [nx, nz], len };
    }
    if (!best) continue;
    used++;

    const ang = Math.atan2(best.out[0], best.out[1]);
    const tx = best.out[1],
      tz = -best.out[0]; // wall tangent
    const apron = new THREE.BoxGeometry(best.len * 0.8, 1.1, 3.4);
    apron.rotateY(ang);
    apron.translate(
      best.mid[0] + best.out[0] * 1.85,
      0.55,
      best.mid[1] + best.out[1] * 1.85,
    );
    aprons.push(apron);
    const n = Math.floor(best.len / 5.5);
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) * (best.len / n) - best.len / 2;
      const door = new THREE.BoxGeometry(2.4, 2.6, 0.15);
      door.rotateY(ang);
      door.translate(
        best.mid[0] + tx * s + best.out[0] * 0.12,
        1.45,
        best.mid[1] + tz * s + best.out[1] * 0.12,
      );
      doors.push(door);
    }
  }

  const meshes: THREE.Mesh[] = [];
  if (aprons.length)
    meshes.push(
      new THREE.Mesh(
        mergeGeometries(aprons),
        new THREE.MeshStandardMaterial({ color: "#8a867e", roughness: 0.95 }),
      ),
    );
  if (doors.length)
    meshes.push(
      new THREE.Mesh(
        mergeGeometries(doors),
        new THREE.MeshStandardMaterial({
          color: "#3a3d40",
          roughness: 0.6,
          metalness: 0.4,
        }),
      ),
    );
  return meshes;
}

/** Heritage Square block: low-rise buildings in the historic block get the
 *  brick + gabled-roof treatment. */
function isHeritage(b: BuildingRaw): boolean {
  if (b.height >= 14) return false;
  let cx = 0,
    cz = 0;
  for (const [x, z] of b.footprint) {
    cx += x;
    cz += z;
  }
  cx /= b.footprint.length;
  cz /= b.footprint.length;
  return (
    cx > HERITAGE_BLOCK.minX &&
    cx < HERITAGE_BLOCK.maxX &&
    cz > HERITAGE_BLOCK.minZ &&
    cz < HERITAGE_BLOCK.maxZ
  );
}

/** Simple gabled roof: ridge along the footprint bbox's longer axis. */
function gableGeometry(
  cx: number,
  cz: number,
  w: number,
  d: number,
  h: number,
  alongX: boolean,
): THREE.BufferGeometry {
  const rise = Math.min(1.7, Math.max(0.8, Math.min(w, d) * 0.22));
  const hw = w / 2 + 0.35,
    hd = d / 2 + 0.35;
  const y = h,
    yr = h + rise;
  const pos: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => {
    pos.push(...a, ...b, ...c);
  };
  // south slope (z = -hd)
  tri([-hw, y, -hd], [hw, y, -hd], [hw, yr, 0]);
  tri([-hw, y, -hd], [hw, yr, 0], [-hw, yr, 0]);
  // north slope (z = +hd)
  tri([hw, y, hd], [-hw, y, hd], [-hw, yr, 0]);
  tri([hw, y, hd], [-hw, yr, 0], [hw, yr, 0]);
  // gable ends (x = ±hw)
  tri([-hw, y, hd], [-hw, y, -hd], [-hw, yr, 0]);
  tri([hw, y, -hd], [hw, y, hd], [hw, yr, 0]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  if (!alongX) g.rotateY(Math.PI / 2);
  g.translate(cx, 0, cz);
  return g;
}

function bucketFor(b: BuildingRaw): number {
  if (b.type === "parking" || b.type === "garage" || b.type === "garages")
    return 5;
  if (isHeritage(b)) return 7;
  if (/warehouse|industrial/.test(b.type)) return 6;
  // warehouse district (south of Jackson): low-rise gets the corrugated look
  if (b.height < 16) {
    let cz = 0;
    for (const [, z] of b.footprint) cz += z;
    cz /= b.footprint.length;
    if (cz > 480 && (Math.abs(Math.sin(b.id * 5.31)) * 10000) % 1 < 0.7)
      return 6;
  }
  if (b.height >= 40) return 4; // towers are glass
  const h = Math.abs(Math.sin(b.id * 7.13) * 10000) % 1;
  if (b.type === "office" || b.type === "commercial") return h < 0.5 ? 3 : 1;
  return [0, 0, 1, 2, 3][Math.floor(h * 5)]; // residential-ish mix, stucco-weighted
}

interface DistrictGroup {
  sig: string;
  bucketMeshes: THREE.Mesh[];
  roofMesh: THREE.Mesh | null;
  gableMesh: THREE.Mesh | null;
}

export function Buildings() {
  const cv = useCityVersion();
  const groupCache = useRef(new Map<string, DistrictGroup>());
  useFrame(() => {
    windowNight.value = dayNight.night;
  });
  const {
    bucketMeshes,
    roofMeshes,
    gableMeshes,
    landmarkMeshes,
    muralMeshes,
    dockMeshes,
  } = useMemo(() => {
    // Landmarks are pulled out globally (few); the rest is extruded per
    // district into cached bucket/roof/gable groups so streaming arrivals
    // only rebuild the incoming district's meshes.
    const landmarks: Landmark[] = [];
    const byDistrict = new Map<string, typeof CITY.buildings>();
    for (const b of CITY.buildings) {
      const kind = b.name ? landmarkKindFor(b.name) : undefined;
      if (kind) {
        const fp = sanitizeFootprint(b.footprint);
        if (!fp) continue;
        let minX = Infinity,
          maxX = -Infinity,
          minZ = Infinity,
          maxZ = -Infinity;
        for (const [x, z] of fp) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        landmarks.push({
          kind,
          fp,
          minX,
          maxX,
          minZ,
          maxZ,
          // Chase Field's OSM height (73.7) reads as a tower; cap the walls,
          // the big white roof reads as the landmark. The Esplanade towers
          // are ~100 m bronze slabs (OSM says 42); the Biltmore is a low
          // sprawl, clamp it.
          height:
            kind === "chase"
              ? 26
              : kind === "esplanade"
                ? 88
                : kind === "biltmore"
                  ? Math.min(b.height, 13)
                  : b.height,
        });
        continue;
      }
      const d = b.district ?? "downtown-core";
      const arr = byDistrict.get(d) ?? [];
      arr.push(b);
      byDistrict.set(d, arr);
    }

    const cache = groupCache.current;
    for (const [d, buildings] of byDistrict) {
      let pts = 0,
        hsum = 0;
      for (const b of buildings) {
        pts += b.footprint.length;
        hsum += b.height;
      }
      const sig = `${buildings.length}:${pts}:${Math.round(hsum)}`;
      const prev = cache.get(d);
      if (prev && prev.sig === sig) continue;
      if (prev) {
        for (const m of prev.bucketMeshes) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
        prev.roofMesh?.geometry.dispose();
        prev.gableMesh?.geometry.dispose();
      }

      const perBucket: THREE.BufferGeometry[][] = BUCKETS.map(() => []);
      const roofs: THREE.BufferGeometry[] = [];
      const gables: THREE.BufferGeometry[] = [];
      for (const b of buildings) {
        const fp = sanitizeFootprint(b.footprint);
        if (!fp) continue;
        const shape = new THREE.Shape();
        fp.forEach(([x, z], i) => {
          if (i === 0) shape.moveTo(x, -z);
          else shape.lineTo(x, -z);
        });
        shape.closePath();

        const wall = new THREE.ExtrudeGeometry(shape, {
          depth: b.height,
          bevelEnabled: false,
        });
        wall.rotateX(-Math.PI / 2);
        wall.computeVertexNormals();
        const bucket = bucketFor(b);
        perBucket[bucket].push(wall);

        if (bucket === 7) {
          // historic house: gabled shingle roof instead of a flat slab
          let minX = Infinity,
            maxX = -Infinity,
            minZ = Infinity,
            maxZ = -Infinity;
          for (const [x, z] of fp) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
          }
          gables.push(
            gableGeometry(
              (minX + maxX) / 2,
              (minZ + maxZ) / 2,
              maxX - minX,
              maxZ - minZ,
              b.height,
              maxX - minX >= maxZ - minZ,
            ),
          );
        } else {
          const roof = new THREE.ShapeGeometry(shape);
          roof.rotateX(-Math.PI / 2);
          roof.translate(0, b.height + 0.02, 0);
          roofs.push(roof);
        }
      }

      const bucketMeshes: THREE.Mesh[] = [];
      perBucket.forEach((geos, i) => {
        if (!geos.length) return;
        const merged = mergeGeometriesNonIndexed(geos);
        const mat = new THREE.MeshStandardMaterial({
          color: BUCKETS[i].color,
          roughness: BUCKETS[i].roughness,
          metalness: BUCKETS[i].metalness,
          side: THREE.DoubleSide,
        });
        injectWindowLights(mat);
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        bucketMeshes.push(mesh);
      });

      const roofMesh = new THREE.Mesh(
        mergeGeometries(roofs),
        new THREE.MeshStandardMaterial({
          color: ROOF_COLOR,
          roughness: 0.95,
          side: THREE.DoubleSide,
        }),
      );
      roofMesh.receiveShadow = true;

      // Heritage Square gabled roofs (dark shingles)
      let gableMesh: THREE.Mesh | null = null;
      if (gables.length) {
        gableMesh = new THREE.Mesh(
          mergeGeometriesNonIndexed(gables),
          new THREE.MeshStandardMaterial({
            color: "#4a3a34",
            roughness: 0.9,
            side: THREE.DoubleSide,
          }),
        );
        gableMesh.castShadow = true;
      }
      cache.set(d, { sig, bucketMeshes, roofMesh, gableMesh });
    }
    for (const [d, g] of cache) {
      if (!byDistrict.has(d)) {
        for (const m of g.bucketMeshes) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
        g.roofMesh?.geometry.dispose();
        g.gableMesh?.geometry.dispose();
        cache.delete(d);
      }
    }
    const bucketMeshes: THREE.Mesh[] = [];
    const roofMeshes: THREE.Mesh[] = [];
    const gableMeshes: THREE.Mesh[] = [];
    for (const g of cache.values()) {
      bucketMeshes.push(...g.bucketMeshes);
      if (g.roofMesh) roofMeshes.push(g.roofMesh);
      if (g.gableMesh) gableMeshes.push(g.gableMesh);
    }

    // --- landmarks: custom walls, big recognizable roofs ---
    const landmarkMeshes: THREE.Mesh[] = [];
    for (const lm of landmarks) {
      const shape = new THREE.Shape();
      lm.fp.forEach(([x, z], i) => {
        if (i === 0) shape.moveTo(x, -z);
        else shape.lineTo(x, -z);
      });
      shape.closePath();
      const cx = (lm.minX + lm.maxX) / 2,
        cz = (lm.minZ + lm.maxZ) / 2;
      const w = lm.maxX - lm.minX,
        d = lm.maxZ - lm.minZ;
      const h = lm.height;

      const wallColor =
        lm.kind === "chase"
          ? "#b08968"
          : lm.kind === "capitol"
            ? "#d8c9a8" // sandstone
            : lm.kind === "gammage"
              ? "#c9a18a" // rose-tan concrete
              : lm.kind === "stadium"
                ? "#b9b3aa" // bowl concrete
                : lm.kind === "esplanade"
                  ? "#6f4c24" // bronze glass
                  : lm.kind === "biltmore"
                    ? "#e6d2ac" // warm Wright-textile-block sand
                    : "#cfd3d6";
      const wallMat = new THREE.MeshStandardMaterial({
        color: wallColor,
        roughness: lm.kind === "esplanade" ? 0.3 : 0.85,
        metalness:
          lm.kind === "esplanade" ? 0.55 : lm.kind === "arena" ? 0.25 : 0.0,
        side: THREE.DoubleSide,
      });
      if (lm.kind !== "gammage" && lm.kind !== "stadium") {
        const wall = new THREE.ExtrudeGeometry(shape, {
          depth: h,
          bevelEnabled: false,
        });
        wall.rotateX(-Math.PI / 2);
        wall.computeVertexNormals();
        const wallMesh = new THREE.Mesh(wall, wallMat);
        wallMesh.castShadow = true;
        wallMesh.receiveShadow = true;
        landmarkMeshes.push(wallMesh);
      }

      const roofMat = new THREE.MeshStandardMaterial({
        color:
          lm.kind === "biltmore"
            ? "#7d9272" // sage-green copper
            : lm.kind === "esplanade"
              ? "#33241a" // dark bronze
              : "#e9e6df",
        roughness: 0.55,
        metalness: 0.05,
      });
      if (lm.kind !== "gammage" && lm.kind !== "stadium") {
        const flatRoof = new THREE.ShapeGeometry(shape);
        flatRoof.rotateX(-Math.PI / 2);
        flatRoof.translate(0, h + 0.02, 0);
        landmarkMeshes.push(new THREE.Mesh(flatRoof, roofMat));
      }

      if (lm.kind === "gammage") {
        // Grady Gammage: round drum + colonnade ring + overhanging cap disc
        const r = Math.min(w, d) * 0.5;
        const concMat = new THREE.MeshStandardMaterial({
          color: "#d9c2ac",
          roughness: 0.8,
        });
        const drum = new THREE.CylinderGeometry(
          r * 0.55,
          r * 0.6,
          h * 0.55,
          28,
        );
        const drumMesh = new THREE.Mesh(drum, wallMat);
        drumMesh.position.set(cx, h * 0.275, cz);
        drumMesh.castShadow = true;
        landmarkMeshes.push(drumMesh);

        const colGeo = new THREE.CylinderGeometry(0.32, 0.32, h, 6);
        const cols: THREE.BufferGeometry[] = [];
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * Math.PI * 2;
          const c = colGeo.clone();
          c.translate(
            cx + Math.cos(a) * r * 0.82,
            h / 2,
            cz + Math.sin(a) * r * 0.82,
          );
          cols.push(c);
        }
        const colsMesh = new THREE.Mesh(
          mergeGeometriesNonIndexed(cols),
          concMat,
        );
        colsMesh.castShadow = true;
        landmarkMeshes.push(colsMesh);

        const cap = new THREE.CylinderGeometry(r * 0.98, r * 0.98, 1.1, 28);
        const capMesh = new THREE.Mesh(cap, concMat);
        capMesh.position.set(cx, h + 0.55, cz);
        capMesh.castShadow = true;
        landmarkMeshes.push(capMesh);
        continue;
      }

      if (lm.kind === "stadium") {
        // Sun Devil Stadium: open bowl — rim band + sunken green field
        const rx = w * 0.5,
          rz = d * 0.5;
        const rim = new THREE.CylinderGeometry(1, 1, 1.4, 36, 1, true);
        const rimMesh = new THREE.Mesh(
          rim,
          new THREE.MeshStandardMaterial({
            color: "#8c1d40", // ASU maroon
            roughness: 0.6,
            side: THREE.DoubleSide,
          }),
        );
        rimMesh.scale.set(rx, 1, rz);
        rimMesh.position.set(cx, h - 0.7, cz);
        landmarkMeshes.push(rimMesh);

        const field = new THREE.CircleGeometry(0.78, 30);
        field.rotateX(-Math.PI / 2);
        const fieldMesh = new THREE.Mesh(
          field,
          new THREE.MeshStandardMaterial({ color: "#3f7a3a", roughness: 1 }),
        );
        fieldMesh.scale.set(rx, 1, rz);
        fieldMesh.position.set(cx, 0.4, cz);
        landmarkMeshes.push(fieldMesh);
        continue;
      }

      if (lm.kind === "chase") {
        // white retractable-roof arch along the longer axis
        const alongX = w >= d;
        const len = (alongX ? w : d) * 0.96;
        const r = (alongX ? d : w) * 0.46;
        const arch = new THREE.CylinderGeometry(
          r,
          r,
          len,
          24,
          1,
          true,
          0,
          Math.PI,
        );
        arch.rotateZ(Math.PI / 2); // cylinder axis -> x, opening faces down
        arch.scale(1, 0.28, 1); // shallow arc, not a semicircular hangar
        if (!alongX) arch.rotateY(Math.PI / 2);
        const archMesh = new THREE.Mesh(arch, roofMat);
        archMesh.position.set(cx, h, cz);
        archMesh.castShadow = true;
        landmarkMeshes.push(archMesh);
      } else if (lm.kind === "capitol") {
        // copper dome on a drum, with a lantern on top
        const copperMat = new THREE.MeshStandardMaterial({
          color: "#b87333",
          roughness: 0.42,
          metalness: 0.65,
        });
        const stoneMat = new THREE.MeshStandardMaterial({
          color: "#e2d9c0",
          roughness: 0.85,
        });
        const drumR = Math.min(w, d) * 0.15;
        const drum = new THREE.CylinderGeometry(drumR, drumR, 4.5, 18);
        const drumMesh = new THREE.Mesh(drum, stoneMat);
        drumMesh.position.set(cx, h + 2.2, cz);
        drumMesh.castShadow = true;
        landmarkMeshes.push(drumMesh);

        const dome = new THREE.SphereGeometry(
          drumR * 1.04,
          24,
          10,
          0,
          Math.PI * 2,
          0,
          Math.PI / 2,
        );
        dome.scale(1, 0.72, 1);
        const domeMesh = new THREE.Mesh(dome, copperMat);
        domeMesh.position.set(cx, h + 4.4, cz);
        domeMesh.castShadow = true;
        landmarkMeshes.push(domeMesh);

        const lantern = new THREE.CylinderGeometry(1.5, 1.8, 3.0, 10);
        const lanternMesh = new THREE.Mesh(lantern, stoneMat);
        lanternMesh.position.set(cx, h + 4.4 + drumR * 0.72 + 1.4, cz);
        landmarkMeshes.push(lanternMesh);
        const tip = new THREE.ConeGeometry(1.1, 1.6, 10);
        const tipMesh = new THREE.Mesh(tip, copperMat);
        tipMesh.position.set(cx, h + 4.4 + drumR * 0.72 + 3.6, cz);
        landmarkMeshes.push(tipMesh);
      } else if (lm.kind === "arena") {
        // arena: low white dome + Suns-purple band at the rim
        const r = Math.min(w, d) * 0.46;
        const dome = new THREE.SphereGeometry(
          r,
          28,
          10,
          0,
          Math.PI * 2,
          0,
          Math.PI / 2,
        );
        dome.scale(1, 0.42, 1);
        const domeMesh = new THREE.Mesh(dome, roofMat);
        domeMesh.position.set(cx, h, cz);
        domeMesh.castShadow = true;
        landmarkMeshes.push(domeMesh);

        const band = new THREE.TorusGeometry(r * 0.98, 0.55, 8, 36);
        band.rotateX(Math.PI / 2);
        const bandMesh = new THREE.Mesh(
          band,
          new THREE.MeshStandardMaterial({
            color: "#5e4b8b",
            emissive: "#7a5aa8",
            emissiveIntensity: 0.5,
            roughness: 0.5,
          }),
        );
        bandMesh.position.set(cx, h * 0.82, cz);
        landmarkMeshes.push(bandMesh);
      }
      if (lm.kind === "esplanade") {
        // white lattice crown band near the top + rooftop mechanical box
        const crown = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.5, 1.4, d + 0.5),
          new THREE.MeshStandardMaterial({
            color: "#e8e2d4",
            roughness: 0.5,
          }),
        );
        crown.position.set(cx, h - 2.2, cz);
        landmarkMeshes.push(crown);
        const mech = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.32, 2.6, d * 0.26),
          wallMat,
        );
        mech.position.set(cx, h + 1.3, cz);
        mech.castShadow = true;
        landmarkMeshes.push(mech);
      }
      // biltmore: the low sage-roofed sprawl itself is the landmark
    }

    return {
      bucketMeshes,
      roofMeshes,
      gableMeshes,
      landmarkMeshes,
      muralMeshes: buildMurals(),
      dockMeshes: buildDocks(),
    };
    // cv re-derives on district arrivals; bucket groups are cached by district
  }, [cv]);

  return (
    <group>
      {bucketMeshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      {landmarkMeshes.map((m, i) => (
        <primitive key={`lm${i}`} object={m} />
      ))}
      {muralMeshes.map((m, i) => (
        <primitive key={`mu${i}`} object={m} />
      ))}
      {dockMeshes.map((m, i) => (
        <primitive key={`dk${i}`} object={m} />
      ))}
      {gableMeshes.map((m, i) => (
        <primitive key={`g${i}`} object={m} />
      ))}
      {roofMeshes.map((m, i) => (
        <primitive key={`rf${i}`} object={m} />
      ))}
    </group>
  );
}

function mergeGeometriesNonIndexed(
  geos: THREE.BufferGeometry[],
): THREE.BufferGeometry {
  let vCount = 0;
  for (const g of geos) vCount += g.getAttribute("position").count;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  let off = 0;
  for (const g of geos) {
    const pos = g.getAttribute("position") as THREE.BufferAttribute;
    const nor = g.getAttribute("normal") as THREE.BufferAttribute;
    positions.set(pos.array as Float32Array, off * 3);
    if (nor) normals.set(nor.array as Float32Array, off * 3);
    off += pos.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  merged.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return merged;
}
