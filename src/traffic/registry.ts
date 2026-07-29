/** Shared mutable positions of moving entities (read by the HUD minimap). */
export interface MovingDot {
  x: number;
  z: number;
  h?: number;
}

export const trafficState = {
  cars: [] as MovingDot[],
  trains: [] as MovingDot[],
  /** cars currently holding for an unprotected left turn */
  leftYielding: 0,
  /** cars with a left turn classified at the next junction (any speed) */
  leftPending: 0,
};

// debug/verification aid
(window as unknown as { __traffic: typeof trafficState }).__traffic =
  trafficState;
