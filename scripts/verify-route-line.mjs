import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__mission && window.__player, null, {
  timeout: 30000,
});
await page.waitForTimeout(12000);
await page.keyboard.press("g");
await page.waitForTimeout(1500);
const s = await page.evaluate(() => ({
  phase: window.__mission.phase,
  routePts: window.__mission.route.length,
}));
console.log("STATE " + JSON.stringify(s));
// big map view shows the whole route best
await page.keyboard.press("n");
await page.waitForTimeout(800);
await page.screenshot({ path: "/tmp/mission-route.png", timeout: 90000 });
await browser.close();
console.log("DONE");
