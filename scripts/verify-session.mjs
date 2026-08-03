import { chromium } from "playwright";

const base = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();

// 1) URL spawn params: Stack at night in the Pickup
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(`${base}?x=3500&z=-800&h=0&t=22&car=pickup`, {
  waitUntil: "domcontentloaded",
});
await page.waitForFunction(() => window.__player, null, { timeout: 30000 });
// the pin lands once the freeways district streams into the bounds
await page.waitForFunction(
  () => Math.abs(window.__player.pos.x - 3500) < 5,
  null,
  { timeout: 60000 },
);
const urlState = await page.evaluate(() => ({
  x: Math.round(window.__player.pos.x),
  z: Math.round(window.__player.pos.z),
  h: window.__player.heading.toFixed(3),
  t: window.__daynight.t.toFixed(2),
}));
console.log("URL_SPAWN " + JSON.stringify(urlState));
await page.screenshot({ path: "/tmp/session-url.png", timeout: 90000 });

// 2) persistence: move the car, wait for a save, reload without params
await page.evaluate(() => {
  window.__player.pos.set(1234, 0, 567);
  window.__player.heading = 1.5;
});
await page.waitForTimeout(6000); // save cadence is 5s
await page.goto(base, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__player, null, { timeout: 30000 });
await page.waitForFunction(
  () => Math.abs(window.__player.pos.x - 1234) < 5,
  null,
  { timeout: 60000 },
);
const restored = await page.evaluate(() => ({
  x: Math.round(window.__player.pos.x),
  z: Math.round(window.__player.pos.z),
  h: window.__player.heading.toFixed(2),
}));
console.log("RESTORED " + JSON.stringify(restored));
await browser.close();
console.log("DONE");
