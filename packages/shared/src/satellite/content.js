// Satellite content entry: starts each module's content.js of this bundle with its own remote ctx; follows each
// module's on/off switch (meta.defaults.enabled) live, like the hub does for in-process modules.
// `lh:bundle/*` = the bundle's modules (scripts/build.mjs): metas in load order, and { <id>: content export }.
import metas from "lh:bundle/meta";
import contents from "lh:bundle/content";
import { call, serve } from "../rpc.js";
import { createRemoteCtx } from "./ctx.js";
import { INTERNAL } from "./runtime.js";
import { claimInstance, watchOrphan } from "../inject.js";

const withContent = metas.filter((m) => contents[m.id] && Object.keys(contents[m.id]).length);
const NAME = metas.map((m) => m.id).join("+");

// One live copy per frame; a copy left by a previous version (orphan) is torn down when a new one starts.
const instance = withContent.length ? claimInstance(`__lensHubSat:${NAME}`) : null;
const runs = {}; // module id → { running, tabHandlers, ctx }

if (instance) {
  watchOrphan(instance);
  // __invoke / __declarations (protocol v1.1) answer even while a module is off: the hub then gets null, not an error
  serve("tab", (mod, method) => {
    if (!instance.alive()) return undefined;
    if (mod === INTERNAL && method === "__declarations") return () => declarations();
    const r = runs[mod];
    return r && (r.running || method.startsWith("__")) ? r.tabHandlers[method] : undefined;
  });
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.hub !== "event") return false;
    for (const r of Object.values(runs)) {
      if (!r.running) continue;
      for (const fn of r.eventSubs[msg.type] ?? []) Promise.resolve().then(() => fn(msg.payload)).catch(() => {});
    }
    return false;
  });
  // ctx.core: the hub's core settings (through the satellite's worker), read once; {} without a hub
  const core = call(INTERNAL, "core").catch(() => ({}));
  for (const meta of withContent) runModule(meta, contents[meta.id], core).catch((e) => console.debug(`[Lens Hub ${meta.id}]`, e));
}

/** Every module's declarations in this frame (the hub content script pulls them): [{ mod, kind, item }]. */
function declarations() {
  return Object.entries(runs).flatMap(([mod, r]) => (r.running ? (r.tabHandlers.__declarations?.() ?? []).map((d) => ({ ...d, mod })) : []));
}

async function runModule(meta, module, corePromise) {
  const KEY = `m:${meta.id}`;
  const getSettings = async () => ({ ...meta.defaults, ...(await chrome.storage.sync.get(KEY))[KEY] });
  let settings = await getSettings();
  const r = (runs[meta.id] = { running: false, tabHandlers: {}, eventSubs: {}, watchers: [] });

  instance.onTeardown(() => {
    r.running = false;
    try {
      module.destroy?.();
    } catch {
      /* best effort */
    }
  });

  const start = async () => {
    if (r.running || settings.enabled === false) return;
    r.running = true;
    const ctx = createRemoteCtx({
      id: meta.id,
      meta,
      isTop: window === window.top,
      settings,
      core: (await corePromise) ?? {},
      call,
      watchSettings: (cb) => r.watchers.push(cb),
      tabHandlers: r.tabHandlers,
      eventSubs: r.eventSubs,
    });
    try {
      await module.init?.(ctx);
    } catch (e) {
      console.warn(`[Lens Hub ${meta.id}]`, e);
    }
  };

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "sync" || !changes[KEY]) return;
    const was = r.running && settings.enabled !== false;
    settings = await getSettings();
    if (!was && settings.enabled !== false) return start();
    if (was && settings.enabled === false) {
      r.running = false;
      for (const k of Object.keys(r.tabHandlers)) delete r.tabHandlers[k];
      for (const k of Object.keys(r.eventSubs)) delete r.eventSubs[k];
      r.watchers.length = 0;
      // the hub still shows this module's declared items until its mirror says "off": they answer nothing meanwhile
      r.tabHandlers.__invoke = async () => null;
      r.tabHandlers.__declarations = () => [];
      try {
        module.destroy?.();
      } catch (e) {
        console.warn(`[Lens Hub ${meta.id}] destroy`, e);
      }
      return;
    }
    if (r.running) for (const cb of r.watchers) cb(settings);
  });

  await start();
}
