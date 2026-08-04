import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__mission && window.__player, null, {
  timeout: 30000,
});
await page.waitForTimeout(45000); // stream districts

async function runGig(label) {
  await page.keyboard.press("g");
  await page.waitForTimeout(800);
  const st = await page.evaluate(() => ({
    phase: window.__mission.phase,
    def: window.__mission.def?.id,
  }));
  if (st.phase !== "active") {
    console.log(`FAIL ${label}: gig did not start (${st.phase})`);
    process.exit(1);
  }
  let guard = 40;
  for (;;) {
    const m = await page.evaluate(() => ({
      phase: window.__mission.phase,
      cp: window.__mission.checkpoints[window.__mission.idx],
    }));
    if (m.phase !== "active" || guard-- <= 0) break;
    await page.evaluate((cp) => {
      const p = window.__player;
      p.pos.set(cp.x, 0, cp.z);
      p.vel.set(0, 0, 0);
    }, m.cp);
    await page.waitForTimeout(350);
  }
  return st.def;
}

// run 1: establishes the best line (trace recorded)
const defId = await runGig("run1");
await page.waitForTimeout(400);
const stored = await page.evaluate(
  (id) => {
    const t = window.__raceGhost.traces.get(id);
    return t
      ? {
          samples: t.samples.length,
          cps: t.cpTimes.filter((x) => !Number.isNaN(x)).length,
          dur: +t.samples[t.samples.length - 1].t.toFixed(1),
        }
      : null;
  },
  defId,
);
console.log("TRACE " + JSON.stringify(stored));
if (!stored || stored.samples < 8 || stored.cps < 2) {
  console.log("FAIL: best-line trace not captured");
  process.exit(1);
}

// run 2: replay the SAME gig (G would advance to the next uncompleted one)
await page.evaluate((id) => {
  const def = window.__missionDefs?.find((d) => d.id === id);
  if (def) window.__startMission(def);
}, defId);
await page.waitForTimeout(1500);
const active = await page.evaluate(() => ({
  active: !!window.__raceGhost.active,
  playT: +window.__raceGhost.playT.toFixed(2),
}));
console.log("PLAYBACK " + JSON.stringify(active));
await page.screenshot({ path: "/tmp/race-ghost.png", timeout: 90000 });

// cross the first two checkpoints; delta must populate
for (let i = 0; i < 2; i++) {
  const m = await page.evaluate(() => ({
    cp: window.__mission.checkpoints[window.__mission.idx],
    phase: window.__mission.phase,
  }));
  if (m.phase !== "active") break;
  await page.evaluate((cp) => {
    const p = window.__player;
    p.pos.set(cp.x, 0, cp.z);
    p.vel.set(0, 0, 0);
  }, m.cp);
  await page.waitForTimeout(400);
}
const split = await page.evaluate(() => window.__raceGhost.delta);
console.log("SPLIT " + JSON.stringify(split));
const ok =
  active.active && active.playT > 0 && typeof split === "number";
console.log(ok ? "PASS race ghost + splits" : "FAIL");
await browser.close();
console.log("DONE");
