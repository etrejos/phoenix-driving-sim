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

function bucketFor(b: BuildingRaw): number {
  if (b.type === "parking" || b.type === "garage" || b.type === "garages")
    return 5;
  if (b.height >= 40) return 4; // towers are glass
  const h = Math.abs(Math.sin(b.id * 7.13) * 10000) % 1;
  if (b.type === "office" || b.type === "commercial") return h < 0.5 ? 3 : 1;
  return [0, 0, 1, 2, 3][Math.floor(h * 5)]; // residential-ish mix, stucco-weighted
}

export function Buildings() {
  const { bucketMeshes, roofMesh } = useMemo(() => {
    const perBucket: THREE.BufferGeometry[][] = BUCKETS.map(() => []);
    const roofs: THREE.BufferGeometry[] = [];

    for (const b of CITY.buildings) {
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

    return { bucketMeshes, roofMesh };
  }, []);

  return (
    <group>
      {bucketMeshes.map((m, i) => (
        <primitive key={i} object={m} />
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
