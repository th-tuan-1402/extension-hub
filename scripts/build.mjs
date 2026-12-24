// Builds the hub (packages/hub) and every satellite bundle (packages/sat-<bundle>, one extension hosting one or more
// modules in src/<module id>/; scripts/bundles.mjs) — docs/adr/0001-satellite-extensions.md.
//   dist/                  the hub              → chrome://extensions → Load unpacked
//   dist-sat-<bundle>/     one satellite bundle → Load unpacked as well (optional)
//
// Env:
//   HUB_OUT=dist-x                hub output folder (default: dist); satellites go to <HUB_OUT>-sat-<bundle>
//   HUB_MODULES=vocab,notes       build only these hub modules; the others become empty stubs,
//                                 so unfinished code in another module can't break your build
//   HUB_EMBED=learning-jp | all   build these bundles (or the bundles of these module ids) INTO the hub ("full"
//                                 build); their satellite folder is removed so no module runs twice
//   HUB_SATS=ai | none            which bundles to build as extensions (default: every one not embedded)
//   HUB_ID=<extension id>         pre-pair the satellites with this hub (no pairing click needed)
//   HUB_MINIFY=1                  minify, no source maps (release build, used by scripts/pack.mjs)
//
// CLI flags (win over the env; work in npm scripts on Windows, where an env prefix does not):
//   --embed=<list|all>   = HUB_EMBED; with --embed and no --out / HUB_OUT the hub goes to dist-full/, never dist/
//   --sats=<list|none>   = HUB_SATS
//   --out=<folder>       = HUB_OUT
//   --watch              rebuild on change
//   --app                the hub as the web folder of the Android / iOS app (scripts/build-app.mjs): `location.href`
//                        & co. of the hub's code read `__lhLocation` and `window.top` reads `__lhTop`, which the
//                        app sets per document (in the reader: the address of the page it shows, and the reader
//                        page as the top frame — packages/app/src/shim.js)
//   npm run build:full / watch:full  →  node scripts/build.mjs --embed=all [--watch]  →  dist-full/ (all-in-one)
//
// Per-module hook: <module folder>/build.mjs may export
//   esbuildPlugins: Plugin[]                       — added to the esbuild run of its extension
//   assets({ outDir, root }): Promise<void>        — copy files into <out>/modules/<id>/ (hub and satellite alike)
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { listBundles, bundleOfModule } from "./bundles.mjs";

const root = resolve(".");
const HUB = resolve("packages/hub");
const SHARED = resolve("packages/shared/src");
const flag = (name) => {
  const a = process.argv.find((x) => x === `--${name}` || x.startsWith(`--${name}=`));
  return a === undefined ? undefined : a.includes("=") ? a.slice(a.indexOf("=") + 1) : "";
};
const embedArg = flag("embed") ?? process.env.HUB_EMBED;
const satsArg = flag("sats") ?? process.env.HUB_SATS;
// an all-in-one build never lands in dist/ by accident (dist/ = the hub + separate satellites)
const out = flag("out") || process.env.HUB_OUT || (flag("embed") ? "dist-full" : "dist");
const watch = process.argv.includes("--watch");
const minify = process.env.HUB_MINIFY === "1";
const APP_DEFINE = flag("app") === undefined
  ? {}
  : {
      ...Object.fromEntries(
        ["", "window.", "document.", "globalThis.", "self."].flatMap((p) =>
          ["href", "origin", "host", "hostname", "pathname", "protocol"].map((k) => [`${p}location.${k}`, `__lhLocation.${k}`]),
        ),
      ),
      "window.top": "__lhTop", // a tab's page is the top frame of what it shows (the app's shell is above it)
      __LH_APP__: "true", // for the few places where a module must know it runs in the app (no Chrome profile there)
    };
const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const slash = (p) => p.replace(/\\/g, "/");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

// ---------- what goes where ----------

