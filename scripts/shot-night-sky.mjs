import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/?t=0.5";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__player, null, { timeout: 30000 });
await page.waitForTimeout(25000); // let districts land
await page.evaluate(() => {
  const p = window.__player;
  p.pos.set(400, 0, 400); // open ground downtown-ish
  p.heading = Math.PI * 0.9;
});
await page.keyboard.press("KeyC"); // cinematic for sky visibility
await page.keyboard.press("KeyC");
await page.waitForTimeout(9000); // orbit settles + night fully in
await page.screenshot({ path: "/tmp/night-sky.png", timeout: 90000 });
await browser.close();
console.log("DONE");
