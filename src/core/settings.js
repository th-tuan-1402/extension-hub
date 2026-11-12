// Settings per module: chrome.storage.sync key `m:<id>`, merged over the module's meta defaults.
// Secrets (tokens, cookies, API keys): chrome.storage.local key `s:<id>` — never synced.
import { META } from "./registry.meta.js";

const skey = (id) => `m:${id}`;
const secretKey = (id) => `s:${id}`;

export const defaultsOf = (id) => META[id]?.defaults ?? {};

export async function getSettings(id) {
  const k = skey(id);
  const r = await chrome.storage.sync.get(k);
  return { ...defaultsOf(id), ...r[k] };
}

export async function getAllSettings() {
  const r = await chrome.storage.sync.get(null);
  const out = {};
  for (const id of Object.keys(META)) out[id] = { ...defaultsOf(id), ...r[skey(id)] };
  return out;
}

/** Saves only the keys that differ from the defaults, so new defaults reach old installs. */
export async function setSettings(id, patch) {
  const next = { ...(await getSettings(id)), ...patch };
  const defaults = defaultsOf(id);
  const diff = {};
  for (const [k, v] of Object.entries(next)) {
    if (JSON.stringify(v) !== JSON.stringify(defaults[k])) diff[k] = v;
  }
  await chrome.storage.sync.set({ [skey(id)]: diff });
  return next;
}

/** Calls cb(newSettings) whenever module `id`'s settings change (any context). */
export function onSettings(id, cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[skey(id)]) getSettings(id).then(cb);
  });
}

export async function getSecret(id) {
  const k = secretKey(id);
  return (await chrome.storage.local.get(k))[k] ?? {};
}

export async function setSecret(id, patch) {
  const next = { ...(await getSecret(id)), ...patch };
  await chrome.storage.local.set({ [secretKey(id)]: next });
  return next;
}
