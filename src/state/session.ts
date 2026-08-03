import { CAR_DEFS, playerCarSel, playerState } from "../vehicle/PlayerCar";
import { dayNight } from "../world/dayNight";
import { CITY, cityVersion, subscribeCity } from "../world/cityModel";
import { useSim } from "./store";

// ---------------------------------------------------------------------------
// Session persistence + URL deep links.
//   URL params (win over the saved session):
//     ?x=<m>&z=<m>      spawn position (city coords)
//     &h=<deg>          heading in degrees (0 = +z)
//     &t=<hour>         time of day, 0-24 (e.g. t=7.5 for sunrise)
//     &car=<name|idx>   Coupe / Sedan / Pickup
//   With no params, the last saved session (5s cadence + on exit) resumes.
// ---------------------------------------------------------------------------

const KEY = "phx-session";

interface SessionBlob {
  x?: number;
  z?: number;
  h?: number; // radians when saved, degrees via URL
  t?: number;
  car?: string | number;
}

const fin = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** Deep-linked/restored spawns may sit in a district that hasn't streamed
 *  yet — PlayerCar clamps to the *current* bounds every frame, which would
 *  drag the car to the loaded edge. Re-assert the pin on each merge until
 *  the bounds cover it (or streaming finishes). */
function pinUntilReachable(x: number, z: number): void {
  const tryPin = () => {
    const B = CITY.bounds;
    const inside =
      B.minX - 1 <= x && x <= B.maxX + 1 && B.minZ - 1 <= z && z <= B.maxZ + 1;
    if (inside || cityVersion.done) {
      playerState.pos.set(x, 0, z);
      playerState.vel.set(0, 0, 0);
      playerState.speed = 0;
      unsub();
    }
  };
  const unsub = subscribeCity(tryPin);
  tryPin();
}

function applyBlob(s: SessionBlob): void {
  if (fin(s.x) && fin(s.z)) pinUntilReachable(s.x, s.z);
  if (fin(s.h)) playerState.heading = s.h;
  if (fin(s.t)) dayNight.t = ((s.t % 24) + 24) % 24;
  if (s.car !== undefined) {
    let idx = -1;
    if (typeof s.car === "number") idx = s.car;
    else
      idx = CAR_DEFS.findIndex(
        (c) => c.name.toLowerCase() === String(s.car).toLowerCase(),
      );
    if (idx >= 0 && idx < CAR_DEFS.length) {
      playerCarSel.idx = idx;
      useSim.getState().setCarName(CAR_DEFS[idx].name);
    }
  }
}

/** Apply URL params, else the saved session. Call once before first render. */
export function applySession(): void {
  const q = new URLSearchParams(location.search);
  if (q.has("x") || q.has("z") || q.has("t") || q.has("h") || q.has("car")) {
    const blob: SessionBlob = {};
    const nx = parseFloat(q.get("x") ?? "");
    const nz = parseFloat(q.get("z") ?? "");
    const nh = parseFloat(q.get("h") ?? "");
    const nt = parseFloat(q.get("t") ?? "");
    if (Number.isFinite(nx)) blob.x = nx;
    if (Number.isFinite(nz)) blob.z = nz;
    if (Number.isFinite(nh)) blob.h = (nh * Math.PI) / 180;
    if (Number.isFinite(nt)) blob.t = nt;
    const car = q.get("car");
    if (car) blob.car = /^-?\d+$/.test(car) ? parseInt(car, 10) : car;
    applyBlob(blob);
    return;
  }
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return;
    applyBlob(JSON.parse(raw) as SessionBlob);
  } catch {
    /* corrupt/absent storage */
  }
}

function save(): void {
  try {
    const blob: SessionBlob = {
      x: Math.round(playerState.pos.x * 10) / 10,
      z: Math.round(playerState.pos.z * 10) / 10,
      h: Math.round(playerState.heading * 1000) / 1000,
      t: Math.round(dayNight.t * 100) / 100,
      car: playerCarSel.idx,
    };
    localStorage.setItem(KEY, JSON.stringify(blob));
  } catch {
    /* storage unavailable */
  }
}

export function startSessionPersistence(): void {
  const id = setInterval(save, 5000);
  window.addEventListener("beforeunload", save);
  window.addEventListener("pagehide", () => {
    save();
    clearInterval(id);
  });
}
