// Remote adapter, service-worker side: runs ONE module as its own extension (a satellite) and gives it the
// same `hub` object an in-process module gets (docs/MODULES.md › Background), backed by
//   - the satellite's own chrome.storage / tabs / runtime for everything that belongs to it, and
//   - external messages to the paired Lens Hub for the rest (other modules, pig, broadcasts to hub pages).
// See docs/adr/0001-satellite-extensions.md. `chrome` is injected (fake in unit tests).
import { PROTOCOL, PeerError, plain, sendExternal, serveExternal } from "../protocol.js";

export const HUB_KEY = "sat:hub"; //            chrome.storage.local: the paired hub's extension ID
export const PENDING_KEY = "sat:pendingHub"; // a hub that said hello and waits for the user's OK
export const NO_AUTO_KEY = "sat:noAuto"; //     set by "Hủy ghép nối": the next hub needs the user's OK again
export const INTERNAL = "__sat"; //             module name of the runtime's own handlers (content / options → SW)

/**
 * @param {object} o
 * @param {object} o.chrome        extension API (global chrome in the real thing)
 * @param {object} o.meta          the module's meta.js
 * @param {object} o.module        the module's background.js export ({ init?, handlers })
 * @param {object} [o.offscreen]   offscreen caller (method, payload) => Promise (only when the module has offscreen work)
 * @param {string} [o.hubId]       hub ID fixed at build time (HUB_ID): paired without asking
 * @param {number} [o.timeoutMs]
 * @param {(hubId) => void} [o.onPaired]   called when a hub becomes the paired one (e.g. inject content scripts)
 */
/** Page the toolbar icon opens: meta.actionPage, or null = the options page (always while another hub waits). */
export const actionTarget = (meta, { paired, pending } = {}) => (meta?.actionPage && !(pending && pending !== paired) ? meta.actionPage : null);

