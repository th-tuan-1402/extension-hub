// Satellite content entry: starts the module's content.js with a remote ctx; follows its on/off switch
// (meta.defaults.enabled) live, like the hub does for in-process modules.
import meta from "lh:module/meta";
import module from "lh:module/content";
import { call, serve } from "../rpc.js";
import { createRemoteCtx } from "./ctx.js";
import { INTERNAL } from "./runtime.js";
import { claimInstance, watchOrphan } from "../inject.js";

const KEY = `m:${meta.id}`;
const getSettings = async () => ({ ...meta.defaults, ...(await chrome.storage.sync.get(KEY))[KEY] });

// One live copy per frame; a copy left by a previous version (orphan) is torn down when a new one starts.
const instance = claimInstance(`__lensHubSat:${meta.id}`);
if (instance) {
  watchOrphan(instance);
  main().catch((e) => console.debug(`[Lens Hub ${meta.id}]`, e));
}

async function main() {
  let settings = await getSettings();
  const tabHandlers = {};
  const eventSubs = {};
  const watchers = [];
  let running = false;

  instance.onTeardown(() => {
    running = false;
    try {
      module.destroy?.();
    } catch {
      /* best effort */
    }
  });
  // __invoke / __declarations (protocol v1.1) answer even while the module is off: the hub then gets null, not an error
  serve("tab", (mod, method) => (mod === meta.id && instance.alive() && (running || method.startsWith("__")) ? tabHandlers[method] : undefined));
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.hub !== "event" || !running) return false;
    for (const fn of eventSubs[msg.type] ?? []) Promise.resolve().then(() => fn(msg.payload)).catch(() => {});
    return false;
  });

  const start = async () => {
    if (running || settings.enabled === false) return;
    running = true;
    // ctx.core: the hub's core settings (through the satellite's worker); {} without a hub
    const core = await call(INTERNAL, "core").catch(() => ({}));
    const ctx = createRemoteCtx({
      id: meta.id,
      meta,
      isTop: window === window.top,
      settings,
      core: core ?? {},
      call,
      watchSettings: (cb) => watchers.push(cb),
      tabHandlers,
      eventSubs,
    });
    try {
      await module.init?.(ctx);
    } catch (e) {
      console.warn(`[Lens Hub ${meta.id}]`, e);
    }
  };

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== "sync" || !changes[KEY]) return;
    const was = running && settings.enabled !== false;
    settings = await getSettings();
    if (!was && settings.enabled !== false) return start();
    if (was && settings.enabled === false) {
      running = false;
      for (const k of Object.keys(tabHandlers)) delete tabHandlers[k];
      // the hub still shows this module's declared items until its mirror says "off": they answer nothing meanwhile
      tabHandlers.__invoke = async () => null;
      tabHandlers.__declarations = () => [];
      for (const k of Object.keys(eventSubs)) delete eventSubs[k];
      watchers.length = 0;
      try {
        module.destroy?.();
      } catch (e) {
        console.warn(`[Lens Hub ${meta.id}] destroy`, e);
      }
      return;
    }
    if (running) for (const cb of watchers) cb(settings);
  });

  await start();
}
