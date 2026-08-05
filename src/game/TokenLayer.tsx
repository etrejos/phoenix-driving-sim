import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { TOKENS, tokens, updateTokens, useTokensVersion } from "./collectibles";
import { playerState } from "../vehicle/PlayerCar";

/** Copper star tokens floating at landmark pickups: extruded bronze stars
 *  that spin and bob over a glowing base ring. Only uncollected tokens near
 *  the player render. */
export function TokenLayer() {
  useTokensVersion(); // re-render so collected tokens unmount
  const group = useRef<THREE.Group>(null);

  const starGeo = useMemo(() => {
    const shape = new THREE.Shape();
    const R = 1.15,
      r = 0.46;
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? R : r;
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const x = Math.cos(a) * rad,
        y = Math.sin(a) * rad;
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.28,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.08,
      bevelSegments: 1,
    });
    geo.center();
    return geo;
  }, []);
  const starMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#c97a35",
        emissive: "#7a3c10",
        emissiveIntensity: 0.55,
        metalness: 0.85,
        roughness: 0.3,
      }),
    [],
  );
  const ringGeo = useMemo(() => new THREE.TorusGeometry(1.7, 0.07, 8, 36), []);
  const ringMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#ffb35c",
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    [],
  );

  useFrame(({ clock }) => {
    updateTokens();
    const g = group.current;
    if (!g) return;
    const t = clock.elapsedTime;
    const px = playerState.pos.x,
      pz = playerState.pos.z;
    for (let i = 0; i < g.children.length; i++) {
      const holder = g.children[i];
      const def = TOKENS[holder.userData.idx];
      if (!def) continue;
      const dx = px - def.x,
        dz = pz - def.z;
      const near = dx * dx + dz * dz < 380 * 380;
      holder.visible = near;
      if (!near) continue;
      holder.position.set(
        def.x,
        def.y + 2.1 + Math.sin(t * 1.8 + i) * 0.35,
        def.z,
      );
      holder.rotation.y = t * 1.6 + i;
    }
  });

  const remaining = TOKENS.map((t, idx) => ({ t, idx })).filter(
    ({ t }) => !tokens.collected.has(t.id),
  );

  return (
    <group ref={group}>
      {remaining.map(({ t, idx }) => (
        <group key={t.id} userData={{ idx }} position={[t.x, t.y + 2.1, t.z]}>
          <mesh geometry={starGeo} material={starMat} />
          <mesh
            geometry={ringGeo}
            material={ringMat}
            rotation-x={Math.PI / 2}
            position={[0, -1.7, 0]}
          />
        </group>
      ))}
    </group>
  );
}
