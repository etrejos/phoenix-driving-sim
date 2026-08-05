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
import { raceGhost, replay } from "../vehicle/ReplayGhost";
import { TOKENS, tokens, useTokensVersion } from "../game/collectibles";
import { streetAt } from "../world/streetNames";
import {
  bestTime,
  cancelMission,
  ESCAPE_CLEAR_S,
  mission,
  nextMissionDef,
  startDelivery,
  startEscape,
  startNextMission,
  useMissionVersion,
  wallet,
} from "../game/missions";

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
  const [split, setSplit] = useState<number | null>(null);
  const [street, setStreet] = useState<string | null>(null);
  const [cross, setCross] = useState<string | null>(null);
  const [district, setDistrict] = useState("Downtown");
  const [bigMap, setBigMap] = useState(false);
  const bigMapRef = useRef<HTMLCanvasElement>(null);
  useCityVersion(); // re-render as districts stream in
  useMissionVersion(); // re-render on mission transitions
  useTokensVersion(); // re-render on token pickups

  // N toggles the full-metro map; Esc closes
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyN") setBigMap((v) => !v);
      if (e.code === "Escape") setBigMap(false);
      if (e.code === "KeyG") startNextMission();
      if (e.code === "KeyP") startEscape();
      if (e.code === "KeyB") startDelivery();
      if (e.code === "KeyX") cancelMission();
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
      setSplit(
        raceGhost.delta !== null && performance.now() - raceGhost.deltaAt < 4000
          ? raceGhost.delta
          : null,
      );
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
      // active mission: remaining route polyline + pulsing checkpoint marker
      if (mission.phase === "active") {
        const route = mission.route;
        if (route.length > 1) {
          // start drawing at the route point nearest the player
          let ni = 0,
            nd = Infinity;
          for (let i = 0; i < route.length; i++) {
            const dx = route[i].x - cx,
              dz = route[i].z - cz;
            const d = dx * dx + dz * dz;
            if (d < nd) {
              nd = d;
              ni = i;
            }
          }
          // dark underlay for contrast, then bright dashed gold
          for (const [style, width] of [
            ["rgba(10,8,6,0.8)", 4],
            ["#ffe9b0", 2],
          ] as const) {
            ctx.strokeStyle = style;
            ctx.lineWidth = width;
            ctx.setLineDash(width === 2 ? [5, 4] : []);
            ctx.beginPath();
            let pen = false;
            for (let i = ni; i < route.length; i++) {
              const dx = route[i].x - cx,
                dz = route[i].z - cz;
              if (dx * dx + dz * dz > R2) {
                pen = false;
                continue;
              }
              if (!pen) {
                ctx.moveTo(px(route[i].x), pz(route[i].z));
                pen = true;
              } else ctx.lineTo(px(route[i].x), pz(route[i].z));
            }
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }
        const cp = mission.checkpoints[mission.idx];
        if (cp) {
          const dx = cp.x - cx,
            dz = cp.z - cz;
          if (dx * dx + dz * dz <= R2) {
            const pulse = 3 + Math.sin(performance.now() / 180) * 1.2;
            ctx.fillStyle = "#ffc24d";
            ctx.beginPath();
            ctx.arc(px(cp.x), pz(cp.z), pulse, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "rgba(255,194,77,0.5)";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(px(cp.x), pz(cp.z), pulse + 3.5, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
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
      // active mission: route polyline + checkpoint
      if (mission.phase === "active") {
        const route = mission.route;
        if (route.length > 1) {
          for (const [style, width, dash] of [
            ["rgba(10,8,6,0.85)", 5, []],
            ["#ffe9b0", 2.5, [10, 7]],
          ] as const) {
            ctx.strokeStyle = style;
            ctx.lineWidth = width;
            ctx.setLineDash(dash);
            ctx.beginPath();
            route.forEach((p, i) =>
              i === 0
                ? ctx.moveTo(px(p.x), pz(p.z))
                : ctx.lineTo(px(p.x), pz(p.z)),
            );
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }
        const cp = mission.checkpoints[mission.idx];
        if (cp) {
          const pulse = 5 + Math.sin(performance.now() / 180) * 2;
          ctx.fillStyle = "#ffc24d";
          ctx.beginPath();
          ctx.arc(px(cp.x), pz(cp.z), pulse, 0, Math.PI * 2);
          ctx.fill();
        }
      }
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
      {tokens.collected.size > 0 && (
        <div className="hud-tokens">
          ★ {tokens.collected.size}/{TOKENS.length}
        </div>
      )}
      {wallet.total > 0 && (
        <div className="hud-wallet">$ {Math.round(wallet.total)}</div>
      )}
      {performance.now() - tokens.lastAt < 4000 && (
        <div className="hud-token-toast">
          ★ copper star — {tokens.lastLabel} ({tokens.collected.size}/
          {TOKENS.length})
        </div>
      )}
      {storm && <div className="hud-storm">⚠ haboob</div>}
      {stars > 0 && <div className="hud-wanted">{"★".repeat(stars)}</div>}
      {replaying && <div className="hud-replay">▶ replay</div>}
      {friday && <div className="hud-friday">first friday · roosevelt row</div>}
      {citation && <div className="hud-citation">citation issued — $250</div>}
      {mission.phase === "active" && mission.def && (
        <div className="hud-mission">
          <div className="title">
            {mission.def.name} → {mission.def.destLabel}
          </div>
          <div className="row">
            <span>
              checkpoint {mission.idx + 1}/{mission.checkpoints.length}
            </span>
            <span>
              {mission.checkpoints[mission.idx]
                ? Math.round(
                    Math.hypot(
                      playerState.pos.x - mission.checkpoints[mission.idx].x,
                      playerState.pos.z - mission.checkpoints[mission.idx].z,
                    ),
                  )
                : 0}
              m
            </span>
            <span className={mission.timeLeft < 10 ? "time low" : "time"}>
              {mission.timeLeft.toFixed(0)}s
            </span>
          </div>
        </div>
      )}
      {mission.phase === "active" &&
        mission.mode === "gig" &&
        split !== null && (
          <div className={`hud-split ${split > 0 ? "behind" : "ahead"}`}>
            Δ {split > 0 ? "+" : ""}
            {split.toFixed(1)}s
          </div>
        )}
      {mission.phase === "active" &&
        mission.mode === "delivery" &&
        mission.delivery && (
          <div className="hud-mission">
            <div className="title">
              {mission.delivery.name} — stop {mission.stopIdx + 1}/
              {mission.delivery.stops.length} →{" "}
              {mission.delivery.stops[mission.stopIdx].label}
            </div>
            <div className="row">
              <span>cargo {Math.round(mission.cargo)}%</span>
              <span>
                {mission.checkpoints[mission.idx]
                  ? Math.round(
                      Math.hypot(
                        playerState.pos.x - mission.checkpoints[mission.idx].x,
                        playerState.pos.z - mission.checkpoints[mission.idx].z,
                      ),
                    )
                  : 0}
                m
              </span>
              <span className={mission.timeLeft < 20 ? "time low" : "time"}>
                {mission.timeLeft.toFixed(0)}s
              </span>
            </div>
          </div>
        )}
      {mission.phase === "active" && mission.mode === "escape" && (
        <div className="hud-mission">
          <div className="title">escape the heat</div>
          <div className="row">
            <span>
              {mission.escapeClear > 0.05
                ? `clear ${mission.escapeClear.toFixed(1)}/${ESCAPE_CLEAR_S}s`
                : "break line of pursuit"}
            </span>
            <span className={mission.timeLeft < 15 ? "time low" : "time"}>
              {mission.timeLeft.toFixed(0)}s
            </span>
          </div>
        </div>
      )}
      {(mission.phase === "done" || mission.phase === "failed") && (
        <div
          className={
            mission.phase === "done" ? "hud-mission-done" : "hud-mission-fail"
          }
        >
          {mission.phase === "done" ? "✓ " : "✗ "}
          {mission.message}
          {mission.phase === "done" &&
            (() => {
              const id = mission.def ? mission.def.id : "escape-challenge";
              const bt = bestTime(id);
              return bt !== null ? (
                <span className="best">best {bt.toFixed(1)}s</span>
              ) : null;
            })()}
        </div>
      )}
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
        <div>
          <b>G</b> gig{" "}
          {mission.phase === "idle" && (
            <span className="next-gig">— next: {nextMissionDef().name}</span>
          )}
          {mission.phase !== "active" && (
            <span className="next-gig">
              {"  "}
              <b>P</b> pursuit escape{"  "}
              <b>B</b> courier
            </span>
          )}
          {mission.phase === "active" && (
            <span className="next-gig">
              &nbsp; <b>X</b> abandon
            </span>
          )}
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
