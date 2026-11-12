// Content bootstrap — runs in every frame (all_frames + match_origin_as_fallback).
// Builds one `ctx` per module and calls module.init(ctx). See docs/MODULES.md.
import { CONTENT } from "./registry.content.js";
import { getAllSettings, getSettings, setSettings, onSettings } from "./settings.js";
import { call, serve } from "./rpc.js";
import { createLookup } from "./lookup.js";
import { createFab } from "./fab.js";

if (!globalThis.__lensHub) {
  globalThis.__lensHub = true;
  main().catch((e) => console.debug("[Lens Hub] init", e));
}

async function main() {
  const all = await getAllSettings();
  const isTop = window === window.top;
  const tabHandlers = {}; // mod → method → fn

  const lookup = createLookup(all.core);
  const fab = isTop ? createFab(all.core) : null;

  serve("tab", (mod, method) => tabHandlers[mod]?.[method]);
  tabHandlers.core = { openPanel: () => fab?.open() };
  onSettings("core", (s) => {
    lookup.update(s);
    fab?.update(s);
  });

  fab?.add({
    module: "core",
    id: "lookup",
    label: "Tra từ (rê chuột / bôi đen)",
    type: "toggle",
    order: 10,
    get: async () => (await getSettings("core")).lookupEnabled,
    set: (on) => setSettings("core", { lookupEnabled: on }),
  });
  fab?.add({
    module: "core",
    id: "options",
    label: "Cài đặt",
    type: "action",
    order: 1000,
    run: () => call("core", "openOptions"),
  });

  for (const [id, mod] of Object.entries(CONTENT)) {
    const ctx = {
      id,
      isTop,
      settings: all[id],
      core: all.core,
      onSettings: (cb) =>
        onSettings(id, (s) => {
          ctx.settings = s;
          cb(s);
        }),
      call: (method, payload) => call(id, method, payload),
      callModule: call,
      onMessage: (method, fn) => ((tabHandlers[id] ??= {})[method] = fn),
      menu: { add: (item) => fab?.add({ ...item, module: id }) },
      lookup: { provide: (provider) => lookup.provide({ ...provider, module: id }) },
    };
    try {
      await mod.init?.(ctx);
    } catch (e) {
      console.warn(`[Lens Hub] ${id}`, e);
    }
  }
}
