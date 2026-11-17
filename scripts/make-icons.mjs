// Toolbar / store icons from the mascot (src/core/mascot.js), rendered by Chromium (playwright-core,
// same browser as the E2E tests; CHROMIUM=/path/to/chrome to override).
// 16 / 32 px = the simplified face (pigMiniSvg), 48 / 128 px = the whole pig, still frame.
// Writes icons/{active,inactive}-{16,32,48,128}.png — inactive = grey.
import { chromium } from "playwright-core";
import { existsSync, readdirSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pigSvg, pigMiniSvg, PIG_CSS } from "../src/core/mascot.js";

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), "AppData/Local/ms-playwright");
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const d of dirs)
    for (const sub of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]) {
      const p = join(base, d, sub);
      if (existsSync(p)) return p;
    }
  throw new Error("Chromium not found; set CHROMIUM=/path/to/chrome");
}

const SIZES = [16, 32, 48, 128];
const STATES = { active: "none", inactive: "grayscale(1) opacity(.6)" };

mkdirSync("icons", { recursive: true });
const browser = await chromium.launch({ executablePath: findChromium() });
const page = await browser.newPage({ deviceScaleFactor: 1 });
for (const [state, filter] of Object.entries(STATES)) {
  for (const px of SIZES) {
    const svg = px <= 32 ? pigMiniSvg(`i${px}`) : pigSvg(`i${px}`, "static");
    await page.setViewportSize({ width: px, height: px });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px;filter:${filter}}${PIG_CSS}</style>${svg}`,
    );
    await page.screenshot({ path: `icons/${state}-${px}.png`, omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
    console.log(`icons/${state}-${px}.png`);
  }
}
await browser.close();
