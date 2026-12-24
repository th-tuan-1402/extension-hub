// Launcher icons of the Android / iOS app from the mascot (packages/hub/src/core/mascot.js), rendered by Chromium
// like scripts/make-icons.mjs. Run after the mascot changes; the PNGs are committed.
//   node scripts/make-app-icons.mjs
// Writes packages/app/native/android/res/mipmap-<density>/ic_launcher{,_round,_foreground}.png and
// packages/app/native/ios/AppIcon-512@2x.png (1024 px, no transparency: the App Store refuses alpha).
// scripts/app-native.mjs copies them into the generated native projects.
import { chromium } from "playwright-core";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pigSvg, PIG_CSS } from "../packages/hub/src/core/mascot.js";

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), "AppData/Local/ms-playwright");
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))) : [];
  for (const d of dirs)
    for (const sub of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome", "chrome-mac/Chromium.app/Contents/MacOS/Chromium"]) {
      const p = join(base, d, sub);
      if (existsSync(p)) return p;
    }
  throw new Error("Chromium not found; set CHROMIUM=/path/to/chrome");
}

const BACKGROUND = "#FFF4E2"; // also res/values/ic_launcher_background.xml (scripts/app-native.mjs)
const browser = await chromium.launch({ executablePath: findChromium() });
const page = await browser.newPage({ deviceScaleFactor: 1 });
/** The pig at `scale` of a px × px square; shape: none (transparent) | square | round | full (opaque square). */
async function shot(path, px, scale, shape) {
  const bg = shape === "none" ? "transparent" : BACKGROUND;
  const radius = shape === "round" ? "50%" : shape === "square" ? "22%" : "0";
  const pig = Math.round(px * scale);
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(
    `<!doctype html><style>html,body{margin:0;background:transparent}
      .b{width:${px}px;height:${px}px;background:${bg};border-radius:${radius};display:grid;place-items:center}
      svg{display:block;width:${pig}px;height:${pig}px}${PIG_CSS}</style><div class="b">${pigSvg("app", "static")}</div>`,
  );
  await page.screenshot({ path, omitBackground: shape !== "full", clip: { x: 0, y: 0, width: px, height: px } });
  console.log(path);
}

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [d, k] of Object.entries(DENSITIES)) {
  const dir = `packages/app/native/android/res/mipmap-${d}`;
  mkdirSync(dir, { recursive: true });
  await shot(`${dir}/ic_launcher.png`, 48 * k, 0.8, "square");
  await shot(`${dir}/ic_launcher_round.png`, 48 * k, 0.74, "round");
  await shot(`${dir}/ic_launcher_foreground.png`, 108 * k, 0.5, "none"); // adaptive icon: the middle 66 of 108 dp is always seen
}
mkdirSync("packages/app/native/ios", { recursive: true });
await shot("packages/app/native/ios/AppIcon-512@2x.png", 1024, 0.78, "full");
await browser.close();
