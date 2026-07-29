import { useFrame } from '@react-three/fiber';
import { SIGNALS } from './signals';

/** Advances the global signal clock. Renders nothing. */
export function SignalTicker() {
  useFrame((_, dt) => {
    SIGNALS.update(Math.min(dt, 0.1));
  });
  return null;
}