const bundles = listBundles();
const bundleIds = bundles.map((b) => b.id);
const bOf = bundleOfModule(bundles); // module id → bundle
const satMods = Object.keys(bOf);
/** "learning-jp" or a module id ("mazii") → bundle id */
const toBundles = (names, what) =>
  [...new Set(names.map((n) => (bundleIds.includes(n) ? n : bOf[n]?.id ?? (() => { throw new Error(`${what}: no satellite bundle or module "${n}"`); })())))];
const embedded = embedArg === "all" ? bundleIds : toBundles(list(embedArg), "HUB_EMBED");
const standalone = satsArg === "none" ? [] : satsArg ? toBundles(list(satsArg), "HUB_SATS") : bundleIds.filter((id) => !embedded.includes(id));
const embeddedMods = bundles.filter((b) => embedded.includes(b.id)).flatMap((b) => b.modules);

const hubOrder = [...readJson(`${HUB}/modules.json`).order.filter((id) => !satMods.includes(id)), ...embeddedMods];
const dirOf = (id) => (bOf[id] ? resolve(`${bOf[id].dir}/src/${id}`) : resolve(`${HUB}/src/modules/${id}`));
const selected = process.env.HUB_MODULES ? list(process.env.HUB_MODULES) : hubOrder;

/** { <module id>: <extension id> } of the satellite modules the hub talks to (built separately, fixed key); the
 *  modules of one bundle share its ID. */
const satIds = {};
for (const b of bundles.filter((x) => !embedded.includes(x.id))) {
  if (!b.extId) throw new Error(`${b.dir}/manifest.json has no "key" (fixed extension ID)`);
  for (const m of b.modules) satIds[m] = b.extId;
}

async function hooksOf(ids) {
  const hooks = {};
  for (const id of ids) {
    const f = `${dirOf(id)}/build.mjs`;
    if (existsSync(f)) hooks[id] = await import(pathToFileURL(f).href);
  }
  return hooks;
}

const common = {
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome116",
  charset: "utf8",
  legalComments: "eof",
  minify,
  logLevel: "info",
};

const stub = (id, kind) =>
  kind === "meta"
    ? `export default { id: ${JSON.stringify(id)}, title: ${JSON.stringify(id)}, description: "(not built)", stub: true, defaults: { enabled: false } };`
    : kind === "options"
      ? "export default null;"
      : "export default {};";

// ---------- hub ----------

/** core/registry.<kind>.js, generated: one import per hub module (stubs for the ones not selected). */
const hubRegistry = {
  name: "hub-registry",
  setup(b) {
    b.onResolve({ filter: /^\.\/registry\.(meta|background|content|offscreen|options)\.js$/ }, (args) => ({
      path: args.path.match(/registry\.(\w+)\.js$/)[1],
      namespace: "hub-registry",
    }));
    b.onResolve({ filter: /^hub-stub:/ }, (args) => ({ path: args.path.slice(9), namespace: "hub-stub" }));
    b.onLoad({ filter: /.*/, namespace: "hub-stub" }, ({ path }) => {
      const [id, kind] = path.split("/");
      return { contents: stub(id, kind), loader: "js" };
    });
    b.onLoad({ filter: /.*/, namespace: "hub-registry" }, ({ path: kind }) => {
      const src = (id) => (selected.includes(id) ? slash(`${dirOf(id)}/${kind}.js`) : `hub-stub:${id}/${kind}`);
      const v = (i) => `m${i}`;
      const imports = hubOrder.map((id, i) => `import ${v(i)} from ${JSON.stringify(src(id))};`);
      const obj = `{ ${hubOrder.map((id, i) => `${JSON.stringify(id)}: ${v(i)}`).join(", ")} }`;
      // Satellites built as separate extensions: the hub knows their meta (annotation layers, shortcuts, lookup
      // parts, defaults — no code) and the title / group / order of their options page (a link page in the hub).
      const seps = Object.keys(satIds);
      const sv = (i) => `s${i}`;
      const sepImports = (k) => seps.map((id, i) => `import ${sv(i)} from ${JSON.stringify(slash(`${dirOf(id)}/${k}.js`))};`);
      let contents;
      if (kind === "meta") {
        contents = [
          `import core from ${JSON.stringify(slash(`${HUB}/src/core/meta.js`))};`,
          ...imports,
          ...sepImports("meta"),
          // satellite: lives in a separate satellite (meta only here); optional: a satellite module built into this hub
          // (all-in-one) — it keeps its on/off switch like in its satellite
          `export const META = Object.fromEntries([core, ${[...hubOrder.map((id, i) => (embeddedMods.includes(id) ? `{ ...${v(i)}, optional: true }` : v(i))), ...seps.map((_, i) => `{ ...${sv(i)}, satellite: true }`)].join(", ")}].map((m) => [m.id, m]));`,
          `export const MODULE_IDS = ${JSON.stringify(hubOrder)};`,
        ].join("\n");
      } else if (kind === "options") {
        const opt = (i) => `(${sv(i)} ? { title: ${sv(i)}.title, group: ${sv(i)}.group, order: ${sv(i)}.order, enableHint: ${sv(i)}.enableHint, satellite: true } : null)`;
        contents = [
          ...imports,
          ...sepImports("options"),
          `export const OPTIONS = { ${[...hubOrder.map((id, i) => `${JSON.stringify(id)}: ${v(i)}`), ...seps.map((id, i) => `${JSON.stringify(id)}: ${opt(i)}`)].join(", ")} };`,
        ].join("\n");
      } else {
        contents = [...imports, `export const ${kind.toUpperCase()} = ${obj};`].join("\n");
      }
      return { contents, loader: "js", resolveDir: `${HUB}/src/core` };
    });
  },
};

