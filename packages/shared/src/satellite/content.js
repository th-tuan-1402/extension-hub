// Satellite content entry: starts the module's content.js with a remote ctx; follows its on/off switch
// (meta.defaults.enabled) live, like the hub does for in-process modules.
import meta from "lh:module/meta";
import module from "lh:module/content";
import { call, serve } from "../rpc.js";
import { createRemoteCtx } from "./ctx.js";

const KEY = `m:${meta.id}`;
const getSettings = async () => ({ ...meta.defaults, ...(await chrome.storage.sync.get(KEY))[KEY] });

if (!globalThis.__lensHubSat) {
  globalThis.__lensHubSat = true;
  main().catch((e) => console.debug(`[Lens Hub ${meta.id}]`, e));
}

async function main() {
  let settings = await getSettings();
  const tabHandlers = {};
  const eventSubs = {};
  const watchers = [];
  let running = false;

  serve("tab", (mod, method) => (mod === meta.id && running ? tabHandlers[method] : undefined));
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.hub !== "event" || !running) return false;
    for (const fn of eventSubs[msg.type] ?? []) Promise.resolve().then(() => fn(msg.payload)).catch(() => {});
    return false;
  });

  const start = async () => {
    if (running || settings.enabled === false) return;
    running = true;
    const ctx = createRemoteCtx({
      id: meta.id,
      meta,
      isTop: window === window.top,
      settings,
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
