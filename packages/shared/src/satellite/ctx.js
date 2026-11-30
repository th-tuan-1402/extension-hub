// Remote adapter, content side: the `ctx` a module's content.js gets when it runs inside a satellite
// (docs/MODULES.md › Content). Own things (settings, call, onMessage, events) use the satellite's runtime;
// the pig goes to the hub through the satellite's service worker. Menu, lookup, drop and shortcuts need
// protocol v1.1 (docs/adr/0001-satellite-extensions.md §4): here they warn once and do nothing.
import { INTERNAL } from "./runtime.js";

/**
 * @param {object} o
 * @param {string} o.id
 * @param {object} o.meta          the module's meta
 * @param {boolean} o.isTop
 * @param {object} o.settings      current settings (defaults merged)
 * @param {(mod, method, payload) => Promise} o.call       runtime message to the satellite's service worker
 * @param {(cb) => void} o.watchSettings                    cb(settings) on every change
 * @param {object} o.tabHandlers    method → fn table served for hub.sendTab
 * @param {object} o.eventSubs      type → [fn] table fed by local broadcasts
 */
export function createRemoteCtx({ id, meta, isTop, settings, call, watchSettings, tabHandlers, eventSubs, warn = console.warn }) {
  const warned = new Set();
  const later = (what) => () => {
    if (warned.has(what)) return;
    warned.add(what);
    warn(`[Lens Hub ${id}] ${what} is not available to a satellite yet (protocol v1)`);
  };
  let seq = 0;
  const inst = Math.random().toString(36).slice(2); // this content-script copy: a reloaded page starts seq again
  const ctx = {
    id,
    isTop,
    settings,
    core: {}, // the hub's core settings are not mirrored in v1
    meta: { [id]: meta },
    onSettings: (cb) =>
      watchSettings((s) => {
        ctx.settings = s;
        cb(s);
      }),
    call: (method, payload) => call(id, method, payload),
    callModule: (mod, method, payload) => call(mod, method, payload), // the service worker forwards other modules to the hub
    onMessage: (method, fn) => (tabHandlers[method] = fn),
    onEvent: (type, fn) => (eventSubs[type] ??= []).push(fn),
    // top frame only, like the hub's pig; `seq` lets the hub drop a reaction that arrives after a newer one
    pig: { react: (r) => (isTop ? call(INTERNAL, "pig", { r: r ?? null, seq: ++seq, inst }).catch(() => false) : undefined) },
    menu: { add: later("ctx.menu") },
    drop: { provide: later("ctx.drop") },
    lookup: { provide: later("ctx.lookup") },
    shortcuts: { on: later("ctx.shortcuts") },
  };
  return ctx;
}
