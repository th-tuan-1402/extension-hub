// E2E runner. Runs test/e2e/*.e2e.mjs + every module's e2e.mjs (packages/hub/src/modules/<id>/,
// packages/sat-<bundle>/src/<id>/).
//   node test/e2e/run.mjs                 all suites
//   node test/e2e/run.mjs mazii core      only these suites
//   node test/e2e/run.mjs --headed
//   node test/e2e/run.mjs --skip=satellite*   all suites but these (trailing * = prefix)
// Each suite: export default async function (h) — see harness.mjs. Build first (npm run build).
// A suite may export `harness` = options for createHarness (e.g. { hub: false } to load a satellite alone).
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHarness } from "./harness.mjs";
import { listBundles } from "../../scripts/bundles.mjs";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const only = args.filter((a) => !a.startsWith("--"));
// --skip=a,b,sat*  leave these suites out (a trailing * matches a prefix), e.g. the satellite suites on the full build
const skip = (args.find((a) => a.startsWith("--skip="))?.slice(7) ?? "").split(",").filter(Boolean);
const SUITE_MS = Number(process.env.E2E_SUITE_MS ?? 10 * 60000); // one suite's upper bound
const CLOSE_MS = 30000;
const withTimeout = (p, ms, msg) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => (t = setTimeout(() => rej(new Error(msg)), ms)))]).finally(() => clearTimeout(t));
};
const skipped = (name) => skip.some((s) => (s.endsWith("*") ? name.startsWith(s.slice(0, -1)) : name === s));

const suites = {};
for (const f of readdirSync("test/e2e").filter((f) => f.endsWith(".e2e.mjs")).sort((a, b) => (a === "core.e2e.mjs" ? -1 : b === "core.e2e.mjs" ? 1 : a.localeCompare(b))))
  suites[f.replace(/\.e2e\.mjs$/, "")] = resolve(`test/e2e/${f}`);
for (const id of readdirSync("packages/hub/src/modules")) {
  const f = resolve(`packages/hub/src/modules/${id}/e2e.mjs`);
  if (existsSync(f)) suites[id] = f;
}
for (const b of listBundles()) {
  for (const id of b.modules) {
    const f = resolve(`${b.dir}/src/${id}/e2e.mjs`);
    if (existsSync(f)) suites[id] = f;
  }
}

// Each suite gets a fresh browser profile (empty storage / IndexedDB), so suites can't leak data
// into each other (e.g. highlight records showing up in the store suite's counts).
const results = [];
for (const [name, file] of Object.entries(suites)) {
  if ((only.length && !only.includes(name)) || skipped(name)) continue;
  console.log(`\n== ${name}`);
  let mod;
  try {
    mod = await import(pathToFileURL(file).href);
  } catch (e) {
    console.log(`FAIL  ${name}: suite did not load  — ${e.message}`);
    results.push({ name, ok: false });
    continue;
  }
  let h;
  try {
    h = await createHarness({ headed, ...(mod.harness ?? {}) });
  } catch (e) {
    console.log(`FAIL  ${name}: harness did not start  — ${e.message.split("\n")[0]}`);
    results.push({ name, ok: false });
    continue;
  }
  try {
    await withTimeout(mod.default(h), SUITE_MS, `suite still running after ${SUITE_MS / 60000} min`);
  } catch (e) {
    h.check(`${name}: suite crashed`, false, e.stack?.split("\n").slice(0, 3).join(" | "));
  } finally {
    results.push(...h.results);
    // a page / browser that never closes must not hang the whole run (seen on CI after the notes suite)
    await withTimeout(h.close(), CLOSE_MS, "close timed out").catch((e) => console.log(`WARN  ${name}: ${e.message}`));
  }
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
