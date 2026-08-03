import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/?t=14";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__player && window.__units?.length, null, {
  timeout: 60000,
});

// start the escape challenge via the P keybinding
await page.keyboard.press("KeyP");
await page.waitForTimeout(600);
const started = await page.evaluate(() => ({
  phase: window.__mission.phase,
  mode: window.__mission.mode,
  stars: window.__wanted.level,
  timeLeft: Math.round(window.__mission.timeLeft),
}));
console.log("START " + JSON.stringify(started));
if (started.phase !== "active" || started.mode !== "escape" || started.stars !== 3) {
  console.log("FAIL challenge did not start at 3 stars");
  process.exit(1);
}

// drive away: teleport clear of every unit, then wait out the clear window
await page.evaluate(() => {
  const p = window.__player;
  const us = (window.__units || [])
    .map((u) => u.agent?.pos ?? u.pos)
    .filter(Boolean);
  const B = window.__cityBounds;
  const m = 300;
  const cands = [
    [B.minX + m, B.minZ + m],
    [B.minX + m, B.maxZ - m],
    [B.maxX - m, B.minZ + m],
    [B.maxX - m, B.maxZ - m],
    [(B.minX + B.maxX) / 2, B.minZ + m],
    [(B.minX + B.maxX) / 2, B.maxZ - m],
  ];
  let best = cands[0],
    bestD = -1;
  for (const [x, z] of cands) {
    let nd = Infinity;
    for (const up of us) nd = Math.min(nd, Math.hypot(x - up.x, z - up.z));
    if (nd > bestD) {
      bestD = nd;
      best = [x, z];
    }
  }
  p.pos.set(best[0], 0, best[1]);
  p.vel.set(0, 0, 0);
  // park the units at the opposite corner so the clear window can run
  // (their pursuit routers can't re-close 3+km inside 6s)
  const opp = bestD2(best, cands);
  function bestD2(away, cs) {
    let w = cs[0],
      wd = -1;
    for (const c of cs) {
      const d = Math.hypot(c[0] - away[0], c[1] - away[1]);
      if (d > wd) {
        wd = d;
        w = c;
      }
    }
    return w;
  }
  us.forEach((up, i) => {
    const ent = window.__units[i];
    if (ent?.agent) {
      ent.agent.pos.set(opp[0] + i * 30, 0, opp[1]);
      ent.agent.heading = 0;
    }
  });
});
// headless renders slow: sim time is dt-clamped per frame, so poll until the
// 6 sim-seconds of clear time accrue (up to ~2 min real)
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(2000);
  const d = await page.evaluate(() => {
    const p = window.__player;
    let nearest = Infinity;
    for (const u of window.__units || []) {
      const up = u.agent?.pos ?? u.pos;
      if (up) nearest = Math.min(nearest, Math.hypot(up.x - p.pos.x, up.z - p.pos.z));
    }
    return {
      phase: window.__mission.phase,
      t: Math.round(window.__mission.timeLeft),
      clear: +window.__mission.escapeClear.toFixed(1),
      nearest: Math.round(nearest),
    };
  });
  if (i % 5 === 0 || d.phase !== "active") console.log("TICK " + JSON.stringify(d));
  if (d.phase !== "active") break;
}
await page.screenshot({ path: "/tmp/escape-hud.png", timeout: 90000 });
const end = await page.evaluate(() => ({
  phase: window.__mission.phase,
  stars: window.__wanted.level,
  clear: +window.__mission.escapeClear.toFixed(1),
  message: window.__mission.message,
}));
console.log("END " + JSON.stringify(end));
console.log(
  end.stars === 0 && end.message.startsWith("shook the heat")
    ? "PASS escaped the heat"
    : "FAIL",
);
await browser.close();
console.log("DONE");
