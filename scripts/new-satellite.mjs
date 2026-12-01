// node scripts/new-satellite.mjs <bundle> [--name "Lens Hub · …"] [--description "…"] [--perm a,b] [--hosts <pattern,…>]
//                                [--content top|all|none]
// Writes packages/sat-<bundle>/{manifest.json,package.json} for the module folders already in
// packages/sat-<bundle>/src/<module id>/ (one or more; order: packages/sat-<bundle>/modules.json, else by name).
// Kept from an existing manifest: key, version, name, description (pass --name / --description to change them).
// A new bundle gets a fresh RSA *public* key (fixed extension ID, docs/adr/0001-satellite-extensions.md); the private
// key is never written anywhere (unpacked / zip installs do not need it). Permissions: storage, `offscreen` when a
// module has offscreen work, `scripting` when there is a content script (open tabs on install), plus --perm.
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { extIdFromKey } from "../packages/shared/src/ext-id.mjs";
import { listBundles } from "./bundles.mjs";

const [id, ...rest] = process.argv.slice(2);
const opt = (n) => {
  const i = rest.indexOf(`--${n}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
const dir = `packages/sat-${id}`;
const old = existsSync(`${dir}/manifest.json`) ? JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) : null;
if (!old) writeFileSync(`${dir}/manifest.json`, "{}\n"); // so listBundles sees the folder
const bundle = id && listBundles().find((b) => b.id === id);
if (!bundle?.modules.length) {
  console.error("usage: node scripts/new-satellite.mjs <bundle> …   (packages/sat-<bundle>/src/<module>/meta.js must exist)");
  process.exit(1);
}
const metas = [];
for (const m of bundle.modules) metas.push((await import(pathToFileURL(resolve(`${dir}/src/${m}/meta.js`)).href)).default);
// Chrome allows 132 characters: cut at a word, mark the cut
const short = (s) => (s.length <= 132 ? s : `${s.slice(0, 131).replace(/[\s,;:–—-]+\S*$/, "")}…`);
const key = old?.key ?? generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
const perms = ["storage", ...(opt("perm")?.split(",").filter(Boolean) ?? [])];
if (metas.some((m) => m.offscreenReasons?.length) && !perms.includes("offscreen")) perms.push("offscreen");
const content = opt("content") ?? "top";
if (content !== "none" && !perms.includes("scripting")) perms.push("scripting"); // open tabs on install / update
const hosts = opt("hosts")?.split(",").filter(Boolean) ?? (content === "none" ? [] : ["<all_urls>"]);
const icons = { 16: "icons/active-16.png", 32: "icons/active-32.png", 48: "icons/active-48.png", 128: "icons/active-128.png" };
const name = opt("name") ?? old?.name ?? `Lens Hub · ${metas.map((m) => m.title).join(", ")}`;
const manifest = {
  manifest_version: 3,
  name,
  version: old?.version ?? "0.1.0",
  description: opt("description") ?? old?.description ?? short(`Phần mở rộng của Lens Hub: ${metas.map((m) => m.title).join(", ")}.`),
  minimum_chrome_version: "116",
  key,
  permissions: perms,
  ...(hosts.length ? { host_permissions: hosts } : {}),
  background: { service_worker: "background.js" },
  options_page: "options.html",
  action: { default_title: `${name} — cài đặt`, default_icon: { 16: icons[16], 32: icons[32], 48: icons[48] } },
  icons,
  ...(content === "none"
    ? {}
    : { content_scripts: [{ matches: ["<all_urls>"], js: ["content.js"], run_at: "document_idle", all_frames: content === "all", ...(content === "all" ? { match_about_blank: true, match_origin_as_fallback: true } : {}) }] }),
};
writeFileSync(`${dir}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
const pkg = existsSync(`${dir}/package.json`) ? JSON.parse(readFileSync(`${dir}/package.json`, "utf8")) : {};
writeFileSync(
  `${dir}/package.json`,
  `${JSON.stringify({ ...pkg, name: `@lens-hub/sat-${id}`, version: manifest.version, description: `Lens Hub satellite: ${name.replace(/^Lens Hub · /, "")} (${bundle.modules.join(", ")})`, type: "module", private: true }, null, 2)}\n`,
);
console.log(`${id}: extension id ${extIdFromKey(key)} — modules ${bundle.modules.join(", ")}`);
