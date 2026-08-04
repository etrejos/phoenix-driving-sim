import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { playerState } from "./PlayerCar";

interface Sample {
  t: number; // seconds since recording started
  x: number;
  z: number;
  y: number;
  h: number;
}

/** Drive recorder + ghost replay. Always recording the last ~3 minutes;
 *  press R to replay it as a translucent ghost while you keep driving. */
export const replay = {
  buf: [] as Sample[],
  clock: 0,
  playing: false,
  playT: 0,
};

// debug/verification aid
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__replay = replay;

const MAX_SAMPLES = 15 * 180; // 15 Hz, 3 minutes
const SAMPLE_DT = 1 / 15;

// ---------------------------------------------------------------------------
// Race ghost: when a gig finishes with a best time, the run's slice of the
// replay buffer becomes that gig's best-line trace. Retries replay it as a
// gold ghost synced to mission time, with per-checkpoint split deltas.
// ---------------------------------------------------------------------------
export interface RaceTrace {
  /** samples with t normalized to 0 at gig start */
  samples: Sample[];
  /** mission-time each checkpoint was first entered (NaN if never) */
  cpTimes: number[];
}

export const raceGhost = {
  traces: new Map<string, RaceTrace>(),
  recordFrom: -1, // replay.clock at gig start (-1 = idle)
  active: null as RaceTrace | null,
  playT: 0,
  /** latest checkpoint split: player elapsed - ghost time at that checkpoint */
  delta: null as number | null,
  deltaAt: 0,
};

// debug/verification aid
(window as unknown as { __raceGhost: unknown }).__raceGhost = raceGhost;

const CHECKPOINT_R2 = 16 * 16; // mirrors missions.ts CHECKPOINT_R

export function raceBeginGig(): void {
  raceGhost.recordFrom = replay.clock;
  raceGhost.delta = null;
}

/** Slice the just-finished run out of the replay buffer; keep it when it's
 *  the gig's best (or the first trace we have for it). */
export function raceEndGig(
  defId: string,
  checkpoints: { x: number; z: number }[],
  elapsed: number,
  isBest: boolean,
): void {
  const from = raceGhost.recordFrom;
  raceGhost.recordFrom = -1;
  if (from < 0) return;
  if (!isBest && raceGhost.traces.has(defId)) return;
  const samples = replay.buf
    .filter((s) => s.t >= from - 0.001 && s.t <= from + elapsed + 0.5)
    .map((s) => ({ ...s, t: s.t - from }));
  if (samples.length < 8) return;
  const cpTimes = checkpoints.map((cp) => {
    for (const s of samples)
      if ((s.x - cp.x) ** 2 + (s.z - cp.z) ** 2 < CHECKPOINT_R2) return s.t;
    return NaN;
  });
  raceGhost.traces.set(defId, { samples, cpTimes });
}

export function raceStartPlayback(defId: string): void {
  raceGhost.active = raceGhost.traces.get(defId) ?? null;
  raceGhost.playT = 0;
}

export function raceStopPlayback(): void {
  raceGhost.active = null;
}

export function raceCheckpointSplit(idx: number, elapsed: number): void {
  const t = raceGhost.active?.cpTimes[idx];
  if (t !== undefined && !Number.isNaN(t)) {
    raceGhost.delta = elapsed - t;
    raceGhost.deltaAt = performance.now();
  }
}

function buildGhost(color = "#8fd8ff", emissive = "#3fa8e0"): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color,
    emissive,
    emissiveIntensity: 0.7,
    transparent: true,
    opacity: 0.42,
    roughness: 0.3,
    metalness: 0.2,
    depthWrite: false,
  });
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.62, 4.35), mat);
  body.position.y = 0.62;
  g.add(body);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 2.1), mat);
  cabin.position.set(0, 1.12, 0.25);
  g.add(cabin);
  const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.26, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const [wx, wz] of [
    [-0.82, 1.35],
    [0.82, 1.35],
    [-0.82, -1.35],
    [0.82, -1.35],
  ] as const) {
    const w = new THREE.Mesh(wheelGeo, mat);
    w.position.set(wx, 0.34, wz);
    g.add(w);
  }
  return g;
}

