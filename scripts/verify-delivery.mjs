import { chromium } from "playwright";

const url = process.env.URL || "http://localhost:5173/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("pageerror", (e) => console.log("PAGEERROR:", e.message));
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__mission && window.__player, null, {
  timeout: 30000,
});
await page.waitForTimeout(45000); // stream districts (chain spans the metro)

await page.keyboard.press("b");
await page.waitForTimeout(800);
const started = await page.evaluate(() => ({
  phase: window.__mission.phase,
  mode: window.__mission.mode,
  stops: window.__mission.delivery?.stops.length,
  timeLeft: Math.round(window.__mission.timeLeft),
}));
console.log("START " + JSON.stringify(started));
if (started.phase !== "active" || started.mode !== "delivery") {
  console.log("FAIL delivery did not start");
  process.exit(1);
}

let guard = 90;
let crashedOnce = false;
let sawLeg2 = false;
for (;;) {
  const m = await page.evaluate(() => ({
    phase: window.__mission.phase,
    stop: window.__mission.stopIdx,
    idx: window.__mission.idx,
    n: window.__mission.checkpoints.length,
    cp: window.__mission.checkpoints[window.__mission.idx],
    cargo: window.__mission.cargo,
  }));
  if (m.phase !== "active" || guard-- <= 0) break;
  if (m.stop === 1) sawLeg2 = true;
  // force one crash mid-leg-1 to exercise cargo damage
  if (!crashedOnce && m.stop === 0 && m.idx >= 1) {
    await page.evaluate(() => {
      window.__player.crashed = true;
    });
    crashedOnce = true;
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__player.crashed = false;
    });
  }
  if (!m.cp) {
    await page.waitForTimeout(300);
    continue;
  }
  await page.evaluate((cp) => {
    const p = window.__player;
    p.pos.set(cp.x, 0, cp.z);
    p.vel.set(0, 0, 0);
  }, m.cp);
  await page.waitForTimeout(350);
}

const end = await page.evaluate(() => ({
  phase: window.__mission.phase,
  message: window.__mission.message,
  cargo: Math.round(window.__mission.cargo),
}));
console.log("END " + JSON.stringify(end) + " sawLeg2=" + sawLeg2);
const wallet = await page.evaluate(
  () => localStorage.getItem("phx-earnings"),
);
console.log("WALLET " + wallet);
await page.screenshot({ path: "/tmp/delivery-done.png", timeout: 90000 });

const ok =
  end.phase === "done" &&
  sawLeg2 &&
  end.cargo === 88 && // one forced crash: 100 - 12
  /\$\d+/.test(end.message) &&
  Number(wallet) > 0;
console.log(ok ? "PASS delivery chain" : "FAIL");
await browser.close();
console.log("DONE");
