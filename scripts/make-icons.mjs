// Toolbar / store icons from the mascot (packages/hub/src/core/mascot.js), rendered by Chromium (playwright-core,
// same browser as the E2E tests; CHROMIUM=/path/to/chrome to override).
// 16 / 32 px = the simplified face (pigMiniSvg), 48 / 128 px = the whole pig, still frame.
// Writes packages/hub/icons/{active,inactive}-{16,32,48,128}.png (inactive = grey) and docs/images/logo.svg.
// Satellites with an icon source (packages/sat-<bundle>/icon.mjs, export iconSvg(uid, px)) get
// packages/sat-<bundle>/icons/active-{16,32,48,128}.png and icon.svg.
//   node scripts/make-icons.mjs            hub + satellites
//   node scripts/make-icons.mjs hub | sats only one of them
import { chromium } from "playwright-core";
import { existsSync, readdirSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { pigSvg, pigMiniSvg, PIG_CSS } from "../packages/hub/src/core/mascot.js";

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

const SIZES = [16, 32, 48, 128];
const STATES = { active: "none", inactive: "grayscale(1) opacity(.6)" };

const only = process.argv[2];
const browser = await chromium.launch({ executablePath: findChromium() });
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function shot(svg, px, filter, path) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(
    `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px;filter:${filter}}${PIG_CSS}</style>${svg}`,
  );
  await page.screenshot({ path, omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
  console.log(path);
}

for (const d of only === "hub" ? [] : readdirSync("packages").filter((d) => d.startsWith("sat-") && existsSync(`packages/${d}/icon.mjs`))) {
  const { iconSvg } = await import(pathToFileURL(resolve(`packages/${d}/icon.mjs`)).href);
  mkdirSync(`packages/${d}/icons`, { recursive: true });
  for (const px of SIZES) await shot(iconSvg(`s${px}`, px), px, "none", `packages/${d}/icons/active-${px}.png`);
  writeFileSync(`packages/${d}/icons/icon.svg`, iconSvg("svg", 128).replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" '));
  console.log(`packages/${d}/icons/icon.svg`);
}
if (only === "sats") {
  await browser.close();
  process.exit(0);
}

mkdirSync("packages/hub/icons", { recursive: true });
for (const [state, filter] of Object.entries(STATES)) {
  for (const px of SIZES) {
    const svg = px <= 32 ? pigMiniSvg(`i${px}`) : pigSvg(`i${px}`, "static");
    await page.setViewportSize({ width: px, height: px });
    await page.setContent(
      `<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${px}px;height:${px}px;filter:${filter}}${PIG_CSS}</style>${svg}`,
    );
    await page.screenshot({ path: `packages/hub/icons/${state}-${px}.png`, omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
    console.log(`packages/hub/icons/${state}-${px}.png`);
  }
}
await browser.close();

// Animated logo for the README (CSS animations inside the SVG play in GitHub's <img>).
mkdirSync("docs/images", { recursive: true });
const logo = pigSvg("logo").replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" ').replace("<defs>", `<style>${PIG_CSS}</style><defs>`);
writeFileSync("docs/images/logo.svg", logo);
console.log("docs/images/logo.svg");
