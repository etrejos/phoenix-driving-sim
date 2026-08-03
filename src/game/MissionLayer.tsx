import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  clearSettled,
  mission,
  updateMission,
  useMissionVersion,
} from "./missions";

/** Active-checkpoint beacon: tall additive light pillar (visible over
 *  rooftops), a spinning gold ring at car height, and a pop animation when
 *  a checkpoint is ticked. */
export function MissionLayer() {
  useMissionVersion(); // re-render on mission state transitions
  const ring = useRef<THREE.Mesh>(null);
  const pillar = useRef<THREE.Mesh>(null);
  const groundRing = useRef<THREE.Mesh>(null);
  const pop = useRef(0);
  const lastIdx = useRef(-1);

  const gold = useMemo(() => new THREE.Color("#ffc24d"), []);
  const white = useMemo(() => new THREE.Color("#fff6e0"), []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    updateMission(dt);
    // settled banners linger 6 s then clear back to idle
    if (
      (mission.phase === "done" || mission.phase === "failed") &&
      performance.now() - mission.settledAt > 6000
    )
      clearSettled();

    if (mission.idx !== lastIdx.current) {
      if (lastIdx.current >= 0 && mission.idx > lastIdx.current) pop.current = 1;
      lastIdx.current = mission.idx;
    }
    pop.current = Math.max(0, pop.current - dt * 2.2);

    const t = performance.now() / 1000;
    const s = 1 + pop.current * 0.8 + Math.sin(t * 3.2) * 0.06;
    if (ring.current) {
      ring.current.rotation.y = t * 1.4;
      ring.current.scale.setScalar(s);
    }
    if (groundRing.current) groundRing.current.scale.setScalar(s);
    if (pillar.current) {
      const m = pillar.current.material as THREE.MeshBasicMaterial;
      m.opacity = 0.16 + Math.sin(t * 3.2) * 0.05 + pop.current * 0.25;
    }
  });

  if (mission.phase !== "active") return null;
  const cp = mission.checkpoints[mission.idx];
  if (!cp) return null;
  const isFinish = mission.idx === mission.checkpoints.length - 1;
  const ringColor = isFinish ? white : gold;

  return (
    <group position={[cp.x, 0, cp.z]}>
      {/* light pillar — additive, ignores depth so it reads through buildings */}
      <mesh ref={pillar} position={[0, 30, 0]} renderOrder={999}>
        <cylinderGeometry args={[2.2, 3.4, 60, 12, 1, true]} />
        <meshBasicMaterial
          color={ringColor}
          transparent
          opacity={0.18}
          blending={THREE.AdditiveBlending}
          depthTest={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      {/* spinning ring at car height */}
      <mesh ref={ring} position={[0, 3, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[7.5, 0.5, 10, 40]} />
        <meshBasicMaterial color={ringColor} transparent opacity={0.9} />
      </mesh>
      {/* ground target ring */}
      <mesh ref={groundRing} position={[0, 0.15, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[10.5, 12.5, 40]} />
        <meshBasicMaterial
          color={ringColor}
          transparent
          opacity={0.55}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}
