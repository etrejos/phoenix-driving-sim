import { useMemo } from "react";
import * as THREE from "three";
import { CITY, useCityVersion } from "./cityModel";
import { mergeGeometries } from "./geometry";

// Arcadia citrus groves: orchard rows on big empty residential lots east
// of 7th St. Trees are seeded on a grid, kept clear of roads/buildings.
const GRID = 22; // orchard row spacing (m)
const MAX_TREES = 2200;

function buildRoadIndex(cell: number): Set<string> {
  const cells = new Set<string>();
  for (const r of CITY.roads) {
    for (const p of r.points) {
      cells.add(`${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`);
    }
  }
  return cells;
}
function nearRoad(cells: Set<string>, cell: number, x: number, z: number) {
  const cx = Math.floor(x / cell),
    cz = Math.floor(z / cell);
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      if (cells.has(`${cx + i},${cz + j}`)) return true;
  return false;
}

export function Citrus() {
  const cv = useCityVersion();
  const meshes = useMemo(() => {
    void cv;
    const roadCells = buildRoadIndex(12);
    const trunks: THREE.BufferGeometry[] = [];
    const canopy: THREE.BufferGeometry[] = [];
    const canopy2: THREE.BufferGeometry[] = [];
    const samplePts: [number, number][] = [];
    let n = 0;
    // Arcadia area: east of 7th St, south of the mountain-preserve fringe
    const x0 = 2100,
      x1 = Math.min(CITY.bounds.maxX - 30, 8900);
    const z0 = Math.max(CITY.bounds.minZ + 30, -8100),
      z1 = -4250;
    let row = 0;
    for (let z = z0; z < z1 && n < MAX_TREES; z += GRID, row++) {
      const xStart = x0 + (row % 2) * (GRID / 2);
      let rowN = 0;
      for (let x = xStart; x < x1 && n < MAX_TREES && rowN < 22; x += GRID) {
        if (nearRoad(roadCells, 12, x, z)) continue;
        // building proximity via the collision grid (2-cell ring, coarse)
        let blocked = false;
        for (let i = -1; i <= 1 && !blocked; i++)
          for (let j = -1; j <= 1 && !blocked; j++) {
            const arr = CITY.collisionGrid.get(
              `${Math.floor(x / CITY.gridCell) + i},${Math.floor(z / CITY.gridCell) + j}`,
            );
            if (!arr) continue;
            for (const b of arr) {
              let inside = 0;
              for (const [fx, fz] of b.footprint)
                if (Math.abs(fx - x) < 14 && Math.abs(fz - z) < 14) inside++;
              if (inside >= b.footprint.length) {
                blocked = true;
                break;
              }
            }
          }
        if (blocked) continue;
        const h = 1.6 + ((x * 7 + z * 13) % 10) * 0.06;
        const trunk = new THREE.CylinderGeometry(0.14, 0.2, h, 5);
        trunk.translate(x, h / 2, z);
        trunks.push(trunk);
        const r = 1.5 + ((x * 11 + z * 5) % 10) * 0.08;
        const blob = new THREE.IcosahedronGeometry(r, 0);
        blob.translate(x, h + r * 0.75, z);
        ((x + z) % 3 === 0 ? canopy2 : canopy).push(blob);
        if (n % 400 === 0) samplePts.push([x, z]);
        n++;
        rowN++;
      }
    }
    const out: THREE.Mesh[] = [];
    const add = (geos: THREE.BufferGeometry[], color: string) => {
      if (!geos.length) return;
      const m = new THREE.Mesh(
        mergeGeometries(geos),
        new THREE.MeshStandardMaterial({
          color,
          roughness: 0.95,
          flatShading: true,
        }),
      );
      m.castShadow = true;
      out.push(m);
    };
    add(trunks, "#5a4632");
    add(canopy, "#2e5230"); // foliage
    add(canopy2, "#567a2e"); // fruiting (orange-tinted) trees
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).__citrus = { n, samples: samplePts };
    return out;
  }, [cv]);

  return (
    <group>
      {meshes.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}
