import { create } from "zustand";

export type CameraMode = "chase" | "cockpit" | "cinematic";

interface SimState {
  cameraMode: CameraMode;
  cycleCamera: () => void;
  speedMph: number;
  setSpeedMph: (v: number) => void;
  muted: boolean;
  toggleMuted: () => void;
  carName: string;
  setCarName: (v: string) => void;
  firstFriday: boolean;
  toggleFirstFriday: () => void;
}

const CAM_ORDER: CameraMode[] = ["chase", "cockpit", "cinematic"];

export const useSim = create<SimState>((set) => ({
  cameraMode: "chase",
  cycleCamera: () =>
    set((s) => ({
      cameraMode:
        CAM_ORDER[(CAM_ORDER.indexOf(s.cameraMode) + 1) % CAM_ORDER.length],
    })),
  speedMph: 0,
  setSpeedMph: (v) => set({ speedMph: v }),
  muted: false,
  toggleMuted: () => set((s) => ({ muted: !s.muted })),
  carName: "Coupe",
  setCarName: (v) => set({ carName: v }),
  firstFriday: false,
  toggleFirstFriday: () => set((s) => ({ firstFriday: !s.firstFriday })),
}));
