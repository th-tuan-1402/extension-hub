// npm run bump -- <major|minor|patch|X.Y.Z> [--pkg hub|sat-<bundle>|shared|app]   (default --pkg hub)
// Sets one version in the package's manifest.json (extensions), package.json and its package-lock.json entry.
// The hub's version is also the repository's (root package.json / lock root), as before the monorepo.
// Rule: AGENTS.md › Version. Several packages changed in one commit → run once per package.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const args = process.argv.slice(2);
const pkgAt = args.indexOf("--pkg");
const pkg = pkgAt >= 0 ? args[pkgAt + 1] : "hub";
const arg = args.filter((a, i) => !a.startsWith("--") && !(pkgAt >= 0 && i === pkgAt + 1))[0] ?? "patch";
const dir = `packages/${pkg}`;
if (!existsSync(`${dir}/package.json`)) {
  console.error(`No package ${dir} — use --pkg hub | sat-<bundle> | shared | app`);
  process.exit(1);
}
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const write = (f, j) => writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`);

const hasManifest = existsSync(`${dir}/manifest.json`);
const current = (hasManifest ? read(`${dir}/manifest.json`) : read(`${dir}/package.json`)).version;
const cur = current.split(".").map(Number);
while (cur.length < 3) cur.push(0);
let next;
if (/^\d+\.\d+\.\d+$/.test(arg)) next = arg;
else if (arg === "major") next = `${cur[0] + 1}.0.0`;
else if (arg === "minor") next = `${cur[0]}.${cur[1] + 1}.0`;
else if (arg === "patch") next = `${cur[0]}.${cur[1]}.${cur[2] + 1}`;
else {
  console.error(`Unknown level "${arg}" — use major | minor | patch | X.Y.Z`);
  process.exit(1);
}

const set = (f) => {
  const j = read(f);
  j.version = next;
  write(f, j);
};
if (hasManifest) set(`${dir}/manifest.json`);
set(`${dir}/package.json`);
if (pkg === "hub") set("package.json");
if (existsSync("package-lock.json")) {
  const lock = read("package-lock.json");
  if (lock.packages?.[dir]) lock.packages[dir].version = next;
  if (pkg === "hub") {
    lock.version = next;
    if (lock.packages?.[""]) lock.packages[""].version = next;
  }
  write("package-lock.json", lock);
}
console.log(`${pkg}: ${cur.join(".")} → ${next}`);
