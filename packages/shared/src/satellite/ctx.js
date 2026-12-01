// Remote adapter, content side: the `ctx` a module's content.js gets when it runs inside a satellite
// (docs/MODULES.md › Content, docs/adr/0001-satellite-extensions.md §4).
//   - own things (settings, call, onMessage, events) use the satellite's runtime;
//   - the hub's UI (menu, lookup popup, drop target, shortcuts, pig) is reached by DECLARATIONS: the item is sent to
//     the hub content script of the same tab and frame (push, and the hub pulls what it missed); its functions stay
//     here and run when the hub invokes them (invoke() below, through both service workers).
import { INTERNAL } from "./runtime.js";
import { fromNode, isViewTree } from "../viewtree.js";

/** DataTransfer types a drop provider is asked about (accepts() cannot cross extensions: it is sampled once). */
export const DROP_TYPES = ["Files", "text/uri-list", "text/html", "text/plain"];
const MAX_ACTIONS = 300;

/** data:…;base64,… → bytes (no fetch: the page's CSP may refuse data: URLs). */
export function bytesOf(dataUrl) {
  const s = String(dataUrl ?? "");
  const i = s.indexOf(",");
  const body = s.slice(i + 1);
  if (!/;base64$/i.test(s.slice(0, i))) return new TextEncoder().encode(decodeURIComponent(body));
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
  return out;
}

/**
 * @param {object} o
 * @param {string} o.id
 * @param {object} o.meta          the module's meta
 * @param {boolean} o.isTop
 * @param {object} o.settings      current settings (defaults merged)
 * @param {object} [o.core]        the hub's core settings (ctx.core), {} without a hub
 * @param {(mod, method, payload) => Promise} o.call       runtime message to the satellite's service worker
 * @param {(cb) => void} o.watchSettings                    cb(settings) on every change
 * @param {object} o.tabHandlers    method → fn table served for hub.sendTab
 * @param {object} o.eventSubs      type → [fn] table fed by local broadcasts
 */
export function createRemoteCtx({ id, meta, isTop, settings, core = {}, call, watchSettings, tabHandlers, eventSubs, warn = console.warn }) {
  const decl = { menu: new Map(), lookup: new Map(), drop: new Map(), shortcut: new Map() };
  const actions = new Map(); // id → fn (clicks inside lookup results)
  let actionSeq = 0;
  let seq = 0;
  const inst = Math.random().toString(36).slice(2); // this content-script copy: a reloaded page starts seq again

  const plain = {
    menu: (it) => ({ id: it.id, label: it.label, icon: it.icon, short: it.short, type: it.type, order: it.order }),
    lookup: (p) => ({ id: p.id, label: p.label, langs: p.langs, css: p.css }),
    drop: (p) => ({ id: p.id, label: p.label, types: DROP_TYPES.filter((t) => safe(() => p.accepts?.([t]))) }),
    shortcut: (s) => ({ id: s.id }),
  };
  const safe = (fn) => {
    try {
      return !!fn();
    } catch {
      return false;
    }
  };
  const declarations = () => Object.entries(decl).flatMap(([kind, m]) => [...m.values()].map((x) => ({ kind, item: plain[kind](x) })));
  function declare(kind, item) {
    if (!item?.id) throw new Error(`${kind} needs an id`);
    decl[kind].set(item.id, item);
    call(INTERNAL, "declare", { mod: id, decls: [{ kind, item: plain[kind](item) }] }).catch(() => {}); // the hub pulls it later otherwise
  }
  const onAction = (fn) => {
    const k = `a${++actionSeq}`;
    actions.set(k, fn);
    if (actions.size > MAX_ACTIONS) actions.delete(actions.keys().next().value);
    return k;
  };

  /** The hub calls a function of a declared item: { kind, id, op, arg }. */
  async function invoke({ kind, id: itemId, op, arg } = {}) {
    if (kind === "action") return actions.get(itemId)?.() ?? null;
    const it = decl[kind]?.get(itemId);
    if (!it) throw new Error(`${id}: no ${kind} ${itemId}`);
    if (kind === "menu") return op === "get" ? it.get?.() : op === "set" ? it.set?.(arg) : it.run?.();
    if (kind === "shortcut") return it.fn();
    if (kind === "lookup") {
      const r = await it.lookup(arg);
      if (r == null) return null;
      return isViewTree(r) ? r : fromNode(r, onAction);
    }
    if (kind === "drop") {
      const files = (arg?.files ?? []).map((f) => new File([bytesOf(f.dataUrl)], f.name, { type: f.type, lastModified: f.lastModified }));
      return it.drop({ ...arg, files });
    }
    throw new Error(`unknown ${kind}`);
  }
  tabHandlers.__invoke = invoke;
  tabHandlers.__declarations = () => declarations();

  const ctx = {
    id,
    isTop,
    settings,
    core,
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
    // the floating menu and the drop target live in the hub's top frame
    menu: { add: (item) => (isTop ? declare("menu", item) : undefined) },
    drop: { provide: (p) => (isTop ? declare("drop", p) : undefined) },
    lookup: { provide: (p) => declare("lookup", p) },
    shortcuts: { on: (sid, fn) => declare("shortcut", { id: sid, fn }) },
  };
  void warn;
  return ctx;
}
