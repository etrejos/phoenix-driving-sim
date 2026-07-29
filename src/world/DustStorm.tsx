import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { weather, updateWeather } from "./weather";
import { playerState } from "../vehicle/PlayerCar";
import { useSim } from "../state/store";

const PARTICLES = 1500;
const SPREAD = 260; // half-extent of the dust volume around the player
const WIND_X = 26, // haboobs roll in from the south/south-east
  WIND_Z = 18;

// ------------------------------------------------------------------ wind audio
class WindAudio {
  ctx: AudioContext | null = null;
  gain: GainNode | null = null;

  ensure() {
    if (this.ctx) return;
    const boot = () => {
      if (this.ctx) return;
      try {
        this.ctx = new AudioContext();
        const len = this.ctx.sampleRate * 2;
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = buf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const filter = this.ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 420;
        filter.Q.value = 0.6;
        this.gain = this.ctx.createGain();
        this.gain.gain.value = 0;
        src.connect(filter).connect(this.gain).connect(this.ctx.destination);
        src.start();
      } catch {
        /* audio unavailable */
      }
    };
    window.addEventListener("pointerdown", boot, { once: true });
    window.addEventListener("keydown", boot, { once: true });
  }

  update(intensity: number, muted: boolean) {
    if (!this.ctx || !this.gain || this.ctx.state === "suspended") return;
    const target = muted ? 0 : intensity * 0.11;
    this.gain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.4);
  }
}

export function DustStorm() {
  const points = useRef<THREE.Points>(null);
  const mat = useRef<THREE.PointsMaterial>(null);
  const wind = useMemo(() => {
    const w = new WindAudio();
    w.ensure();
    return w;
  }, []);

  // soft radial sprite so particles read as dust puffs, not squares
  const sprite = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const ctx = c.getContext("2d")!;
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, "rgba(255,255,255,0.85)");
    grad.addColorStop(0.55, "rgba(255,255,255,0.28)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }, []);

  const geo = useMemo(() => {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(PARTICLES * 3);
    for (let i = 0; i < PARTICLES; i++) {
      pos[i * 3] = (Math.random() - 0.5) * SPREAD * 2;
      pos[i * 3 + 1] = Math.random() * 46 + 0.5;
      pos[i * 3 + 2] = (Math.random() - 0.5) * SPREAD * 2;
    }
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    return g;
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.06);
    updateWeather(dt);
    const h = weather.haboob;
    const pts = points.current;
    if (mat.current) {
      mat.current.opacity = h * 0.5;
      mat.current.size = 1.3 + h * 2.1;
    }
    wind.update(h, useSim.getState().muted);
    if (!pts || h < 0.02) return;

    // drift the volume with the wind, wrapping around the player
    const attr = pts.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const px = playerState.pos.x,
      pz = playerState.pos.z;
    const gust = 1 + 0.5 * Math.sin(performance.now() * 0.0011);
    for (let i = 0; i < PARTICLES; i++) {
      const j = i * 3;
      arr[j] += WIND_X * gust * dt * (0.7 + (i % 5) * 0.12);
      arr[j + 2] += WIND_Z * gust * dt * (0.7 + (i % 7) * 0.08);
      // keep within the moving box around the player
      if (arr[j] - px > SPREAD) arr[j] -= SPREAD * 2;
      else if (arr[j] - px < -SPREAD) arr[j] += SPREAD * 2;
      if (arr[j + 2] - pz > SPREAD) arr[j + 2] -= SPREAD * 2;
      else if (arr[j + 2] - pz < -SPREAD) arr[j + 2] += SPREAD * 2;
    }
    attr.needsUpdate = true;
    pts.visible = true;
  });

  return (
    <points ref={points} geometry={geo} frustumCulled={false}>
      <pointsMaterial
        ref={mat}
        color="#c8955c"
        size={2}
        map={sprite}
        transparent
        opacity={0}
        depthWrite={false}
        sizeAttenuation
      />
    </points>
  );
}
