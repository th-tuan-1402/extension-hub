// Satellite extensions of v0.17–v0.22 that no longer exist (docs/adr/0001-satellite-extensions.md › Bundles): their
// modules moved — furigana and review into Learning-JP, notes and imagelink back into the hub. Builds of that time
// may hold data the hub had handed them (§4c). They answer the hub's `hello` with the module's settings (a v1.1
// satellite sends them for the hub's mirror), which is all they can give back: secrets never leave an extension.
// { <module id>: <extension id of its retired satellite> }
export const RETIRED = {
  furigana: "adbphcfdkhamkhhgkjgeopedfjfcddnd",
  review: "ejmlhhldgnhfbnpmneahbdiaolbiionp",
  imagelink: "legcainfjgmaopmgijoglbbehpccenlo",
  notes: "fiebipajadapckipalcllikefaocjajb",
};
export const RETIRED_KEY = "core:retired"; // chrome.storage.local { <module id>: time its settings were taken back }

/** Settings as a retired satellite reported them (v1.1 hello: `settings` of its one module; v1.2: `modules`). */
export function settingsFrom(hello, mod) {
  const s = Array.isArray(hello?.modules) ? hello.modules.find((m) => m?.id === mod)?.settings : hello?.settings;
  return s && typeof s === "object" && !Array.isArray(s) ? s : null;
}

/** Only what differs from the defaults (the stored form of m:<id>). */
export function diffFrom(settings, defaults = {}) {
  const out = {};
  for (const [k, v] of Object.entries(settings ?? {})) if (JSON.stringify(v) !== JSON.stringify(defaults[k])) out[k] = v;
  return out;
}
