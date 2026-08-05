import { useSyncExternalStore } from "react";
import { playerState } from "../vehicle/PlayerCar";

// ---------------------------------------------------------------------------
// Copper star tokens: hidden pickups at metro landmarks. One lives on the
// Stack's layer-4 flyover deck — you have to climb a ramp to reach it.
// Collected ids persist to localStorage.
// ---------------------------------------------------------------------------

export interface TokenDef {
  id: string;
  label: string;
  x: number;
  z: number;
  /** elevation of the pickup (0 = grade; deck tokens sit at deck height) */
  y: number;
}

export const TOKENS: TokenDef[] = [
  { id: "downtown", label: "Downtown core", x: 0, z: 0, y: 0 },
  { id: "chase-field", label: "Chase Field", x: 678, z: 679, y: 0 },
  { id: "capitol", label: "Capitol dome", x: -1900, z: 370, y: 0 },
  {
    id: "stack-flyover",
    label: "Stack overlook (layer 4!)",
    x: 3616,
    z: -1102,
    y: 7,
  },
  { id: "sky-harbor", label: "Sky Harbor T4", x: 6136, z: 1903, y: 0 },
  { id: "esplanade", label: "The Esplanade", x: 4071, z: -6456, y: 0 },
  { id: "mill-ave", label: "Mill Ave, Tempe", x: 12479, z: 2872, y: 0 },
];

const KEY = "phx-tokens";

function loadCollected(): string[] {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as string[]) : [];
  } catch {
    return [];
  }
}

export const tokens = {
  collected: new Set<string>(loadCollected()),
  /** pickup toast bookkeeping */
  lastAt: 0,
  lastLabel: "",
  v: 0,
};

// debug/verification aid
(window as unknown as { __tokens: typeof tokens }).__tokens = tokens;

// ---------- versioned subscribe (same pattern as mission) ----------
const listeners = new Set<() => void>();
export function subscribeTokens(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function getTokensVersion(): number {
  return tokens.v;
}
export function useTokensVersion(): number {
  return useSyncExternalStore(subscribeTokens, getTokensVersion);
}
function bump() {
  tokens.v++;
  listeners.forEach((cb) => cb());
}

const PICK_R2 = 7 * 7;
const PICK_DY = 4.5;

/** Per-frame pickup check; called from TokenLayer's useFrame. */
export function updateTokens(): void {
  const px = playerState.pos.x,
    py = playerState.pos.y,
    pz = playerState.pos.z;
  for (const t of TOKENS) {
    if (tokens.collected.has(t.id)) continue;
    const dx = px - t.x,
      dz = pz - t.z;
    if (dx * dx + dz * dz > PICK_R2) continue;
    if (Math.abs(py - t.y) > PICK_DY) continue;
    tokens.collected.add(t.id);
    tokens.lastAt = performance.now();
    tokens.lastLabel = t.label;
    try {
      localStorage.setItem(KEY, JSON.stringify([...tokens.collected]));
    } catch {
      /* storage unavailable */
    }
    bump();
  }
}
