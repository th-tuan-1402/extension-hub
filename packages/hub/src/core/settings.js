// Settings per module: chrome.storage.sync key `m:<id>`, merged over the module's meta defaults.
// Secrets (tokens, cookies, API keys): chrome.storage.local key `s:<id>` — never synced.
//
// Modules that run as separate satellite extensions (META[id].satellite, docs/adr/0001-satellite-extensions.md) keep
// their settings in the satellite. The hub sees a mirror: the settings the satellite sent with its last hello, kept
// in chrome.storage.local `core:satellites` by core/satellites.js. Such a module is `enabled` only while its satellite
// is installed, paired and switched on; writes go to the satellite (setSatelliteWriter).
import { META } from "./registry.meta.js";

const skey = (id) => `m:${id}`;
const secretKey = (id) => `s:${id}`;
export const SAT_REGISTRY = "core:satellites";

export const defaultsOf = (id) => META[id]?.defaults ?? {};
export const isSatellite = (id) => !!META[id]?.satellite;
/** A module built into the hub is always on: no switch, and an `enabled: false` saved by an older version is ignored.
 *  (Not for core, satellite modules, or modules left out of this build — stubs, which stay off.) */
export const isBuiltIn = (id) => id !== "core" && !!META[id] && !META[id].satellite && !META[id].optional && !META[id].stub;
/** A module with an on/off switch: one of a satellite, also when built into the hub (all-in-one build). */
export const isOptional = (id) => !!(META[id]?.satellite || META[id]?.optional);
const own = (id, stored) => ({ ...defaultsOf(id), ...stored, ...(isBuiltIn(id) ? { enabled: true } : {}) });

async function satEntries() {
  return Object.values((await chrome.storage.local.get(SAT_REGISTRY))[SAT_REGISTRY] ?? {});
}
/** Settings of a module that lives in a satellite, as last reported by it (enabled = reachable and on). */
export function mirrorOf(id, entries) {
  // an extension entry hosts one or more modules (core/satellites.js); older entries held one module at the top level
  const e = entries.find((x) => x?.modules?.[id] || x?.mods?.includes(id)) ?? entries.find((x) => x?.id === id && !x.modules);
  const raw = (e?.modules ? e.modules[id]?.settings : e?.settings) ?? {};
  const s = { ...defaultsOf(id), ...raw };
  s.enabled = !!(e?.installed && e?.paired) && raw.enabled !== false;
  return s;
}

export async function getSettings(id) {
  if (isSatellite(id)) return mirrorOf(id, await satEntries());
  const k = skey(id);
  const r = await chrome.storage.sync.get(k);
  return own(id, r[k]);
}

export async function getAllSettings() {
  const [r, entries] = await Promise.all([chrome.storage.sync.get(null), satEntries()]);
  const out = {};
  for (const id of Object.keys(META)) out[id] = isSatellite(id) ? mirrorOf(id, entries) : own(id, r[skey(id)]);
  return out;
}

// Where a satellite module's settings are written: the hub's service worker registers a direct writer; every other
// hub context (content, options) asks the service worker.
let satWriter = (id, patch) =>
  chrome.runtime.sendMessage({ hub: "call", mod: "core", method: "satSettings", payload: { mod: id, patch } }).then((res) => {
    if (res?.error) throw new Error(res.error);
    return res?.result;
  });
export const setSatelliteWriter = (fn) => (satWriter = fn);

/** Saves only the keys that differ from the defaults, so new defaults reach old installs. */
export async function setSettings(id, patch) {
  if (isSatellite(id)) return satWriter(id, patch);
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
    if (isSatellite(id) ? area === "local" && changes[SAT_REGISTRY] : area === "sync" && changes[skey(id)]) {
      if (!isSatellite(id)) return getSettings(id).then(cb);
      // the registry also changes when another satellite says hello: only report a real change
      const was = JSON.stringify(mirrorOf(id, Object.values(changes[SAT_REGISTRY].oldValue ?? {})));
      const now = mirrorOf(id, Object.values(changes[SAT_REGISTRY].newValue ?? {}));
      if (JSON.stringify(now) !== was) cb(now);
    }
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
