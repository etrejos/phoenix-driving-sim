import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__mission && window.__player, null, {
  timeout: 30000,
});
// wait out most of the district stream so routes reach far POIs
await page.waitForTimeout(45000);

const idle = await page.evaluate(() => window.__mission.phase);
console.log("IDLE " + idle);

// G starts the next gig
await page.keyboard.press("g");
await page.waitForTimeout(800);
const started = await page.evaluate(() => ({
  phase: window.__mission.phase,
  def: window.__mission.def?.id,
  name: window.__mission.def?.name,
  checkpoints: window.__mission.checkpoints.length,
  first: window.__mission.checkpoints[0],
  timeLeft: Math.round(window.__mission.timeLeft),
  pathMeters: Math.round(window.__mission.pathMeters),
}));
console.log("START " + JSON.stringify(started));
if (started.phase !== "active") {
  console.log("FAIL: mission did not start");
  await browser.close();
  process.exit(1);
}

// drive past the first checkpoint to see the beacon, screenshot
await page.evaluate(() => {
  const m = window.__mission;
  const p = window.__player;
  const cp = m.checkpoints[0];
  p.pos.set(cp.x - 60, 0, cp.z);
  p.vel.set(0, 0, 0);
  p.speed = 0;
  p.heading = Math.atan2(cp.x - (cp.x - 60), cp.z - cp.z);
});
await page.waitForTimeout(2500);
await page.screenshot({ path: "/tmp/mission-beacon.png", timeout: 90000 });

// teleport through all checkpoints
let guard = 40;
let last;
for (;;) {
  last = await page.evaluate(() => ({
    phase: window.__mission.phase,
    idx: window.__mission.idx,
    n: window.__mission.checkpoints.length,
    cp: window.__mission.checkpoints[window.__mission.idx],
    elapsed: window.__mission.elapsed,
  }));
  if (last.phase !== "active" || guard-- <= 0) break;
  await page.evaluate((cp) => {
    const p = window.__player;
    p.pos.set(cp.x, 0, cp.z);
    p.vel.set(0, 0, 0);
  }, last.cp);
  await page.waitForTimeout(350);
}
console.log(
  "END " +
    JSON.stringify({
      phase: last.phase,
      idx: last.idx,
      n: last.n,
      guard,
      elapsed: Math.round(last.elapsed ?? 0),
    }),
);
const best = await page.evaluate(
  (id) => localStorage.getItem(`phx-gig-best-${id}`),
  started.def,
);
console.log("BEST " + best);
await page.waitForTimeout(500);
await page.screenshot({ path: "/tmp/mission-done.png", timeout: 90000 });
await browser.close();
console.log("DONE");
