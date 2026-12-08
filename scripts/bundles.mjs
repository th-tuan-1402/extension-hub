// Satellite bundles (docs/adr/0001-satellite-extensions.md › Multi-module satellites): one extension per
// packages/sat-<bundle>/, hosting one or more modules in packages/sat-<bundle>/src/<module id>/.
//   packages/sat-<bundle>/manifest.json   fixed `key` (extension ID), permissions = what its modules need
//   packages/sat-<bundle>/modules.json    optional { "order": [module ids] } (default: src/ folders with a meta.js, sorted)
// Used by scripts/build.mjs, pack.mjs, new-satellite.mjs and the E2E harness / runner. Paths are relative to the
// repository root (run from there).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extIdFromKey } from "../packages/shared/src/ext-id.mjs";

const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

/** [{ id, dir, modules: [module ids], manifest, extId }] for every packages/sat-<bundle>/. */
export function listBundles(root = ".") {
  const pk = `${root}/packages`;
  return readdirSync(pk, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith("sat-") && existsSync(`${pk}/${d.name}/manifest.json`))
    .map((d) => {
      const dir = `${pk}/${d.name}`;
      const found = existsSync(`${dir}/src`)
        ? readdirSync(`${dir}/src`, { withFileTypes: true })
            .filter((x) => x.isDirectory() && existsSync(`${dir}/src/${x.name}/meta.js`))
            .map((x) => x.name)
            .sort((a, b) => Number(a > b) - Number(a < b))
        : [];
      const order = existsSync(`${dir}/modules.json`) ? readJson(`${dir}/modules.json`).order ?? [] : [];
      const modules = [...order.filter((m) => found.includes(m)), ...found.filter((m) => !order.includes(m))];
      const manifest = readJson(`${dir}/manifest.json`);
      return { id: d.name.slice(4), dir, modules, manifest, extId: manifest.key ? extIdFromKey(manifest.key) : null };
    });
}

/** { <module id>: <bundle> } */
export const bundleOfModule = (bundles) => Object.fromEntries(bundles.flatMap((b) => b.modules.map((m) => [m, b])));
