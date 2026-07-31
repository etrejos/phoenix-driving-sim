import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CITY, useCityVersion, type Vec2 } from "../world/cityModel";
import { trafficState } from "./registry";

const CAR_LEN = 13.2; // car body length
const CAR_STEP = 14.6; // center-to-center spacing (includes gangway gap)
const CARS_PER_TRAIN = 3;
const MAX_SPEED = 12.5; // ~28 mph
const ACCEL = 1.1;
const DWELL = 6; // station dwell seconds
const STOP_SPACING = 300;

interface Track {
  length: number;
  at: (s: number) => { x: number; z: number; heading: number };
  /** arc positions of real station nodes on this track (sorted) */
  stops: number[];
}

interface TrainState {
  track: Track;
  s: number; // arc position of the leading car center
  dir: 1 | -1;
  speed: number;
  dwellT: number;
  nextStop: number;
  cars: THREE.Group[];
}

function buildTrack(points: Vec2[]): Track {
  const cum: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(
      cum[i - 1] +
        Math.hypot(
          points[i].x - points[i - 1].x,
          points[i].z - points[i - 1].z,
        ),
    );
  }
  const length = cum[cum.length - 1];
  const at = (rawS: number) => {
    const s = Math.max(0, Math.min(length, rawS));
    let lo = 0,
      hi = cum.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cum[mid] <= s) lo = mid;
      else hi = mid;
    }
    const a = points[lo];
    const b = points[Math.min(hi, points.length - 1)];
    const seg = cum[hi] - cum[lo] || 1;
    const t = (s - cum[lo]) / seg;
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      heading: Math.atan2(b.x - a.x, b.z - a.z),
    };
  };
  // project real station nodes onto the track (nearest sample within 12 m)
  const stops: number[] = [];
  for (const st of CITY.stops) {
    let bestS = 0,
      bestD = 12;
    for (let s = 0; s <= length; s += 12) {
      const p = at(s);
      const d = Math.hypot(p.x - st.x, p.z - st.z);
      if (d < bestD) {
        bestD = d;
        bestS = s;
      }
    }
    if (bestD < 12 && !stops.some((o) => Math.abs(o - bestS) < 50))
      stops.push(bestS);
  }
  stops.sort((a, b) => a - b);
  return { length, at, stops };
}

function trackEndS(track: Track, dir: 1 | -1): number {
  const span = (CARS_PER_TRAIN - 1) * CAR_STEP;
  return dir === 1 ? track.length - span - 2 : 2;
}

/** Next station stop ahead of `s` in travel direction, clamped to the line
 *  end; falls back to fixed spacing on tracks without station data. */
function nextStopOn(track: Track, s: number, dir: 1 | -1): number {
  let n: number | undefined;
  if (track.stops.length) {
    n =
      dir === 1
        ? track.stops.find((o) => o > s + 1)
        : [...track.stops].reverse().find((o) => o < s - 1);
  }
  if (n === undefined) {
    n =
      dir === 1
        ? Math.ceil((s + 1) / STOP_SPACING) * STOP_SPACING
        : Math.floor((s - 1) / STOP_SPACING) * STOP_SPACING;
  }
  const e = trackEndS(track, dir);
  return dir === 1 ? Math.min(n, e) : Math.max(n, e);
}

function buildCar(
  mats: {
    body: THREE.Material;
    window: THREE.Material;
    stripe: THREE.Material;
    dark: THREE.Material;
  },
  middle: boolean,
): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(2.65, 2.5, CAR_LEN),
    mats.body,
  );
  body.position.y = 1.75;
  body.castShadow = true;
  g.add(body);
  const windows = new THREE.Mesh(
    new THREE.BoxGeometry(2.7, 0.85, CAR_LEN - 1.4),
    mats.window,
  );
  windows.position.y = 2.35;
  g.add(windows);
  const stripe = new THREE.Mesh(
    new THREE.BoxGeometry(2.72, 0.3, CAR_LEN - 0.6),
    mats.stripe,
  );
  stripe.position.y = 1.35;
  g.add(stripe);
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(2.2, 0.18, CAR_LEN - 1),
    mats.dark,
  );
  roof.position.y = 3.06;
  g.add(roof);
  for (const bz of [-CAR_LEN / 2 + 2, CAR_LEN / 2 - 2]) {
    const bogie = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 0.6, 2.6),
      mats.dark,
    );
    bogie.position.set(0, 0.4, bz);
    g.add(bogie);
  }
  if (middle) {
    const pantograph = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 0.5, 2.2),
      mats.dark,
    );
    pantograph.position.y = 3.4;
    g.add(pantograph);
  }
  return g;
}

