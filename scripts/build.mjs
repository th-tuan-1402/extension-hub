// Builds the hub (packages/hub) and every satellite (packages/sat-<id>) — docs/adr/0001-satellite-extensions.md.
//   dist/                  the hub          → chrome://extensions → Load unpacked
//   dist-sat-<id>/         one satellite    → Load unpacked as well (optional)
//
// Env:
//   HUB_OUT=dist-ipa              hub output folder (default: dist); satellites go to <HUB_OUT>-sat-<id>
//   HUB_MODULES=furigana,ipa      build only these hub modules; the others become empty stubs,
//                                 so unfinished code in another module can't break your build
//   HUB_EMBED=aibridge | all      build these satellites INTO the hub ("full" build); their satellite
//                                 folder is removed so the module never runs twice
//   HUB_SATS=aibridge | none      which satellites to build as extensions (default: every one not embedded)
//   HUB_ID=<extension id>         pre-pair the satellites with this hub (no pairing click needed)
//   HUB_MINIFY=1                  minify, no source maps (release build, used by scripts/pack.mjs)
//
// CLI flags (win over the env; work in npm scripts on Windows, where an env prefix does not):
//   --embed=<list|all>   = HUB_EMBED; with --embed and no --out / HUB_OUT the hub goes to dist-full/, never dist/
//   --sats=<list|none>   = HUB_SATS
//   --out=<folder>       = HUB_OUT
//   --watch              rebuild on change
//   npm run build:full / watch:full  →  node scripts/build.mjs --embed=all [--watch]  →  dist-full/ (all-in-one)
//
// Per-module hook: <module folder>/build.mjs may export
//   esbuildPlugins: Plugin[]                       — added to the esbuild run of its extension
//   assets({ outDir, root }): Promise<void>        — copy files into <out>/modules/<id>/ (hub and satellite alike)
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync, copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { extIdFromKey } from "../packages/shared/src/ext-id.mjs";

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
const list = (v) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const slash = (p) => p.replace(/\\/g, "/");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

// ---------- what goes where ----------

const satellites = readdirSync("packages", { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith("sat-"))
  .map((d) => d.name.slice(4));
const embedded = embedArg === "all" ? satellites : list(embedArg);
for (const id of embedded) if (!satellites.includes(id)) throw new Error(`HUB_EMBED: no satellite packages/sat-${id}`);
const standalone = satsArg === "none" ? [] : satsArg ? list(satsArg) : satellites.filter((id) => !embedded.includes(id));

const hubOrder = [...readJson(`${HUB}/modules.json`).order.filter((id) => !satellites.includes(id)), ...embedded];
const dirOf = (id) => (satellites.includes(id) ? resolve(`packages/sat-${id}/src`) : resolve(`${HUB}/src/modules/${id}`));
const selected = process.env.HUB_MODULES ? list(process.env.HUB_MODULES) : hubOrder;

/** { <module id>: <extension id> } of the satellites the hub talks to (built separately, fixed key). */
const satIds = {};
for (const id of satellites.filter((s) => !embedded.includes(s))) {
  const key = readJson(`packages/sat-${id}/manifest.json`).key;
  if (!key) throw new Error(`packages/sat-${id}/manifest.json has no "key" (fixed extension ID)`);
  satIds[id] = extIdFromKey(key);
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
    ? `export default { id: ${JSON.stringify(id)}, title: ${JSON.stringify(id)}, description: "(not built)", defaults: { enabled: false } };`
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
          `export const META = Object.fromEntries([core, ${[...hubOrder.map((_, i) => v(i)), ...seps.map((_, i) => `{ ...${sv(i)}, satellite: true }`)].join(", ")}].map((m) => [m.id, m]));`,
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
    define: { __LH_SATELLITES__: JSON.stringify(satIds) },
    plugins: [hubRegistry, ...Object.values(hooks).flatMap((h) => h.esbuildPlugins ?? [])],
  };
  if (watch) await (await context(options)).watch();
  else await build(options);

  const manifest = readJson(`${HUB}/manifest.json`);
  // an embedded satellite runs inside the hub: the hub needs its permissions too (e.g. mazii → cookies)
  for (const id of embedded) {
    const m = readJson(`packages/sat-${id}/manifest.json`);
    manifest.permissions = [...new Set([...(manifest.permissions ?? []), ...(m.permissions ?? [])])];
    manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), ...(m.host_permissions ?? [])])];
  }
  // only the hub's own satellites may send it external messages (and no web page)
  if (Object.keys(satIds).length) manifest.externally_connectable = { ids: Object.values(satIds) };
  writeFileSync(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  for (const f of ["offscreen.html", "options.html"]) copyFileSync(`${HUB}/src/core/${f}`, `${out}/${f}`);
  copyFileSync(`${SHARED}/options.css`, `${out}/options.css`);
  cpSync(`${HUB}/icons`, `${out}/icons`, { recursive: true });
  // each separate satellite's icon, for its row in Options › Module › Extension vệ tinh
  for (const id of Object.keys(satIds)) {
    const own = `packages/sat-${id}/icons/active-48.png`;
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
  const dir = dirOf(id);
  const o = satOut(id);
  const hooks = await hooksOf([id]);
  rmSync(o, { recursive: true, force: true });
  mkdirSync(o, { recursive: true });
  const moduleFiles = {
    name: "sat-module",
    setup(b) {
      b.onResolve({ filter: /^lh:module\/\w+$/ }, (args) => {
        const kind = args.path.split("/")[1];
        const f = `${dir}/${kind}.js`;
        return existsSync(f) ? { path: f } : { path: `${id}/${kind}`, namespace: "sat-stub" };
      });
      b.onLoad({ filter: /.*/, namespace: "sat-stub" }, ({ path }) => ({ contents: stub(...path.split("/")), loader: "js" }));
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
    define: { __LH_HUB_ID__: JSON.stringify(process.env.HUB_ID ?? "") },
    plugins: [moduleFiles, ...Object.values(hooks).flatMap((h) => h.esbuildPlugins ?? [])],
  };
  if (watch) await (await context(options)).watch();
  else await build(options);

  copyFileSync(`packages/sat-${id}/manifest.json`, `${o}/manifest.json`);
  for (const f of ["options.html", "offscreen.html"]) copyFileSync(`${SHARED}/satellite/${f}`, `${o}/${f}`);
  copyFileSync(`${SHARED}/options.css`, `${o}/options.css`);
  copyFileSync("THIRD_PARTY_NOTICES.md", `${o}/THIRD_PARTY_NOTICES.md`);
  cpSync(existsSync(`packages/sat-${id}/icons`) ? `packages/sat-${id}/icons` : `${HUB}/icons`, `${o}/icons`, { recursive: true });
  // same place as in the hub (modules/<id>/), so the module's code finds its files in both builds
  for (const h of Object.values(hooks)) {
    const outDir = resolve(`${o}/modules/${id}`);
    mkdirSync(outDir, { recursive: true });
    await h.assets?.({ outDir, root });
  }
  console.log(`${o}/ ready (satellite ${id}, extension id ${satIds[id] ?? "?"})`);
}

await buildHub();
for (const id of embedded) rmSync(satOut(id), { recursive: true, force: true });
for (const id of standalone) await buildSatellite(id);
