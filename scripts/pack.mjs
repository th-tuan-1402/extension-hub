// npm run pack [-- --upload]
// Release packages: a minified build of the hub and of every satellite, one zip each, manifest at the zip root
// (Load unpacked after unzipping, or upload to the Chrome Web Store):
//   lens-hub-v<hub version>.zip, lens-hub-<id>-v<satellite version>.zip
// No .crx: Chrome on Windows refuses .crx files that do not come from the Web Store.
// Production never ships source maps: the build makes none, and the pack fails if a .map file or a
// sourceMappingURL comment shows up anyway (e.g. from a copied asset). Debug with the local dev build (dist/).
//
// Env: PACK_OUT=<folder>   where the build folders and the zips go (default: release/, gitignored).
//                          On this machine use a drive with room, e.g. PACK_OUT=F:/tmp/lens-hub.
// --upload                 also attach the zips to GitHub release v<hub version> (gh release upload --clobber).
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";
import { deflateRawSync, crc32 } from "node:zlib";

const { version } = JSON.parse(readFileSync("packages/hub/manifest.json", "utf8"));
const outRoot = resolve(process.env.PACK_OUT || "release");
const name = `lens-hub-v${version}`;
const dir = join(outRoot, name);
mkdirSync(outRoot, { recursive: true });

const run = (cmd, args, env = {}) => {
  const r = spawnSync(cmd, args, { stdio: "inherit", env: { ...process.env, ...env } });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

// 1. Minified build into its own folders (dist/ stays the readable dev build): <dir>/ and <dir>-sat-<bundle>/.
run(process.execPath, ["scripts/build.mjs"], { HUB_OUT: dir, HUB_MINIFY: "1", HUB_MODULES: "", HUB_EMBED: "", HUB_SATS: "", HUB_ID: "" });
const targets = [{ dir, zipPath: join(outRoot, `${name}.zip`) }];
for (const d of readdirSync("packages").filter((d) => d.startsWith("sat-"))) {
  const v = JSON.parse(readFileSync(`packages/${d}/manifest.json`, "utf8")).version;
  targets.push({ dir: `${dir}-${d}`, zipPath: join(outRoot, `lens-hub-${d.slice(4)}-v${v}.zip`) });
}
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;
for (const t of targets) zip(t.dir, t.zipPath);

// 3. Optional: attach to the GitHub release of the hub version.
if (process.argv.includes("--upload")) run("gh", ["release", "upload", `v${version}`, ...targets.map((t) => t.zipPath), "--clobber"]);

// 2. Zip (deflate; stored when deflate does not help, e.g. the gzipped dictionary).
function zip(dir, zipPath) {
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

  console.log(`${relative(outRoot, dir)}: ${files.length} files, ${mb(rawTotal)} → ${zipPath} (${mb(statSync(zipPath).size)})`);
}
