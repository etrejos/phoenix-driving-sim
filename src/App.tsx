import { useEffect } from "react";
import { Canvas } from "@react-three/fiber";
import { City } from "./world/City";
import { Mountains } from "./world/Mountains";
import { streamDistricts } from "./world/cityModel";
import { DustStorm } from "./world/DustStorm";
import { HeatHaze } from "./world/HeatHaze";
import { ReplayGhost } from "./vehicle/ReplayGhost";
import { PlayerCar } from "./vehicle/PlayerCar";
import { CameraRig } from "./vehicle/Cameras";
import { TrafficManager } from "./traffic/TrafficManager";
import { Emergency } from "./traffic/Emergency";
import { Train } from "./traffic/Train";
import { Cyclists } from "./traffic/Cyclists";
import { GolfCarts } from "./traffic/GolfCarts";
import { Scooters } from "./traffic/Scooters";
import { Pedestrians } from "./traffic/Pedestrians";
import { SignalTicker } from "./traffic/SignalTicker";
import { CityAudio } from "./audio/CityAudio";
import { HUD } from "./ui/HUD";

export default function App() {
  useEffect(() => {
    void streamDistricts();
  }, []);
  return (
    <>
      <Canvas
        shadows
        dpr={[1, 1.75]}
        camera={{ fov: 62, near: 0.3, far: 5000, position: [0, 6, 34] }}
        gl={{ antialias: true }}
      >
        <City />
        <Mountains />
        <DustStorm />
        <HeatHaze />
        <ReplayGhost />
        <PlayerCar />
        <CameraRig />
        <SignalTicker />
        <TrafficManager />
        <Emergency />
        <Train />
        <Cyclists />
        <GolfCarts />
        <Scooters />
        <Pedestrians />
        <CityAudio />
      </Canvas>
      <HUD />
    </>
  );
}
