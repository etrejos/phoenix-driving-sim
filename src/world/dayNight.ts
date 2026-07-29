/** Shared mutable day/night state, driven by Environment and read by lights/props/cars. */
export const dayNight = {
  /** hour of day, 0-24 (17.4 ≈ golden hour) */
  t: 17.4,
  /** 0 = full day, 1 = full night */
  night: 0,
  /** game-hours per real second */
  speed: 1 / 120,
  speedIdx: 0,
  speeds: [1 / 120, 1 / 12, 0],
  cycleSpeed() {
    this.speedIdx = (this.speedIdx + 1) % this.speeds.length;
    this.speed = this.speeds[this.speedIdx];
  },
};

// debug/verification aid
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__daynight = dayNight;

/** 0-24 hour -> "17:24" */
export function formatClock(t: number): string {
  const h = Math.floor(t) % 24;
  const m = Math.floor((t % 1) * 60);
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}
