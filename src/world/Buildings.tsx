import { useMemo } from "react";
import * as THREE from "three";
import { CITY, type BuildingRaw } from "./cityModel";
import { mergeGeometries } from "./geometry";

// Phoenix palette: sand stucco, warm beige, brick, modern gray, downtown glass
const BUCKETS = [
  { color: "#cbb59a", roughness: 0.95, metalness: 0.0 }, // sand stucco
  { color: "#bfa88c", roughness: 0.95, metalness: 0.0 }, // beige
  { color: "#9a6b52", roughness: 0.9, metalness: 0.0 }, // brick
  { color: "#8d8d90", roughness: 0.7, metalness: 0.15 }, // modern gray
  { color: "#5f7f92", roughness: 0.25, metalness: 0.65 }, // glass tower
  { color: "#7d7a75", roughness: 0.9, metalness: 0.05 }, // concrete/parking
];
const ROOF_COLOR = "#4e4a46";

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
type LandmarkKind = "chase" | "arena";
const LANDMARKS: Record<string, LandmarkKind> = {
  "Chase Field": "chase",
  "Mortgage Matchup Center": "arena",
};

interface Landmark {
  kind: LandmarkKind;
  fp: [number, number][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
}

function bucketFor(b: BuildingRaw): number {
  if (b.type === "parking" || b.type === "garage" || b.type === "garages")
    return 5;
  if (b.height >= 40) return 4; // towers are glass
  const h = Math.abs(Math.sin(b.id * 7.13) * 10000) % 1;
  if (b.type === "office" || b.type === "commercial") return h < 0.5 ? 3 : 1;
  return [0, 0, 1, 2, 3][Math.floor(h * 5)]; // residential-ish mix, stucco-weighted
}

export function Buildings() {
  const { bucketMeshes, roofMesh, landmarkMeshes } = useMemo(() => {
    const perBucket: THREE.BufferGeometry[][] = BUCKETS.map(() => []);
    const roofs: THREE.BufferGeometry[] = [];

    const landmarks: Landmark[] = [];
    for (const b of CITY.buildings) {
      const fp = sanitizeFootprint(b.footprint);
      if (!fp) continue;
      const kind = b.name ? LANDMARKS[b.name] : undefined;
      if (kind) {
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
          // the big white roof reads as the landmark
          height: kind === "chase" ? 26 : b.height,
        });
        continue;
      }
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
      perBucket[bucketFor(b)].push(wall);

      const roof = new THREE.ShapeGeometry(shape);
      roof.rotateX(-Math.PI / 2);
      roof.translate(0, b.height + 0.02, 0);
      roofs.push(roof);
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

      const wallMat = new THREE.MeshStandardMaterial({
        color: lm.kind === "chase" ? "#b08968" : "#cfd3d6",
        roughness: 0.85,
        metalness: lm.kind === "chase" ? 0.0 : 0.25,
        side: THREE.DoubleSide,
      });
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

      const roofMat = new THREE.MeshStandardMaterial({
        color: "#e9e6df",
        roughness: 0.55,
        metalness: 0.05,
      });
      const flatRoof = new THREE.ShapeGeometry(shape);
      flatRoof.rotateX(-Math.PI / 2);
      flatRoof.translate(0, h + 0.02, 0);
      landmarkMeshes.push(new THREE.Mesh(flatRoof, roofMat));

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
      } else {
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
    }

    return { bucketMeshes, roofMesh, landmarkMeshes };
  }, []);

  return (
    <group>
      {bucketMeshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      {landmarkMeshes.map((m, i) => (
        <primitive key={`lm${i}`} object={m} />
      ))}
      <primitive object={roofMesh} />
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