export function ReplayGhost() {
  const group = useRef<THREE.Group>(null);
  const raceGroup = useRef<THREE.Group>(null);
  const sampleAcc = useRef(0);
  const ghost = useMemo(() => buildGhost(), []);
  // gold = the best line
  const racer = useMemo(() => buildGhost("#ffd27a", "#d99a2b"), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "KeyR") return;
      if (replay.playing) replay.playing = false;
      else if (replay.buf.length > 30) {
        replay.playing = true;
        replay.playT = Math.max(0, replay.clock - 45); // replay the last 45 s
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    replay.clock += dt;

    // record
    sampleAcc.current += dt;
    if (sampleAcc.current >= SAMPLE_DT) {
      sampleAcc.current %= SAMPLE_DT;
      replay.buf.push({
        t: replay.clock,
        x: playerState.pos.x,
        z: playerState.pos.z,
        y: playerState.pos.y,
        h: playerState.heading,
      });
      if (replay.buf.length > MAX_SAMPLES) replay.buf.shift();
    }

    // ---- race ghost playback (best line of the active gig) ----
    const rg = raceGroup.current;
    if (rg) {
      const trace = raceGhost.active;
      if (!trace || trace.samples.length < 2) {
        rg.visible = false;
      } else {
        raceGhost.playT += dt;
        const ss = trace.samples;
        const last = ss[ss.length - 1].t;
        rg.visible = raceGhost.playT <= last + 0.5; // hide once the ghost finishes
        if (rg.visible) {
          let j = ss.length - 1;
          while (j > 0 && ss[j - 1].t > raceGhost.playT) j--;
          const sa = ss[Math.max(0, j - 1)],
            sb = ss[j];
          const sf = THREE.MathUtils.clamp(
            (raceGhost.playT - sa.t) / Math.max(1e-6, sb.t - sa.t),
            0,
            1,
          );
          rg.position.set(
            THREE.MathUtils.lerp(sa.x, sb.x, sf),
            THREE.MathUtils.lerp(sa.y, sb.y, sf),
            THREE.MathUtils.lerp(sa.z, sb.z, sf),
          );
          let rh = sb.h - sa.h;
          while (rh > Math.PI) rh -= Math.PI * 2;
          while (rh < -Math.PI) rh += Math.PI * 2;
          rg.rotation.y = sa.h + rh * sf;
        }
      }
    }

    // playback
    const g = group.current;
    if (!g) return;
    if (!replay.playing || replay.buf.length < 2) {
      g.visible = false;
      return;
    }
    g.visible = true;
    const t0 = replay.buf[0].t,
      t1 = replay.buf[replay.buf.length - 1].t;
    replay.playT += dt;
    if (replay.playT > t1) replay.playT = Math.max(t0, t1 - 45); // loop last 45 s
    if (replay.playT < t0) replay.playT = t0;

    // find bracketing samples (buffer is short; linear scan from the end)
    let i = replay.buf.length - 1;
    while (i > 0 && replay.buf[i - 1].t > replay.playT) i--;
    const a = replay.buf[Math.max(0, i - 1)],
      b = replay.buf[i];
    const span = Math.max(1e-6, b.t - a.t);
    const f = THREE.MathUtils.clamp((replay.playT - a.t) / span, 0, 1);
    g.position.set(
      THREE.MathUtils.lerp(a.x, b.x, f),
      THREE.MathUtils.lerp(a.y, b.y, f),
      THREE.MathUtils.lerp(a.z, b.z, f),
    );
    // shortest-path heading lerp
    let dh = b.h - a.h;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    g.rotation.y = a.h + dh * f;
  });

  return (
    <>
      <primitive ref={group} object={ghost} visible={false} />
      <primitive ref={raceGroup} object={racer} visible={false} />
    </>
  );
}