async function buildHub() {
  const hooks = await hooksOf(selected);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const options = {
    ...common,
    entryPoints: {
      background: `${HUB}/src/core/background.js`,
      content: `${HUB}/src/core/content.js`,
      offscreen: `${HUB}/src/core/offscreen.js`,
      options: `${HUB}/src/core/options.js`,
    },
    outdir: out,
    define: { __LH_SATELLITES__: JSON.stringify(satIds), ...APP_DEFINE },
    plugins: [hubRegistry, ...Object.values(hooks).flatMap((h) => h.esbuildPlugins ?? [])],
  };
  if (watch) await (await context(options)).watch();
  else await build(options);

  const manifest = readJson(`${HUB}/manifest.json`);
  // an embedded satellite runs inside the hub: the hub needs its permissions too (e.g. mazii → cookies)
  for (const id of embedded) {
    const m = bundles.find((b) => b.id === id).manifest;
    manifest.permissions = [...new Set([...(manifest.permissions ?? []), ...(m.permissions ?? [])])];
    manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), ...(m.host_permissions ?? [])])];
  }
  // only the hub's own satellites may send it external messages (and no web page)
  if (Object.keys(satIds).length) manifest.externally_connectable = { ids: [...new Set(Object.values(satIds))] };
  writeFileSync(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  for (const f of ["offscreen.html", "options.html"]) copyFileSync(`${HUB}/src/core/${f}`, `${out}/${f}`);
  copyFileSync(`${SHARED}/options.css`, `${out}/options.css`);
  cpSync(`${HUB}/icons`, `${out}/icons`, { recursive: true });
  // each separate satellite's icon, for its row in Options › Module › Extension vệ tinh
  for (const id of Object.keys(satIds)) {
    const own = `${bOf[id].dir}/icons/active-48.png`;
    const icon = existsSync(own) ? own : `${HUB}/icons/active-48.png`;
    if (existsSync(icon)) {
      mkdirSync(`${out}/satellites`, { recursive: true });
      copyFileSync(icon, `${out}/satellites/${id}.png`);
    }
  }
  copyFileSync("THIRD_PARTY_NOTICES.md", `${out}/THIRD_PARTY_NOTICES.md`);
  for (const [id, h] of Object.entries(hooks)) {
    const outDir = resolve(`${out}/modules/${id}`);
    mkdirSync(outDir, { recursive: true });
    await h.assets?.({ outDir, root });
  }
  console.log(`${out}/ ready (${selected.join(", ")}${embedded.length ? `; embedded: ${embedded.join(", ")}` : ""}) → chrome://extensions → Load unpacked`);
}

