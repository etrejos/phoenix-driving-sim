import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
page.on("console", (m) => {
  if (m.text().startsWith("[city]")) console.log(m.text());
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__city, null, { timeout: 30000 });
// wait out the whole district stream (15 districts at ~2.5s cadence) so
// rebuild storms don't starve the compositor during screenshots
await page.waitForTimeout(50000);

const diag = await page.evaluate(() => {
  const C = window.__city;
  const box = { x0: 2600, x1: 4400, z0: -1900, z1: 300 };
  let inBox = 0;
  let layered = 0;
  let maxL = 0;
  const kinds = {};
  for (const rd of C.roads) {
    if (
      !rd.points.some(
        (p) => p.x > box.x0 && p.x < box.x1 && p.z > box.z0 && p.z < box.z1,
      )
    )
      continue;
    inBox++;
    const L = rd.layer || 0;
    if (L >= 1) {
      layered++;
      maxL = Math.max(maxL, L);
      kinds[rd.kind] = (kinds[rd.kind] || 0) + 1;
    }
  }
  return {
    roads: C.roads.length,
    hasLayerField: "layer" in C.roads[0],
    inBox,
    layered,
    maxL,
    kinds,
    districts: C.districts.map((d) => d.name),
  };
});
console.log("DIAG " + JSON.stringify(diag));
const stack = await page.evaluate(() => window.__stack ?? null);
console.log("STACK " + JSON.stringify(stack));

await page.evaluate(() => {
  const p = window.__player;
  // due south of the layer-4 flyover, looking due north at its midspan
  p.pos.set(3450, 0, -700);
  p.vel.set(0, 0, 0);
  p.speed = 0;
  p.heading = Math.PI; // forward = (sin, cos) = (0, -1) => due north
});
await page.waitForTimeout(3000);
await page.screenshot({ path: "/tmp/stack-close.png", timeout: 90000 });
await page.evaluate(() => {
  const p = window.__player;
  // at the east end of the flyover, looking west along the climb
  p.pos.set(3700, 0, -1100);
  p.vel.set(0, 0, 0);
  p.speed = 0;
  p.heading = -Math.PI / 2; // due west
});
await page.waitForTimeout(2500);
await page.screenshot({ path: "/tmp/stack-wide.png", timeout: 90000 });
await browser.close();
console.log("DONE");
