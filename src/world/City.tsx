import { Roads } from "./Roads";
import { Buildings } from "./Buildings";
import { Palms, Saguaros, Streetlights, TrafficSignals } from "./Props";
import { ParkedCars } from "./ParkedCars";
import { FreightCrossings } from "./FreightRail";
import { RailStations } from "./RailStations";
import { Plaza } from "./Plaza";
import { Memorials } from "./Memorials";
import { UptownPlaza } from "./UptownPlaza";
import { Canals } from "./Canals";
import { Citrus } from "./Citrus";
import { OldTownLights } from "./OldTownLights";
import { TempeLake } from "./TempeLake";
import { Airport } from "./Airport";
import { StackDeck } from "./StackDeck";
import { MissionLayer } from "../game/MissionLayer";
import { TokenLayer } from "../game/TokenLayer";
import { Streetcar } from "../traffic/Streetcar";
import { SceneEnvironment } from "./Environment";

export function City() {
  return (
    <group>
      <SceneEnvironment />
      <Roads />
      <Buildings />
      <Palms />
      <Saguaros />
      <ParkedCars />
      <FreightCrossings />
      <RailStations />
      <Plaza />
      <Memorials />
      <UptownPlaza />
      <Canals />
      <Citrus />
      <OldTownLights />
      <TempeLake />
      <Airport />
      <Streetcar />
      <Streetlights />
      <TrafficSignals />
      <StackDeck />
      <MissionLayer />
      <TokenLayer />
    </group>
  );
}