export function createSatellite({ chrome, meta, module, offscreen, hubId = "", timeoutMs, onPaired }) {
  const id = meta.id;
  const skey = `m:${id}`;
  const secretKey = `s:${id}`;
  const version = chrome.runtime.getManifest?.().version ?? "0";
  const handlers = module?.handlers ?? {};
  let paired = hubId || null; // filled from storage by ready
  let pending = null;
  let noAuto = false;

  /** "!" on the toolbar icon while a different hub waits for the user's OK. */
  const badge = () => {
    const on = !!pending && pending !== paired;
    try {
      chrome.action?.setBadgeText?.({ text: on ? "!" : "" })?.catch?.(() => {});
      if (on) chrome.action?.setBadgeBackgroundColor?.({ color: "#d93025" })?.catch?.(() => {});
    } catch {
      /* no action API */
    }
  };

  const ready = chrome.storage.local.get([HUB_KEY, PENDING_KEY, NO_AUTO_KEY]).then((r) => {
    paired = hubId || r[HUB_KEY] || null;
    pending = r[PENDING_KEY] || null;
    noAuto = !!r[NO_AUTO_KEY];
    badge();
  });

  const toHub = async (msg, opts) => {
    await ready;
    if (!paired) throw new PeerError("no-peer", "Lens Hub chưa được ghép nối với extension này");
    return sendExternal(chrome, paired, msg, { timeoutMs, ...opts });
  };

  // ---------- settings / secrets of this module, in the satellite's own storage ----------

  async function getSettings() {
    return { ...meta.defaults, ...(await chrome.storage.sync.get(skey))[skey] };
  }
  async function setSettings(patch) {
    const next = { ...(await getSettings()), ...patch };
    const diff = {};
    for (const [k, v] of Object.entries(next)) if (JSON.stringify(v) !== JSON.stringify(meta.defaults?.[k])) diff[k] = v;
    await chrome.storage.sync.set({ [skey]: diff });
    return next;
  }
  const getSecret = async () => (await chrome.storage.local.get(secretKey))[secretKey] ?? {};
  async function setSecret(patch) {
    const next = { ...(await getSecret()), ...patch };
    await chrome.storage.local.set({ [secretKey]: next });
    return next;
  }

  /** Event to the satellite's own pages and content scripts (same envelope as the hub's). */
  async function localBroadcast(type, payload) {
    const msg = { hub: "event", type, payload };
    chrome.runtime.sendMessage(msg)?.catch?.(() => {});
    for (const t of await chrome.tabs.query({})) chrome.tabs.sendMessage(t.id, msg)?.catch?.(() => {});
  }

  // ---------- the `hub` object handed to the module ----------

  const hub = {
    id,
    offscreen: (method, payload) => (offscreen ? offscreen(method, payload) : Promise.reject(new Error(`${id}: no offscreen document`))),
    callModule: async (mod, method, payload) => {
      if (mod === id) {
        const fn = handlers[method];
        if (!fn) throw new Error(`no handler ${mod}.${method}`);
        return fn(payload, {});
      }
      return toHub({ t: "call", mod, method, payload });
    },
    getSettings,
    setSettings,
    getSecret,
    setSecret,
    sendTab: (tabId, method, payload, frameId) =>
      chrome.tabs.sendMessage(tabId, { hub: "tab", mod: id, method, payload }, frameId == null ? {} : { frameId }).then((r) => r?.result),
    broadcast: async (type, payload) => {
      await localBroadcast(type, payload);
      toHub({ t: "broadcast", type, payload }).catch(() => {}); // no hub: local only
    },
    injectContent: (tabId) =>
      chrome.scripting?.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {}) ?? Promise.resolve(),
  };

  // ---------- pairing ----------

  // the hub keeps a mirror of the settings (enabled switch, options its own code reads): sent with every hello
  // capabilities.content: this satellite has a content script (the hub asks it for menu / lookup / drop / shortcut
  // declarations, protocol v1.1)
  const cs = chrome.runtime.getManifest?.().content_scripts ?? [];
  const hasContent = !!cs.length;
  const allFrames = cs.some((c) => c.all_frames); // otherwise its content script (and its declarations) are top-frame only
  const hello = async () => ({
    role: "satellite",
    protocol: PROTOCOL,
    version,
    meta: plain(meta),
    settings: await getSettings(),
    capabilities: { subscribe: meta.subscribe ?? [], content: hasContent, allFrames },
  });

  async function sayHello() {
    try {
      return await toHub({ t: "hello", ...(await hello()) });
    } catch {
      return null; // no hub, or not reachable: the module still runs on its own
    }
  }

  /** Make `hub` the paired one. `paired` is set before any await, so two hellos racing cannot both win. */
  async function pairWith(hub) {
    paired = hub;
    if (pending === hub) pending = null;
    noAuto = false;
    badge();
    await chrome.storage.local.set({ [HUB_KEY]: hub });
    await chrome.storage.local.remove([PENDING_KEY, NO_AUTO_KEY]);
    try {
      onPaired?.(hub);
    } catch {
      /* best effort */
    }
  }

  async function accept(hub) {
    if (!hub) throw new Error("không có Lens Hub nào đang chờ ghép nối");
    await pairWith(hub);
    return sayHello();
  }

  // ---------- handlers for the satellite's own content scripts / options page ----------

  /** Pairing changes only from the satellite's own extension pages (its options page, even when shown in a tab),
   *  never from a content script running in a web page. */
  const pageOnly = (sender) => {
    if (!String(sender?.url ?? "").startsWith(`chrome-extension://${chrome.runtime.id}/`)) throw new Error("only the options page may change the pairing");
  };

  const internal = {
    /** ctx.pig.react from a content script → the hub's pig in that tab. */
    pig: (p, sender) => {
      const tabId = sender?.tab?.id;
      if (tabId == null) return false;
      return toHub({ t: "pig", tabId, r: p?.r ?? null, seq: p?.seq ?? 0, inst: String(p?.inst ?? "") }, { timeoutMs: 3000 }).then(() => true, () => false);
    },
    /** ctx.menu.add / lookup.provide / drop.provide / shortcuts.on in a content script → the hub content script of
     *  the same tab and frame (protocol v1.1). Without a hub nothing happens (the hub pulls them when it comes). */
    declare: (p, sender) => {
      const tabId = sender?.tab?.id;
      if (tabId == null || !Array.isArray(p?.decls)) return false;
      return toHub({ t: "declare", tabId, frameId: sender.frameId ?? 0, decls: p.decls }, { timeoutMs: 3000 }).then(() => true, () => false);
    },
    /** ctx.core of a content script: the hub's core settings; {} without a hub. */
    core: () => toHub({ t: "call", mod: "core", method: "coreSettings" }, { timeoutMs: 3000 }).catch(() => ({})),
    status: async () => {
      await ready;
      let link = "none";
      if (paired) link = (await sayHello()) ? "open" : "unreachable";
      return { id, version, protocol: PROTOCOL, hub: paired, fixed: !!hubId, pending: pending !== paired ? pending : null, link, auto: !noAuto };
    },
    accept: async (_, sender) => {
      pageOnly(sender);
      await ready;
      await accept(pending);
      return internal.status();
    },
    unpair: async (_, sender) => {
      pageOnly(sender);
      if (hubId) throw new Error("hub ID cố định lúc build (HUB_ID), không gỡ được");
      paired = null;
      noAuto = true; // the user said no: the next hub asks first instead of pairing by itself
      badge();
      await chrome.storage.local.set({ [NO_AUTO_KEY]: true });
      await chrome.storage.local.remove(HUB_KEY);
      return internal.status();
    },
  };

  /** Lookup used by the satellite's runtime.onMessage router ({ hub: "call", mod, method }). */
  function route(mod, method) {
    if (mod === INTERNAL) return internal[method];
    if (mod === id) return handlers[method];
    return (payload) => toHub({ t: "call", mod, method, payload }); // ctx.callModule to a hub module
  }

  // ---------- messages from the hub ----------

  const stopServing = serveExternal(chrome, {
    accept: async (sender, msg) => {
      await ready;
      if (sender && sender === paired) return true;
      // the hub waiting for the user's OK may open this options page (where the OK is given), nothing else
      if (msg.t === "openOptions" && sender && sender === pending) return true;
      if (msg.t === "hello" && msg.role === "hub" && sender && !hubId) {
        // an incompatible hub is refused by serveExternal (code "protocol") and must not use up the pairing
        if (msg.lh !== PROTOCOL) return true;
        // Trust on first use: with no hub paired (and pairing not refused by the user), the first Lens Hub that
        // greets is paired at once. Any other hub later only becomes pending: the user decides (badge "!").
        if (!paired && !noAuto) {
          await pairWith(sender);
          return true;
        }
        if (pending !== sender) {
          pending = sender;
          badge();
          await chrome.storage.local.set({ [PENDING_KEY]: sender });
        }
      }
      return false;
    },
    handlers: {
      hello: () => hello(),
      call: async (msg) => {
        if (msg.mod !== id) throw new PeerError("no-handler", `${id}: no module ${msg.mod}`);
        const fn = handlers[msg.method];
        if (!fn) throw new PeerError("no-handler", `no handler ${id}.${msg.method}`);
        return fn(msg.payload, { external: paired });
      },
      event: async (msg) => {
        if (!(meta.subscribe ?? []).includes(msg.type)) return false;
        await localBroadcast(msg.type, msg.payload);
        return true;
      },
      openOptions: () => chrome.runtime.openOptionsPage?.().then(() => true),
      /** v1.1: run a function of an item the content script of { tabId, frameId } declared (menu get / set / run,
       *  lookup, drop, shortcut, a click inside a lookup result). */
      invoke: async ({ tabId, frameId = 0, kind, id: itemId, op, arg }) => {
        const res = await chrome.tabs.sendMessage(tabId, { hub: "tab", mod: id, method: "__invoke", payload: { kind, id: itemId, op, arg } }, { frameId }).catch(() => undefined);
        if (res === undefined) throw new PeerError("no-handler", `${id}: no content script in tab ${tabId} frame ${frameId}`);
        if (res.error) throw new Error(res.error);
        return res.result ?? null;
      },
      /** v1.1: what the content script of { tabId, frameId } declared so far (the hub content script pulls it). */
      declarations: async ({ tabId, frameId = 0 }) => {
        const res = await chrome.tabs.sendMessage(tabId, { hub: "tab", mod: id, method: "__declarations" }, { frameId }).catch(() => undefined);
        return Array.isArray(res?.result) ? res.result : [];
      },
      /** Data a hub version before the split kept for this module (settings m:<id>, secret s:<id>, the
       *  chrome.storage.local keys listed in meta.handoff.local). The satellite takes each one it does not have yet
       *  (its own value wins) and says what it holds now; the hub then deletes its copy of exactly those. */
      handoff: async ({ settings = null, secret = null, local = {} } = {}) => {
        const out = { settings: false, secret: false, local: [] };
        const empty = (v) => v == null || (typeof v === "object" && !Object.keys(v).length);
        if (settings && typeof settings === "object") {
          if (empty((await chrome.storage.sync.get(skey))[skey])) await chrome.storage.sync.set({ [skey]: settings });
          out.settings = true;
        }
        if (secret && typeof secret === "object") {
          if (empty((await chrome.storage.local.get(secretKey))[secretKey])) await chrome.storage.local.set({ [secretKey]: secret });
          out.secret = true;
        }
        const allowed = meta.handoff?.local ?? [];
        for (const [k, v] of Object.entries(local && typeof local === "object" ? local : {})) {
          if (!allowed.includes(k)) continue;
          if ((await chrome.storage.local.get(k))[k] === undefined) await chrome.storage.local.set({ [k]: v });
          out.local.push(k);
        }
        return out;
      },
      /** The hub writes this module's settings (its options page switch, a module of the hub changing them). */
      settings: (msg) => setSettings(msg.patch ?? {}),
    },
  });

  // A hub paired from another context (options page) → greet it from here too.
  // settings changed (here or through the hub): refresh the hub's mirror
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes[skey] && paired) sayHello();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[HUB_KEY]) return;
    paired = hubId || changes[HUB_KEY].newValue || null;
    if (paired) sayHello();
  });

  try {
    module?.init?.(hub);
  } catch (e) {
    console.error(`[Lens Hub ${id}] init`, e);
  }
  ready.then(() => paired && sayHello());

  return { hub, route, internal, ready, sayHello, stop: stopServing, get paired() { return paired; }, get pending() { return pending; } };
}
