import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__player && window.__tokens, null, {
  timeout: 30000,
});
await page.waitForTimeout(2000);

// drive over the downtown token (origin intersection)
await page.evaluate(() => {
  const p = window.__player;
  p.pos.set(2, 0, 2);
  p.vel.set(0, 0, 0);
});
await page.waitForTimeout(1200);
const got1 = await page.evaluate(() => ({
  n: window.__tokens.collected.size,
  ids: [...window.__tokens.collected],
}));
console.log("PICKUP " + JSON.stringify(got1));
await page.screenshot({ path: "/tmp/token-toast.png", timeout: 90000 });

// the deck token must NOT collect from grade (vertical window)
await page.evaluate(() => {
  const p = window.__player;
  p.pos.set(3616, 0, -1102);
  p.vel.set(0, 0, 0);
});
await page.waitForTimeout(1200);
const under = await page.evaluate(() => window.__tokens.collected.size);
console.log("UNDER_DECK " + under);

// persistence across reload
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__tokens, null, { timeout: 30000 });
await page.waitForTimeout(500);
const persisted = await page.evaluate(() => window.__tokens.collected.size);
console.log("PERSISTED " + persisted);

const ok =
  got1.n === 1 && got1.ids.includes("downtown") && under === 1 && persisted === 1;
console.log(ok ? "PASS tokens" : "FAIL");
await browser.close();
console.log("DONE");
