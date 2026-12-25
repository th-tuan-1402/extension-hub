// npm run build:app — the web folder of the Android / iOS app (packages/app, Capacitor): dist-app/www/
//   1. the all-in-one hub (scripts/build.mjs --embed=all --app): every module, no satellites
//   2. the app's own files (packages/app/src): the shell (index.html), the reader, the chrome.* layer
//   3. every page of the hub gets app-shim.js as its first script; background.js gets a page (background.html)
//   4. float-pig.html: the animated mascot alone — what Android's floating bubble shows (FloatService)
// Then, in packages/app: `npx cap sync` copies dist-app/www into the native projects (.github/workflows/app.yml).
//
// Env: APP_OUT=<folder> (default dist-app), HUB_MINIFY=1 (release: minified, no source maps).
// Serve dist-app/www with any static server to try the app in a desktop browser (web pages then need CORS).
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { listBundles } from "./bundles.mjs";
import { PIG_CSS, pigSvg } from "../packages/hub/src/core/mascot.js";

const out = resolve(process.env.APP_OUT || "dist-app");
const www = join(out, "www");
const SRC = resolve("packages/app/src");
const minify = process.env.HUB_MINIFY === "1";

// 1. the hub — without the modules that only make sense in desktop Chrome (they become empty stubs)
const SKIP = ["aibridge"]; // drives an AI chat tab of the browser for a bridge process on the same computer
const modules = [
  ...JSON.parse(readFileSync("packages/hub/modules.json", "utf8")).order,
  ...listBundles().flatMap((b) => b.modules),
].filter((id, i, all) => all.indexOf(id) === i && !SKIP.includes(id));
const r = spawnSync(process.execPath, ["scripts/build.mjs", "--embed=all", "--app", `--out=${www}`], {
  stdio: "inherit",
  env: { ...process.env, HUB_MODULES: modules.join(","), HUB_EMBED: "", HUB_SATS: "", HUB_ID: "" },
});
if (r.status !== 0) process.exit(r.status ?? 1);

// 2. the app
await build({
  entryPoints: { "app-shell": `${SRC}/shell.js`, "app-shim": `${SRC}/shim.js`, "app-reader": `${SRC}/reader.js` },
  outdir: www,
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome116", "safari16"],
  charset: "utf8",
  legalComments: "eof",
  minify,
  logLevel: "info",
});

// 3. the hub's pages
const SHIM = "app-shim.js";
function pagesIn(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? pagesIn(p) : f.endsWith(".html") ? [p] : [];
  });
}
for (const page of pagesIn(www)) {
  const rel = relative(join(page, ".."), www).replace(/\\/g, "/");
  const tag = `<script src="${rel ? `${rel}/` : ""}${SHIM}"></script>`;
  const html = readFileSync(page, "utf8");
  const at = /<head[^>]*>/i.exec(html) ?? /<html[^>]*>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  if (!at) throw new Error(`${page}: no <head> to put ${SHIM} in`);
  const cut = at.index + at[0].length;
  writeFileSync(page, `${html.slice(0, cut)}\n    ${tag}${html.slice(cut)}`);
}
for (const f of ["index.html", "reader.html", "app.css"]) copyFileSync(`${SRC}/${f}`, join(www, f));
writeFileSync(join(www, "background.html"), `<!doctype html>\n<meta charset="utf-8" />\n<title>Lens Hub – background</title>\n<script src="${SHIM}"></script>\n<script src="background.js"></script>\n`);

// 4. the floating bubble (Android, FloatService): the hub's animated pig, as on the floating button of a web page.
//    No script of its own; the service switches the class "excited" while a finger is on it.
writeFileSync(
  join(www, "float-pig.html"),
  `<!doctype html>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Lens Hub</title>
<style>
html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
body { box-sizing: border-box; padding: 5px 4px 3px; }
svg.hg { display: block; width: 100%; height: 100%; filter: drop-shadow(0 3px 4px rgb(0 0 0 / .3)); transition: transform .15s; }
svg.hg.excited { transform: scale(1.08); }
${PIG_CSS}
</style>
${pigSvg("float")}
`,
);

// the home screen's tiles: the pages this build has
const PAGES = [
  { path: "modules/review/review.html", title: "Ôn tập", badge: true },
  { path: "modules/vocab/notebook.html", title: "Sổ từ" },
  { path: "modules/highlight/library.html", title: "Highlight" },
  { path: "modules/board/board.html", title: "Bảng ghim" },
  { path: "modules/focus/focus.html", title: "Tập trung" },
  { path: "options.html", title: "Cài đặt" },
];
writeFileSync(join(www, "app-pages.json"), JSON.stringify(PAGES.filter((p) => existsSync(join(www, p.path)))));

const { version } = JSON.parse(readFileSync("packages/app/package.json", "utf8"));
console.log(`${relative(resolve("."), www).replace(/\\/g, "/")}/ ready (app v${version}) → cd packages/app && npx cap sync`);
