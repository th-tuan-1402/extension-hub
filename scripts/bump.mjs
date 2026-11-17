// npm run bump -- <major|minor|patch|X.Y.Z>
// Sets the same version in manifest.json, package.json and package-lock.json (rule: AGENTS.md › Version).
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const arg = process.argv[2] ?? "patch";
const read = (f) => JSON.parse(readFileSync(f, "utf8"));
const write = (f, j) => writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`);

const manifest = read("manifest.json");
const cur = manifest.version.split(".").map(Number);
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

manifest.version = next;
write("manifest.json", manifest);
const pkg = read("package.json");
pkg.version = next;
write("package.json", pkg);
if (existsSync("package-lock.json")) {
  const lock = read("package-lock.json");
  lock.version = next;
  if (lock.packages?.[""]) lock.packages[""].version = next;
  write("package-lock.json", lock);
}
console.log(`${cur.join(".")} → ${next}`);
