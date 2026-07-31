import { useEffect, useRef, useState } from "react";
import { useSim } from "../state/store";
import {
  CITY,
  cityVersion,
  districtAt,
  getCityVersion,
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
  const [bigMap, setBigMap] = useState(false);
  const bigMapRef = useRef<HTMLCanvasElement>(null);
  useCityVersion(); // re-render as districts stream in

  // N toggles the full-metro map; Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyN") setBigMap((v) => !v);
      if (e.code === "Escape") setBigMap(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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

  // Full-metro map: prerender roads/labels into an offscreen canvas once per
  // city version (35k strokes), then cheap blits + live dots while open.
  useEffect(() => {
    if (!bigMap) return;
    const cv = bigMapRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cv.width,
      H = cv.height;

    let baseV = -1;
    let base: HTMLCanvasElement | null = null;
    let px = (x: number) => x,
      pz = (z: number) => z;
    const renderBase = () => {
      baseV = getCityVersion();
      const off = document.createElement("canvas");
      off.width = W;
      off.height = H;
      const o = off.getContext("2d")!;
      const B = CITY.bounds;
      const s = Math.min(
        (W - 48) / (B.maxX - B.minX),
        (H - 48) / (B.maxZ - B.minZ),
      );
      const ox = (W - (B.maxX - B.minX) * s) / 2;
      const oz = (H - (B.maxZ - B.minZ) * s) / 2;
      px = (x: number) => (x - B.minX) * s + ox;
      pz = (z: number) => (z - B.minZ) * s + oz;
      o.fillStyle = "rgba(14,11,9,0.97)";
      o.fillRect(0, 0, W, H);
      o.lineJoin = "round";
      for (const r of CITY.roads) {
        const fw = r.kind === "motorway" || r.kind === "trunk";
        o.strokeStyle = fw
          ? "#a8894f"
          : r.kind === "primary" || r.kind === "secondary"
            ? "#9095a0"
            : r.kind === "path"
              ? "#4a4438"
              : "#585c64";
        o.lineWidth = Math.max(fw ? 1.2 : 0.6, r.width * s * 0.55);
        o.beginPath();
        r.points.forEach((p, i) =>
          i === 0 ? o.moveTo(px(p.x), pz(p.z)) : o.lineTo(px(p.x), pz(p.z)),
        );
        o.stroke();
      }
      o.fillStyle = "#f1c40f";
      for (const c of CITY.clusters) o.fillRect(px(c.x) - 1, pz(c.z) - 1, 2, 2);
      // district labels at bbox centers
      o.font = "600 13px 'Courier New', monospace";
      o.textAlign = "center";
      o.fillStyle = "rgba(240,225,200,0.75)";
      for (const d of CITY.districts)
        o.fillText(
          d.label.toUpperCase(),
          px((d.minX + d.maxX) / 2),
          pz((d.minZ + d.maxZ) / 2),
        );
      base = off;
    };

    const draw = () => {
      if (!base || baseV !== getCityVersion()) renderBase();
      ctx.drawImage(base!, 0, 0);
      ctx.fillStyle = "#d7dbe0";
      for (const c of trafficState.cars)
        ctx.fillRect(px(c.x) - 1.2, pz(c.z) - 1.2, 2.4, 2.4);
      ctx.fillStyle = "#19b5b8";
      for (const t of trafficState.trains)
        ctx.fillRect(px(t.x) - 2, pz(t.z) - 2, 4, 4);
      // player arrow
      ctx.save();
      ctx.translate(px(playerState.pos.x), pz(playerState.pos.z));
      ctx.rotate(Math.PI - playerState.heading);
      ctx.fillStyle = "#ff453a";
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(5.4, 6.4);
      ctx.lineTo(-5.4, 6.4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    draw();
    const id = setInterval(draw, 200);
    return () => clearInterval(id);
  }, [bigMap]);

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
          {muted ? "off" : "on"} &nbsp; <b>N</b> map &nbsp; <b>T</b> time &nbsp;{" "}
          <b>R</b> replay <b>F</b> first friday
        </div>
      </div>
      {bigMap && (
        <div className="hud-bigmap" onClick={() => setBigMap(false)}>
          <canvas ref={bigMapRef} width={1024} height={1024} />
          <div className="hud-bigmap-hint">N / Esc / click to close</div>
        </div>
      )}
    </div>
  );
}
