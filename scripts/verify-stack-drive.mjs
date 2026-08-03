import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/?t=10";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__player, null, { timeout: 30000 });

// wait for the elevated spans AND world bounds that cover the Stack
// (PlayerCar clamps pos to the currently-streamed bounds every frame)
await page.waitForFunction(
  () =>
    window.__elevSpans &&
    window.__elevSpans.length > 0 &&
    window.__cityBounds &&
    window.__cityBounds.maxX > 4500,
  null,
  { timeout: 120000 },
);

// pick the highest-layer span (the top flyover) and start at its grade end
const plan = await page.evaluate(() => {
  const spans = window.__elevSpans;
  spans.sort((a, b) => b.layer - a.layer);
  const s = spans[0];
  // drive from the end whose elevation is 0 — walk in from the low side
  const fromStart = s.ys[0] < s.ys[s.ys.length - 1];
  const i0 = fromStart ? 0 : s.pts.length - 1;
  const i1 = fromStart ? 2 : s.pts.length - 3;
  const [x0, z0] = s.pts[i0];
  const [x1, z1] = s.pts[i1];
  const p = window.__player;
  p.pos.set(x0, 0, z0);
  p.vel.set(0, 0, 0);
  p.speed = 0;
  p.heading = Math.atan2(x1 - x0, z1 - z0);
  return { layer: s.layer, x0, z0, heading: p.heading, fromStart };
});
console.log("PLAN " + JSON.stringify(plan));

// autopilot: hold W and steer toward the span polyline ~4 points ahead
await page.evaluate((fromStart) => {
  const s = window.__elevSpans[0];
  const pts = fromStart ? s.pts : [...s.pts].reverse();
  const p = window.__player;
  window.__ap = setInterval(() => {
    // nearest point
    let ni = 0,
      nd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = (pts[i][0] - p.pos.x) ** 2 + (pts[i][1] - p.pos.z) ** 2;
      if (d < nd) {
        nd = d;
        ni = i;
      }
    }
    const tgt = pts[Math.min(pts.length - 1, ni + 4)];
    p.heading = Math.atan2(tgt[0] - p.pos.x, tgt[1] - p.pos.z);
  }, 120);
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyW" }));
}, plan.fromStart);

// sample y for up to 30s
let maxY = 0;
let stalled = 0;
for (let i = 0; i < 60; i++) {
  await page.waitForTimeout(500);
  const s = await page.evaluate(() => ({
    y: window.__player.pos.y,
    speed: Math.abs(window.__player.speed),
  }));
  maxY = Math.max(maxY, s.y);
  if (i > 6 && s.speed < 1.5) stalled++;
  if (s.y > 15 || stalled > 10) break;
}
await page.screenshot({ path: "/tmp/stack-drive.png", timeout: 90000 });
const end = await page.evaluate(() => {
  clearInterval(window.__ap);
  window.dispatchEvent(new KeyboardEvent("keyup", { code: "KeyW" }));
  const p = window.__player;
  return { x: Math.round(p.pos.x), y: +p.pos.y.toFixed(1), z: Math.round(p.pos.z) };
});
console.log("END " + JSON.stringify(end) + " maxY=" + maxY.toFixed(1));
console.log(maxY > 5 ? "PASS climbed the flyover" : "FAIL never got airborne");
await browser.close();
console.log("DONE");
