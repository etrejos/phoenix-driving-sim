import { Roads } from "./Roads";
import { Buildings } from "./Buildings";
import { Palms, Streetlights, TrafficSignals } from "./Props";
import { ParkedCars } from "./ParkedCars";
import { FreightCrossings } from "./FreightRail";
import { RailStations } from "./RailStations";
import { Plaza } from "./Plaza";
import { Memorials } from "./Memorials";
import { SceneEnvironment } from "./Environment";

export function City() {
  return (
    <group>
      <SceneEnvironment />
      <Roads />
      <Buildings />
      <Palms />
      <ParkedCars />
      <FreightCrossings />
      <RailStations />
      <Plaza />
      <Memorials />
      <Streetlights />
      <TrafficSignals />
    </group>
  );
}