// ---------- satellites ----------

const satOut = (id) => `${out}-sat-${id}`;

async function buildSatellite(id) {
  const bundle = bundles.find((b) => b.id === id);
  const mods = bundle.modules;
  const o = satOut(id);
  const hooks = await hooksOf(mods);
  rmSync(o, { recursive: true, force: true });
  mkdirSync(o, { recursive: true });
  /** lh:bundle/meta → [meta, …] in load order; lh:bundle/<kind> → { <module id>: <kind>.js export } (stub if absent) */
  const bundleFiles = {
    name: "sat-bundle",
    setup(b) {
      b.onResolve({ filter: /^lh:bundle\/\w+$/ }, (args) => ({ path: args.path.split("/")[1], namespace: "sat-bundle" }));
      b.onResolve({ filter: /^sat-stub:/ }, (args) => ({ path: args.path.slice(9), namespace: "sat-stub" }));
      b.onLoad({ filter: /.*/, namespace: "sat-stub" }, ({ path }) => ({ contents: stub(...path.split("/")), loader: "js" }));
      b.onLoad({ filter: /.*/, namespace: "sat-bundle" }, ({ path: kind }) => {
        const src = (m) => (existsSync(`${dirOf(m)}/${kind}.js`) ? slash(`${dirOf(m)}/${kind}.js`) : `sat-stub:${m}/${kind}`);
        const imports = mods.map((m, i) => `import m${i} from ${JSON.stringify(src(m))};`);
        const value = kind === "meta" ? `[${mods.map((_, i) => `m${i}`).join(", ")}]` : `{ ${mods.map((m, i) => `${JSON.stringify(m)}: m${i}`).join(", ")} }`;
        return { contents: [...imports, `export default ${value};`].join("\n"), loader: "js", resolveDir: SHARED };
      });
    },
  };
  const options = {
    ...common,
    entryPoints: {
      background: `${SHARED}/satellite/background.js`,
      content: `${SHARED}/satellite/content.js`,
      offscreen: `${SHARED}/satellite/offscreen.js`,
      options: `${SHARED}/satellite/options.js`,
    },
    outdir: o,
    define: { __LH_HUB_ID__: JSON.stringify(process.env.HUB_ID ?? ""), __LH_BUNDLE__: JSON.stringify(id) },
    plugins: [bundleFiles, ...Object.values(hooks).flatMap((h) => h.esbuildPlugins ?? [])],
  };
  if (watch) await (await context(options)).watch();
  else await build(options);

  copyFileSync(`${bundle.dir}/manifest.json`, `${o}/manifest.json`);
  for (const f of ["options.html", "offscreen.html"]) copyFileSync(`${SHARED}/satellite/${f}`, `${o}/${f}`);
  copyFileSync(`${SHARED}/options.css`, `${o}/options.css`);
  copyFileSync("THIRD_PARTY_NOTICES.md", `${o}/THIRD_PARTY_NOTICES.md`);
  cpSync(existsSync(`${bundle.dir}/icons`) ? `${bundle.dir}/icons` : `${HUB}/icons`, `${o}/icons`, { recursive: true });
  // same place as in the hub (modules/<module id>/), so the module's code finds its files in both builds
  for (const [m, h] of Object.entries(hooks)) {
    const outDir = resolve(`${o}/modules/${m}`);
    mkdirSync(outDir, { recursive: true });
    await h.assets?.({ outDir, root });
  }
  console.log(`${o}/ ready (satellite ${id}: ${mods.join(", ")}; extension id ${bundle.extId ?? "?"})`);
}

await buildHub();
for (const id of embedded) rmSync(satOut(id), { recursive: true, force: true });
for (const id of standalone) await buildSatellite(id);
