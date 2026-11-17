// Bundles the hub into dist/ (chrome://extensions → Load unpacked → dist/).
//
// Env (for parallel work on separate modules):
//   HUB_OUT=dist-ipa              output folder (default: dist)
//   HUB_MODULES=furigana,ipa      build only these modules; the others become empty stubs,
//                                 so unfinished code in another module can't break your build
//   HUB_MINIFY=1                  minify + external .map files (release build, used by scripts/pack.mjs)
//
// Per-module hook: src/modules/<id>/build.mjs may export
//   esbuildPlugins: Plugin[]                       — added to the shared esbuild run
//   assets({ outDir, root }): Promise<void>        — copy files into <out>/modules/<id>/
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const root = resolve(".");
const out = process.env.HUB_OUT || "dist";
const watch = process.argv.includes("--watch");
const minify = process.env.HUB_MINIFY === "1";
const all = readdirSync("src/modules", { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const selected = process.env.HUB_MODULES ? process.env.HUB_MODULES.split(",").map((s) => s.trim()) : all;

const hooks = {};
for (const id of selected) {
  const f = resolve(`src/modules/${id}/build.mjs`);
  if (existsSync(f)) hooks[id] = await import(pathToFileURL(f).href);
}

// Replace modules that are not selected by empty stubs.
const stubOthers = {
  name: "hub-stub-modules",
  setup(b) {
    b.onResolve({ filter: /^\.\.\/modules\/[^/]+\/(meta|background|content|offscreen|options)\.js$/ }, (args) => {
      const [, id, kind] = args.path.match(/modules\/([^/]+)\/(\w+)\.js$/);
      if (selected.includes(id)) return undefined;
      return { path: `${id}/${kind}`, namespace: "hub-stub", pluginData: { id, kind } };
    });
    b.onLoad({ filter: /.*/, namespace: "hub-stub" }, ({ pluginData: { id, kind } }) => ({
      contents:
        kind === "meta"
          ? `export default { id: ${JSON.stringify(id)}, title: ${JSON.stringify(id)}, description: "(not built)", defaults: { enabled: false } };`
          : kind === "options"
            ? "export default null;"
            : "export default {};",
      loader: "js",
    }));
  },
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const options = {
  entryPoints: {
    background: "src/core/background.js",
    content: "src/core/content.js",
    offscreen: "src/core/offscreen.js",
    options: "src/core/options.js",
  },
  bundle: true,
  outdir: out,
  format: "iife",
  platform: "browser",
  target: "chrome116",
  charset: "utf8",
  legalComments: "eof",
  minify,
  sourcemap: minify ? "external" : false,
  plugins: [stubOthers, ...Object.values(hooks).flatMap((h) => h.esbuildPlugins ?? [])],
  logLevel: "info",
};

if (watch) await (await context(options)).watch();
else await build(options);

copyFileSync("manifest.json", `${out}/manifest.json`);
for (const f of ["offscreen.html", "options.html", "options.css"]) copyFileSync(`src/core/${f}`, `${out}/${f}`);
cpSync("icons", `${out}/icons`, { recursive: true });
copyFileSync("THIRD_PARTY_NOTICES.md", `${out}/THIRD_PARTY_NOTICES.md`);
for (const [id, h] of Object.entries(hooks)) {
  const outDir = resolve(`${out}/modules/${id}`);
  mkdirSync(outDir, { recursive: true });
  await h.assets?.({ outDir, root });
}
console.log(`${out}/ ready (${selected.join(", ")}) → chrome://extensions → Load unpacked`);
