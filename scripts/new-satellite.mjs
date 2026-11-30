// node scripts/new-satellite.mjs <id> [--perm a,b] [--hosts <pattern,…>] [--content top|all|none] [--name "…"]
// Creates packages/sat-<id>/{manifest.json,package.json} for a module folder already moved to packages/sat-<id>/src.
// The manifest gets a fresh RSA *public* key (fixed extension ID, docs/adr/0001-satellite-extensions.md); the private
// key is never written anywhere (unpacked / zip installs do not need it). Prints the module and extension IDs.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { extIdFromKey } from "../packages/shared/src/ext-id.mjs";

const [id, ...rest] = process.argv.slice(2);
const opt = (n) => {
  const i = rest.indexOf(`--${n}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
if (!id || !existsSync(`packages/sat-${id}/src/meta.js`)) {
  console.error("usage: node scripts/new-satellite.mjs <id> …   (packages/sat-<id>/src/meta.js must exist)");
  process.exit(1);
}
const dir = `packages/sat-${id}`;
// Chrome allows 132 characters: cut at a word, mark the cut
const short = (s) => (s.length <= 132 ? s : `${s.slice(0, 131).replace(/[\s,;:–—-]+\S*$/, "")}…`);
const meta = (await import(pathToFileURL(resolve(`${dir}/src/meta.js`)).href)).default;
const old = existsSync(`${dir}/manifest.json`) ? JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) : null;
const key = old?.key ?? generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
const perms = ["storage", ...(opt("perm")?.split(",").filter(Boolean) ?? [])];
if (meta.offscreenReasons?.length && !perms.includes("offscreen")) perms.push("offscreen");
const content = opt("content") ?? "top";
if (content !== "none" && !perms.includes("scripting")) perms.push("scripting"); // open tabs on install / update
const hosts = opt("hosts")?.split(",").filter(Boolean) ?? (content === "none" ? [] : ["<all_urls>"]);
const icons = { 16: "icons/active-16.png", 32: "icons/active-32.png", 48: "icons/active-48.png", 128: "icons/active-128.png" };
const manifest = {
  manifest_version: 3,
  name: opt("name") ?? `Lens Hub · ${meta.title}`,
  version: old?.version ?? "0.1.0",
  description: old?.description ?? short(`Phần mở rộng của Lens Hub: ${meta.description ?? meta.title}`),
  minimum_chrome_version: "116",
  key,
  permissions: perms,
  ...(hosts.length ? { host_permissions: hosts } : {}),
  background: { service_worker: "background.js" },
  options_page: "options.html",
  action: { default_title: `Lens Hub · ${meta.title} — cài đặt`, default_icon: { 16: icons[16], 32: icons[32], 48: icons[48] } },
  icons,
  ...(content === "none"
    ? {}
    : { content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"], run_at: "document_idle", all_frames: content === "all", ...(content === "all" ? { match_about_blank: true, match_origin_as_fallback: true } : {}) }] }),
};
writeFileSync(`${dir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
if (!existsSync(`${dir}/package.json`))
  writeFileSync(`${dir}/package.json`, `${JSON.stringify({ name: `@lens-hub/sat-${id}`, version: manifest.version, description: `Lens Hub satellite: ${meta.title}`, type: "module", private: true }, null, 2)}\n`);
console.log(`${id}: extension id ${extIdFromKey(key)}`);
