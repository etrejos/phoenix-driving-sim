import { chromium } from "playwright";

const url =
  process.env.URL || "http://localhost:5173/?x=20&z=620&h=180&t=22.2";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
page.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") console.log("CONSOLE:", m.text().slice(0, 300));
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__player, null, { timeout: 30000 });
// wait for downtown + a few districts, night is already set via URL
await page.waitForTimeout(15000);
const night = await page.evaluate(() => window.__daynight.night.toFixed(2));
console.log("NIGHT " + night);
await page.screenshot({ path: "/tmp/night-city.png", timeout: 90000 });
await browser.close();
console.log("DONE");
