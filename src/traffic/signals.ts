import { CITY } from "../world/cityModel";

export type AxisState = "green" | "yellow" | "red";
export type LeftState =
  | "green-arrow"
  | "flash-yellow"
  | "yellow"
  | "red"
  | "none";

// Cycle (62 s): NS green 0-26, NS yellow 26-30, all-red 30-32,
//               EW green 32-58, EW yellow 58-62... normalized below.
const NS_GREEN_END = 26;
const NS_YELLOW_END = 30;
const ALL_RED_1_END = 32;
const EW_GREEN_END = 58;
const EW_YELLOW_END = 62;
const CYCLE = 62;
/** Lead protected left arrow at the start of each axis's green (PHX style). */
const LEAD_ARROW_S = 6;

class SignalSystem {
  private t = 0;

  update(dt: number) {
    this.t += dt;
  }

  state(clusterId: number, axis: "NS" | "EW"): AxisState {
    const c = CITY.clusters[clusterId];
    if (!c) return "green";
    const ph = (this.t + c.offset) % CYCLE;
    if (axis === "NS") {
      if (ph < NS_GREEN_END) return "green";
      if (ph < NS_YELLOW_END) return "yellow";
      return "red";
    }
    if (ph < ALL_RED_1_END) return "red";
    if (ph < EW_GREEN_END) return "green";
    if (ph < EW_YELLOW_END) return "yellow";
    return "red";
  }

  /** Seconds into the 62 s cycle for a cluster (offset applied). */
  phase(clusterId: number): number {
    const c = CITY.clusters[clusterId];
    if (!c) return 0;
    return (this.t + c.offset) % CYCLE;
  }

  /** Left-turn arrow channel: lead green arrow, then flashing yellow
   *  (permissive, yield to oncoming) for the rest of the through green.
   *  Approaches without a left-turn lane (OSM turn:lanes) get no arrow. */
  leftState(clusterId: number, axis: "NS" | "EW"): LeftState {
    const c = CITY.clusters[clusterId];
    if (!c || !c.leftLanes[axis]) return "none";
    const ph = this.phase(clusterId);
    const st = this.state(clusterId, axis);
    if (st === "green") {
      const sinceGreen = axis === "NS" ? ph : ph - ALL_RED_1_END;
      return sinceGreen < LEAD_ARROW_S ? "green-arrow" : "flash-yellow";
    }
    if (st === "yellow") return "yellow";
    return "red";
  }

  /** Walk is allowed while the crossed axis has red, plus a leading
   *  pedestrian interval: walk comes on ~3 s early (late yellow), standard
   *  US/PHX practice, so peds are visible before parallel traffic releases. */
  walk(clusterId: number, crossingAxis: "NS" | "EW"): boolean {
    const ph = this.phase(clusterId);
    if (crossingAxis === "NS") return ph >= NS_YELLOW_END - 3; // 27..62
    return ph < ALL_RED_1_END || ph >= EW_YELLOW_END - 3; // 0..32 or 59..62
  }
}

export const SIGNALS = new SignalSystem();

// debug/verification aid
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(window as any).__signals = SIGNALS;
