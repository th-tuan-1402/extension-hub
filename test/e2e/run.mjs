// E2E runner. Runs test/e2e/core.e2e.mjs + every src/modules/<id>/e2e.mjs.
//   node test/e2e/run.mjs                 all suites
//   node test/e2e/run.mjs mazii core      only these suites
//   node test/e2e/run.mjs --headed
// Each suite: export default async function (h) — see harness.mjs. Build first (npm run build).
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHarness } from "./harness.mjs";

const args = process.argv.slice(2);
const headed = args.includes("--headed");
const only = args.filter((a) => !a.startsWith("--"));

const suites = { core: resolve("test/e2e/core.e2e.mjs") };
for (const id of readdirSync("src/modules")) {
  const f = resolve(`src/modules/${id}/e2e.mjs`);
  if (existsSync(f)) suites[id] = f;
}

// Each suite gets a fresh browser profile (empty storage / IndexedDB), so suites can't leak data
// into each other (e.g. highlight records showing up in the store suite's counts).
const results = [];
for (const [name, file] of Object.entries(suites)) {
  if (only.length && !only.includes(name)) continue;
  console.log(`\n== ${name}`);
  const h = await createHarness({ headed });
  try {
    await (await import(pathToFileURL(file).href)).default(h);
  } catch (e) {
    h.check(`${name}: suite crashed`, false, e.stack?.split("\n").slice(0, 3).join(" | "));
  } finally {
    results.push(...h.results);
    await h.close();
  }
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
