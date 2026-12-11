// Content bootstrap — runs in every frame (all_frames + match_origin_as_fallback).
// Builds one `ctx` per module and calls module.init(ctx). See docs/MODULES.md.
// Modules whose settings say `enabled: false` are not started; turning one on later starts it live,
// turning one off calls its optional `destroy()` and hides its menu items, providers and shortcuts.
import { CONTENT } from "./registry.content.js";
import { META } from "./registry.meta.js";
import { getAllSettings, getSettings, setSettings, onSettings } from "./settings.js";
import { call, serve } from "./rpc.js";
import { createLookup } from "./lookup.js";
import { createFab } from "./fab.js";
import { createShortcuts } from "./shortcuts.js";
import { createRemote } from "./remote.js";
import { ICONS } from "./icons.js";
import { claimInstance, removeStaleHosts, watchOrphan } from "../../../shared/src/inject.js";

let fabRef = null; // the floating button of this copy (top frame), for saveCatalog()
let catalogSaving = Promise.resolve();

// UI hosts of the hub that live as long as the page: a copy left by a previous version (extension reloaded or
// updated, script injected again into the open tab) must not stay next to ours — never two pigs.
const HOSTS = ["lens-hub-fab", "lens-hub-popup", "lens-hub-focus-pill", "lens-hub-focus-ruler", "lens-hub-vocab-panel", "lens-hub-board-strings"];

// One live copy per frame. The guard holds against double injection (manifest + executeScript) and lets a new
// version start when the old copy is an orphan (chrome.runtime.id gone).
const instance = claimInstance("__lensHub");
if (instance) {
  removeStaleHosts(HOSTS);
  watchOrphan(instance);
  main().catch((e) => console.debug("[Lens Hub] init", e));
}

async function main() {
  const all = await getAllSettings();
  const isTop = window === window.top;
  const tabHandlers = {}; // mod → method → fn
  const enabled = (id) => instance.alive() && (id === "core" || all[id]?.enabled !== false);

  const lookup = createLookup(all.core, enabled);
  const fab = isTop ? createFab(all.core, enabled) : null;
  fabRef = fab;
  // orphaned (extension reloaded / updated / removed): stop the modules, take our DOM out, ignore input
  instance.onTeardown(() => {
    lookup.update({ ...all.core, lookupEnabled: false, selectLookup: false });
    lookup.destroy();
    fab?.destroy();
  });
  const shortcuts = createShortcuts(META, all.core, enabled);
  shortcuts.on("core:lookupSelection", () => lookup.selection());
  shortcuts.on("core:lookupToggle", async () => setSettings("core", { lookupEnabled: !(await getSettings("core")).lookupEnabled }));

  serve("tab", (mod, method) => (enabled(mod) ? tabHandlers[mod]?.[method] : undefined));
  const eventSubs = {}; // type → [{ module, fn }]
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.hub !== "event") return false;
    for (const s of eventSubs[msg.type] ?? []) if (enabled(s.module)) Promise.resolve().then(() => s.fn(msg.payload)).catch(() => {});
    return false;
  });
  // Modules running in satellites declare menu items / lookup / drop providers / shortcuts from their own content
  // script (protocol v1.1, core/remote.js); their functions run there.
  const remote = createRemote({ fab, lookup, shortcuts, call });
  // pigReact: a satellite's ctx.pig.react, relayed by the hub service worker (core/satellites.js)
  tabHandlers.core = {
    openPanel: () => fab?.open(),
    pigReact: (r) => fab?.react(r ?? null),
    remoteDeclare: (p) => {
      const n = remote.declare(p);
      if (n) saveCatalog();
      return n;
    },
  };
  // a satellite module is on while its extension is installed, paired and switched on (core/settings.js mirror)
  for (const id of Object.keys(META)) if (META[id].satellite) onSettings(id, (s) => (all[id] = s));
  onSettings("core", (s) => {
    all.core = s;
    lookup.update(s);
    fab?.update(s);
    shortcuts.update(s);
  });

  fab?.add({
    module: "core",
    id: "lookup",
    label: "Tra từ",
    icon: ICONS.search,
    type: "toggle",
    order: 10,
    get: async () => (await getSettings("core")).lookupEnabled,
    set: (on) => setSettings("core", { lookupEnabled: on }),
  });
  fab?.add({ module: "core", id: "options", label: "Cài đặt", icon: ICONS.gear, type: "action", order: 1000, run: () => call("core", "openOptions") });

  const started = new Set();
  async function start(id) {
    if (started.has(id) || !enabled(id)) return;
    started.add(id);
    const ctx = {
      id,
      isTop,
      settings: all[id],
      core: all.core,
      meta: META, // every module's meta (read-only) — e.g. layers / parts other modules declare
      onSettings: (cb) =>
        onSettings(id, (s) => {
          ctx.settings = s;
          if (enabled(id)) cb(s);
        }),
      call: (method, payload) => call(id, method, payload),
      callModule: call,
      onMessage: (method, fn) => ((tabHandlers[id] ??= {})[method] = fn),
      menu: { add: (item) => fab?.add({ ...item, module: id }) },
      drop: { provide: (p) => fab?.dropProvide({ ...p, module: id }) }, // top frame only (the floating button)
      pig: { react: (r) => fab?.react(r) }, // top frame: pig pose + speech bubble; a no-op in other frames (docs/MODULES.md)
      lookup: { provide: (provider) => lookup.provide({ ...provider, module: id }) },
      shortcuts: { on: (sid, fn) => shortcuts.on(`${id}:${sid}`, fn) },
      onEvent: (type, fn) => (eventSubs[type] ??= []).push({ module: id, fn }),
    };
    try {
      await CONTENT[id].init?.(ctx);
    } catch (e) {
      console.warn(`[Lens Hub] ${id}`, e);
    }
    instance.onTeardown(() => CONTENT[id].destroy?.());
  }

  for (const id of Object.keys(CONTENT)) {
    onSettings(id, (s) => {
      const was = enabled(id);
      all[id] = s;
      if (!was && enabled(id)) start(id);
      if (was && !enabled(id)) {
        try {
          CONTENT[id].destroy?.();
        } catch (e) {
          console.warn(`[Lens Hub] destroy ${id}`, e);
        }
      }
    });
    await start(id);
  }

  saveCatalog();
  // what satellites' content scripts in this frame declared before this copy listened (later ones are pushed)
  if (await remote.pull()) saveCatalog();
}

/** Let the options page list the menu items modules registered (they exist only at runtime). */
function saveCatalog() {
  catalogSaving = catalogSaving.then(() => writeCatalog(fabRef)).catch(() => {});
}
async function writeCatalog(fab) {
  if (fab) {
    const KEY = "core:menuCatalog";
    const now = fab.catalog();
    const prev = (await chrome.storage.local.get(KEY))[KEY] ?? [];
    const merged = new Map(prev.map((i) => [`${i.module}:${i.id}`, i]));
    for (const i of now) merged.set(`${i.module}:${i.id}`, i);
    const next = [...merged.values()];
    if (JSON.stringify(next) !== JSON.stringify(prev)) await chrome.storage.local.set({ [KEY]: next });
  }
}
