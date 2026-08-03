import { useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { playerState } from "./PlayerCar";
import { useSim } from "../state/store";
import { isBlocked, occludedBelow } from "../world/cityModel";

export function CameraRig() {
  const mode = useSim((s) => s.cameraMode);
  const camera = useThree((s) => s.camera);
  const chasePos = useRef(new THREE.Vector3(0, 5, 30));
  const cinAngle = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyC") useSim.getState().cycleCamera();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const p = playerState;
    const fwdX = Math.sin(p.heading),
      fwdZ = Math.cos(p.heading);

    if (mode === "chase") {
      // pull the camera toward the car until it is not inside a building
      let back = 8.5;
      while (
        back > 2.5 &&
        isBlocked(p.pos.x - fwdX * back, p.pos.z - fwdZ * back, 0.9)
      )
        back -= 1.2;
      const tx = p.pos.x - fwdX * back;
      const tz = p.pos.z - fwdZ * back;
      chasePos.current.lerp(
        new THREE.Vector3(tx, 4.4 + p.pos.y, tz),
        1 - Math.exp(-dt * 4.2),
      );
      camera.position.copy(chasePos.current);
      camera.lookAt(p.pos.x + fwdX * 11, 1.0 + p.pos.y, p.pos.z + fwdZ * 11);
    } else if (mode === "cockpit") {
      const ex = p.pos.x + fwdX * 0.85,
        ez = p.pos.z + fwdZ * 0.85;
      camera.position.set(ex, 1.38 + p.pos.y, ez);
      camera.lookAt(ex + fwdX * 12, 1.1 + p.pos.y, ez + fwdZ * 12);
      camera.rotation.z += p.steer * 0.03;
    } else {
      cinAngle.current += dt * 0.22;
      // rise until the whole sight line to the car clears the rooftops;
      // if a tower still blocks, pull the orbit in tighter and retry
      let px = 0,
        pz = 0,
        py = 5.2;
      outer: for (const r of [13.5, 9, 6]) {
        px = p.pos.x + Math.cos(cinAngle.current) * r;
        pz = p.pos.z + Math.sin(cinAngle.current) * r;
        for (py = 5.2 + p.pos.y; py < 120 + p.pos.y; py += 5) {
          let clear = true;
          for (let t = 0; t <= 1; t += 0.14) {
            const sx = px + (p.pos.x - px) * t;
            const sz = pz + (p.pos.z - pz) * t;
            const sy = py + (1.4 + p.pos.y - py) * t;
            if (occludedBelow(sx, sz, Math.max(1.0, sy - 1.4 - p.pos.y), 0.6)) {
              clear = false;
              break;
            }
          }
          if (clear) break outer;
        }
      }
      camera.position.set(px, py, pz);
      camera.lookAt(p.pos.x, 0.9 + p.pos.y, p.pos.z);
    }
  });

  return null;
}
