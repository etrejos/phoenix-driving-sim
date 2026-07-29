import { Roads } from './Roads';
import { Buildings } from './Buildings';
import { Palms, Streetlights, TrafficSignals } from './Props';
import { SceneEnvironment } from './Environment';

export function City() {
  return (
    <group>
      <SceneEnvironment />
      <Roads />
      <Buildings />
      <Palms />
      <Streetlights />
      <TrafficSignals />
    </group>
  );
}