export function Train() {
  const cv = useCityVersion();
  const trains = useMemo(() => {
    void cv;
    // four longest rail polylines get a train each (Central Ave pair +
    // the downtown Washington/Jefferson couplet)
    const lines = CITY.rail
      .map((r) => buildTrack(r.points))
      .filter((t) => t.length > 150)
      .sort((a, b) => b.length - a.length)
      .slice(0, 4);

    const mats = {
      body: new THREE.MeshStandardMaterial({
        color: "#c9ced4",
        roughness: 0.35,
        metalness: 0.6,
      }),
      window: new THREE.MeshStandardMaterial({
        color: "#15222b",
        roughness: 0.1,
        metalness: 0.8,
      }),
      stripe: new THREE.MeshStandardMaterial({
        color: "#0e8fa3",
        roughness: 0.5,
      }),
      dark: new THREE.MeshStandardMaterial({
        color: "#2a2d31",
        roughness: 0.7,
      }),
    };

    return lines.map((track, ti): TrainState => {
      const s = track.length * (ti % 2 === 0 ? 0.25 : 0.7);
      const cars: THREE.Group[] = [];
      for (let i = 0; i < CARS_PER_TRAIN; i++)
        cars.push(buildCar(mats, i === 1));
      const dir = (ti % 2 === 0 ? 1 : -1) as 1 | -1;
      const firstStop = nextStopOn(track, s, dir);
      return {
        track,
        s,
        dir,
        speed: 0,
        dwellT: 2 + ti * 3,
        nextStop: firstStop,
        cars,
      };
    });
  }, [cv]);

  const ref = useRef(trains);
  ref.current = trains;

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    trafficState.trains.length = ref.current.length;

    ref.current.forEach((tr, ti) => {
      const { track } = tr;
      const span = (CARS_PER_TRAIN - 1) * CAR_STEP;

      if (tr.dwellT > 0) {
        tr.dwellT -= dt;
        tr.speed = 0;
      } else {
        const endS = trackEndS(track, tr.dir);
        const distAhead = (tr.nextStop - tr.s) * tr.dir;
        const brakeDist = (tr.speed * tr.speed) / (2 * ACCEL) + 3;

        if (distAhead <= brakeDist) {
          tr.speed = Math.max(0, tr.speed - ACCEL * 1.6 * dt);
        } else {
          tr.speed = Math.min(MAX_SPEED, tr.speed + ACCEL * dt);
        }
        tr.s += tr.speed * tr.dir * dt;

        if (distAhead <= 1.4 && tr.speed < 0.9) {
          const atEnd = tr.nextStop === endS;
          tr.dwellT = atEnd ? DWELL * 1.6 : DWELL;
          if (atEnd) {
            // reverse: the trailing car becomes the new leading car
            const oldDir = tr.dir;
            tr.dir = (tr.dir * -1) as 1 | -1;
            tr.s = Math.max(
              2,
              Math.min(track.length - 2, tr.s - span * oldDir),
            );
          }
          tr.nextStop = nextStopOn(track, tr.s, tr.dir);
        }
      }

      // place cars
      for (let i = 0; i < tr.cars.length; i++) {
        const cs = tr.s - i * CAR_STEP * tr.dir;
        const p = track.at(cs);
        const car = tr.cars[i];
        car.position.set(p.x, 0.08, p.z);
        car.rotation.y = p.heading + (tr.dir === 1 ? 0 : Math.PI);
      }

      const lead = track.at(tr.s);
      const dot =
        trafficState.trains[ti] ?? (trafficState.trains[ti] = { x: 0, z: 0 });
      dot.x = lead.x;
      dot.z = lead.z;
    });
  });

  return (
    <group>
      {trains.map((tr, ti) =>
        tr.cars.map((car, ci) => (
          <primitive key={`${ti}-${ci}`} object={car} />
        )),
      )}
    </group>
  );
}
