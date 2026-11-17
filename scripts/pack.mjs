// npm run pack [-- --upload]
// Release package: a minified build and lens-hub-v<version>.zip, manifest at the zip root
// (Load unpacked after unzipping, or upload to the Chrome Web Store). No .crx: Chrome on Windows refuses
// .crx files that do not come from the Web Store.
// Production never ships source maps: the build makes none, and the pack fails if a .map file or a
// sourceMappingURL comment shows up anyway (e.g. from a copied asset). Debug with the local dev build (dist/).
//
// Env: PACK_OUT=<folder>   where the build folder and the zip go (default: release/, gitignored).
//                          On this machine use a drive with room, e.g. PACK_OUT=F:/tmp/lens-hub.
// --upload                 also attach the zip to GitHub release v<version> (gh release upload --clobber).
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";

const { version } = JSON.parse(readFileSync("manifest.json", "utf8"));
const outRoot = resolve(process.env.PACK_OUT || "release");
const name = `lens-hub-v${version}`;
const dir = join(outRoot, name);
const zipPath = join(outRoot, `${name}.zip`);
mkdirSync(outRoot, { recursive: true });

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// 1. Minified build into its own folder (dist/ stays the readable dev build).
run(process.execPath, ["scripts/build.mjs"], { HUB_OUT: dir, HUB_MINIFY: "1", HUB_MODULES: "" });

// 2. Zip (deflate; stored when deflate does not help, e.g. the gzipped dictionary).
const files = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else files.push(p);
  }
};
walk(dir);
const leaks = files.filter(
  (f) => f.endsWith(".map") || (/\.(js|css|html)$/.test(f) && /[#@] sourceMappingURL=/.test(readFileSync(f, "utf8"))),
);
if (leaks.length) {
  console.error(`Source maps in the release build (not allowed):\n  ${leaks.map((f) => relative(dir, f)).join("\n  ")}`);
  process.exit(1);
}

const dosTime = (d) => ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xffff;
const dosDate = (d) => (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xffff;
const chunks = [];
const central = [];
let offset = 0;
let rawTotal = 0;
for (const f of files) {
  const data = readFileSync(f);
  const nameBuf = Buffer.from(relative(dir, f).split(sep).join("/"), "utf8");
  const deflated = deflateRawSync(data, { level: 9 });
  const stored = deflated.length >= data.length;
  const body = stored ? data : deflated;
  const crc = crc32(data);
  const mtime = statSync(f).mtime;
  const fields = (h, at) => {
    h.writeUInt16LE(20, at); // version needed
    h.writeUInt16LE(0x0800, at + 2); // UTF-8 names
    h.writeUInt16LE(stored ? 0 : 8, at + 4);
    h.writeUInt16LE(dosTime(mtime), at + 6);
    h.writeUInt16LE(dosDate(mtime), at + 8);
    h.writeUInt32LE(crc, at + 10);
    h.writeUInt32LE(body.length, at + 14);
    h.writeUInt32LE(data.length, at + 18);
    h.writeUInt16LE(nameBuf.length, at + 22);
  };
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  fields(local, 4);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4); // version made by
  fields(cen, 6);
  cen.writeUInt32LE(offset, 42);
  chunks.push(local, nameBuf, body);
  central.push(cen, nameBuf);
  offset += local.length + nameBuf.length + body.length;
  rawTotal += data.length;
}
const cenBuf = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cenBuf.length, 12);
end.writeUInt32LE(offset, 16);
writeFileSync(zipPath, Buffer.concat([...chunks, cenBuf, end]));

const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
console.log(`${name}: ${files.length} files, ${mb(rawTotal)} → ${zipPath} (${mb(statSync(zipPath).size)})`);

// 3. Optional: attach to the GitHub release of this version.
if (process.argv.includes("--upload")) run("gh", ["release", "upload", `v${version}`, zipPath, "--clobber"]);
