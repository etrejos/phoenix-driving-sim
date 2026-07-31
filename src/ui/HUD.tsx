import { useEffect, useRef, useState } from "react";
import { useSim } from "../state/store";
import {
  CITY,
  cityVersion,
  districtAt,
  roadsNear,
  useCityVersion,
} from "../world/cityModel";
import { playerState } from "../vehicle/PlayerCar";
import { trafficState } from "../traffic/registry";
import { dayNight, formatClock } from "../world/dayNight";
import { weather } from "../world/weather";
import { wanted } from "../traffic/wanted";
import { replay } from "../vehicle/ReplayGhost";
import { streetAt } from "../world/streetNames";

export function HUD() {
  const speed = useSim((s) => s.speedMph);
  const cam = useSim((s) => s.cameraMode);
  const muted = useSim((s) => s.muted);
  const carName = useSim((s) => s.carName);
  const friday = useSim((s) => s.firstFriday);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [clock, setClock] = useState(() => formatClock(dayNight.t));
  const [timeSpeed, setTimeSpeed] = useState(dayNight.speedIdx);
  const [storm, setStorm] = useState(false);
  const [stars, setStars] = useState(0);
  const [citation, setCitation] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [street, setStreet] = useState<string | null>(null);
  const [cross, setCross] = useState<string | null>(null);
  const [district, setDistrict] = useState("Downtown");
  useCityVersion(); // re-render as districts stream in

  useEffect(() => {
    const id = setInterval(() => {
      setClock(formatClock(dayNight.t));
      setTimeSpeed(dayNight.speedIdx);
      setStorm(weather.haboob > 0.25);
      setStars(wanted.level);
      setCitation(performance.now() - wanted.citationAt < 4000);
      setReplaying(replay.playing);
      const si = streetAt(
        playerState.pos.x,
        playerState.pos.z,
        playerState.heading,
      );
      setStreet((s) => (s === si.street ? s : si.street));
      setCross((c) => (c === si.cross ? c : si.cross));
      setDistrict((d) => {
        const nd = districtAt(playerState.pos.x, playerState.pos.z);
        return d === nd ? d : nd;
      });
    }, 500);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cv.width,
      H = cv.height;
    // Player-centered window: at whole-metro scale (~100 m/px) the arrow
    // looked frozen, and stroking 35k ways every 120 ms was the main idle
    // CPU cost. ~1.3 km range keeps movement visible and draws cheap.
    const RANGE = 1300;
    const R2 = (RANGE + 80) * (RANGE + 80);

    const draw = () => {
      const cx = playerState.pos.x,
        cz = playerState.pos.z;
      const s = W / (RANGE * 2);
      const px = (x: number) => (x - cx) * s + W / 2;
      const pz = (z: number) => (z - cz) * s + H / 2;
      ctx.fillStyle = "rgba(14,11,9,0.88)";
      ctx.fillRect(0, 0, W, H);
      ctx.lineJoin = "round";
      for (const r of roadsNear(cx, cz, RANGE + 128)) {
        ctx.strokeStyle =
          r.kind === "primary" || r.kind === "secondary"
            ? "#9095a0"
            : "#585c64";
        ctx.lineWidth = Math.max(1, r.width * s * 0.55);
        ctx.beginPath();
        let pen = false;
        for (const p of r.points) {
          const dx = p.x - cx,
            dz = p.z - cz;
          if (dx * dx + dz * dz > R2) {
            pen = false;
            continue;
          }
          if (!pen) {
            ctx.moveTo(px(p.x), pz(p.z));
            pen = true;
          } else ctx.lineTo(px(p.x), pz(p.z));
        }
        ctx.stroke();
      }
      for (const c of CITY.clusters) {
        const dx = c.x - cx,
          dz = c.z - cz;
        if (dx * dx + dz * dz > R2) continue;
        ctx.fillStyle = "#f1c40f";
        ctx.fillRect(px(c.x) - 1.5, pz(c.z) - 1.5, 3, 3);
      }
      // traffic dots
      ctx.fillStyle = "#d7dbe0";
      for (const c of trafficState.cars) {
        const dx = c.x - cx,
          dz = c.z - cz;
        if (dx * dx + dz * dz > R2) continue;
        ctx.fillRect(px(c.x) - 1.2, pz(c.z) - 1.2, 2.4, 2.4);
      }
      ctx.fillStyle = "#19b5b8";
      for (const t of trafficState.trains) {
        const dx = t.x - cx,
          dz = t.z - cz;
        if (dx * dx + dz * dz > R2) continue;
        ctx.fillRect(px(t.x) - 2, pz(t.z) - 2, 4, 4);
      }
      // player arrow (map center)
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(Math.PI - playerState.heading);
      ctx.fillStyle = "#ff453a";
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.lineTo(3.4, 4);
      ctx.lineTo(-3.4, 4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    draw();
    const id = setInterval(draw, 120);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="hud">
      <div className="hud-title">
        Phoenix <span>{district}</span>
      </div>
      {!cityVersion.done && (
        <div className="hud-loading">
          loading districts {cityVersion.loaded.size}/{cityVersion.total}
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={176}
        height={176}
        className="hud-minimap"
      />
      <div className="hud-cam">{cam} cam</div>
      <div className="hud-car">{carName}</div>
      {storm && <div className="hud-storm">⚠ haboob</div>}
      {stars > 0 && <div className="hud-wanted">{"★".repeat(stars)}</div>}
      {replaying && <div className="hud-replay">▶ replay</div>}
      {friday && <div className="hud-friday">first friday · roosevelt row</div>}
      {citation && <div className="hud-citation">citation issued — $250</div>}
      <div className="hud-clock">
        {clock}
        {timeSpeed === 1 && <span> ▸▸</span>}
        {timeSpeed === 2 && <span> ❚❚</span>}
      </div>
      {street && (
        <div className="hud-street">
          <div className="name">{street}</div>
          {cross && <div className="cross">near {cross}</div>}
        </div>
      )}
      <div className="hud-speed">
        <div className="value">{speed}</div>
        <div className="unit">MPH</div>
      </div>
      <div className="hud-controls">
        <div>
          <b>W/S</b> throttle · brake
        </div>
        <div>
          <b>A/D</b> steer &nbsp; <b>Space</b> handbrake
        </div>
        <div>
          <b>C</b> camera &nbsp; <b>V</b> car &nbsp; <b>M</b> sound{" "}
          {muted ? "off" : "on"} &nbsp; <b>T</b> time &nbsp; <b>R</b> replay{" "}
          <b>F</b> first friday
        </div>
      </div>
    </div>
  );
}
