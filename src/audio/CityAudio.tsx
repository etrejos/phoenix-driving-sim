import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { CITY } from "../world/cityModel";
import { SIGNALS } from "../traffic/signals";
import { playerState } from "../vehicle/PlayerCar";
import { useSim } from "../state/store";

// ---- shared context ----

let _ctx: AudioContext | null = null;
let _master: GainNode | null = null;
let _unlocked = false;

function unlockAudio() {
  _unlocked = true;
  if (_ctx && _ctx.state === "suspended") void _ctx.resume();
}

function audioCtx(): { ctx: AudioContext; master: GainNode } | null {
  if (!_unlocked) return null; // browser autoplay policy: wait for a gesture
  try {
    if (!_ctx) {
      _ctx = new AudioContext();
      _master = _ctx.createGain();
      _master.gain.value = 1;
      _master.connect(_ctx.destination);
    }
    if (_ctx.state === "suspended") void _ctx.resume();
    return { ctx: _ctx, master: _master! };
  } catch {
    return null;
  }
}

function noiseBuffer(
  ctx: AudioContext,
  brown: boolean,
  seconds = 2,
): AudioBuffer {
  const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.2;
    } else {
      d[i] = w;
    }
  }
  return buf;
}

/** Stereo pan of a world point relative to the player's facing. */
function panFor(x: number, z: number, dist: number): number {
  const rx = Math.cos(playerState.heading);
  const rz = -Math.sin(playerState.heading);
  return Math.max(
    -1,
    Math.min(
      1,
      ((x - playerState.pos.x) * rx + (z - playerState.pos.z) * rz) /
        Math.max(6, dist),
    ),
  );
}

// ---- ambience: wind, distant traffic, birds ----

class Ambience {
  private out: GainNode | null = null;
  private birdTimer = 3;

  private ensure() {
    if (this.out) return;
    const a = audioCtx();
    if (!a) return;
    const { ctx, master } = a;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(master);

    // wind
    const wind = ctx.createBufferSource();
    wind.buffer = noiseBuffer(ctx, false);
    wind.loop = true;
    const windF = ctx.createBiquadFilter();
    windF.type = "lowpass";
    windF.frequency.value = 380;
    const windG = ctx.createGain();
    windG.gain.value = 0.045;
    wind.connect(windF).connect(windG).connect(this.out);
    wind.start();
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.09;
    const windLfoG = ctx.createGain();
    windLfoG.gain.value = 0.022;
    windLfo.connect(windLfoG).connect(windG.gain);
    windLfo.start();

    // distant traffic rumble
    const rumble = ctx.createBufferSource();
    rumble.buffer = noiseBuffer(ctx, true);
    rumble.loop = true;
    const rumbleF = ctx.createBiquadFilter();
    rumbleF.type = "lowpass";
    rumbleF.frequency.value = 160;
    const rumbleG = ctx.createGain();
    rumbleG.gain.value = 0.09;
    rumble.connect(rumbleF).connect(rumbleG).connect(this.out);
    rumble.start();
    const rumbleLfo = ctx.createOscillator();
    rumbleLfo.frequency.value = 0.05;
    const rumbleLfoG = ctx.createGain();
    rumbleLfoG.gain.value = 0.03;
    rumbleLfo.connect(rumbleLfoG).connect(rumbleG.gain);
    rumbleLfo.start();
  }

  private chirp() {
    const a = audioCtx();
    if (!a || !this.out) return;
    const { ctx } = a;
    const t0 = ctx.currentTime + 0.02;
    const blips = 2 + Math.floor(Math.random() * 3);
    const base = 2600 + Math.random() * 1400;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    pan.connect(this.out);
    for (let i = 0; i < blips; i++) {
      const t = t0 + i * (0.09 + Math.random() * 0.05);
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(base * (1 + Math.random() * 0.15), t);
      osc.frequency.exponentialRampToValueAtTime(base * 0.72, t + 0.06);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.035, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
      osc.connect(g).connect(pan);
      osc.start(t);
      osc.stop(t + 0.09);
    }
  }

  update(dt: number, muted: boolean) {
    this.ensure();
    if (!this.out) return;
    const a = audioCtx();
    if (!a) return;
    this.out.gain.setTargetAtTime(muted ? 0 : 1, a.ctx.currentTime, 0.3);
    if (muted) return;
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = 3 + Math.random() * 7;
      this.chirp();
    }
  }
}

// ---- PHX audible crossing signals ----
// chirp (rapid ticks) while the EW road has red in its early window;
// cuckoo (two-tone) while the NS road has red in its early window.

const NS_AUDIBLE_START = 32; // right after all-red
const AUDIBLE_WINDOW = 10;

let beepAcc = 0;

function beep(cuckoo: boolean, x: number, z: number, d: number) {
  const a = audioCtx();
  if (!a) return;
  const { ctx, master } = a;
  const t = ctx.currentTime;
  const vol = 0.06 * Math.max(0, 1 - d / 55);
  if (vol < 0.002) return;
  const panner = ctx.createStereoPanner();
  panner.pan.value = panFor(x, z, d);
  panner.connect(master);

  const osc = ctx.createOscillator();
  osc.type = "square";
  const g = ctx.createGain();
  if (!cuckoo) {
    osc.frequency.value = 880;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    osc.connect(g).connect(panner);
    osc.start(t);
    osc.stop(t + 0.05);
  } else {
    osc.frequency.setValueAtTime(700, t);
    osc.frequency.setValueAtTime(525, t + 0.11);
    g.gain.setValueAtTime(vol, t);
    g.gain.setValueAtTime(vol, t + 0.16);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(g).connect(panner);
    osc.start(t);
    osc.stop(t + 0.24);
  }
}

function updateCrossingBeeps(dt: number, muted: boolean) {
  if (muted) {
    beepAcc = 0;
    return;
  }
  const px = playerState.pos.x;
  const pz = playerState.pos.z;
  let best: { d: number; x: number; z: number; cuckoo: boolean } | null = null;
  for (let i = 0; i < CITY.clusters.length; i++) {
    const c = CITY.clusters[i];
    if (!c.audible) continue; // no OSM crossing:signals beacon here
    const d = Math.hypot(c.x - px, c.z - pz);
    if (d > 55) continue;
    const ph = SIGNALS.phase(i);
    const nsAudible =
      ph >= NS_AUDIBLE_START && ph < NS_AUDIBLE_START + AUDIBLE_WINDOW;
    const ewAudible = ph < AUDIBLE_WINDOW;
    if (!nsAudible && !ewAudible) continue;
    if (!best || d < best.d) best = { d, x: c.x, z: c.z, cuckoo: nsAudible };
  }
  if (!best) {
    beepAcc = 0;
    return;
  }
  beepAcc += dt;
  const period = best.cuckoo ? 0.42 : 0.125;
  while (beepAcc >= period) {
    beepAcc -= period;
    beep(best.cuckoo, best.x, best.z, best.d);
  }
}

// ---- component ----

export function CityAudio() {
  const amb = useRef(new Ambience());

  useEffect(() => {
    const onKey = () => unlockAudio(); // unlock on first interaction
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onKey);
    };
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    const muted = useSim.getState().muted;
    amb.current.update(dt, muted);
    updateCrossingBeeps(dt, muted);
  });

  return null;
}
