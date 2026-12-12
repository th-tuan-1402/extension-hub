// Remote adapter, service-worker side: runs ONE OR MORE modules as their own extension (a satellite bundle) and gives
// each the same `hub` object an in-process module gets (docs/MODULES.md › Background), backed by
//   - the satellite's own chrome.storage / tabs / runtime for everything that belongs to its modules, and
//   - external messages to the paired Lens Hub for the rest (hub modules, pig, broadcasts to hub pages).
// Pairing is per extension; settings (m:<id>), secrets (s:<id>), handlers, handoff and the hub's settings mirror are
// per module. See docs/adr/0001-satellite-extensions.md. `chrome` is injected (fake in unit tests).
import { PROTOCOL, PeerError, plain, sendExternal, serveExternal } from "../protocol.js";

export const HUB_KEY = "sat:hub"; //            chrome.storage.local: the paired hub's extension ID
export const PENDING_KEY = "sat:pendingHub"; // a hub that said hello and waits for the user's OK
export const NO_AUTO_KEY = "sat:noAuto"; //     set by "Hủy ghép nối": the next hub needs the user's OK again
export const INTERNAL = "__sat"; //             module name of the runtime's own handlers (content / options → SW)

/** Page the toolbar icon opens: the first module's meta.actionPage (a meta or a list of metas), or null = the options
 *  page (always while another hub waits). */
export function actionTarget(metas, { paired, pending } = {}) {
  const page = [metas].flat().find((m) => m?.actionPage)?.actionPage;
  return page && !(pending && pending !== paired) ? page : null;
}

/**
 * @param {object} o
 * @param {object} o.chrome        extension API (global chrome in the real thing)
 * @param {Array<{meta, module}>} [o.modules]  the bundle's modules: meta.js + background.js export ({ init?, handlers })
 * @param {object} [o.meta]        one module (older form): its meta.js …
 * @param {object} [o.module]      … and background.js export
 * @param {string} [o.bundle]      bundle id (packages/sat-<bundle>)
 * @param {(mod, method, payload) => Promise} [o.offscreen]   offscreen caller (only when a module has offscreen work)
 * @param {string} [o.hubId]       hub ID fixed at build time (HUB_ID): paired without asking
 * @param {number} [o.timeoutMs]
 * @param {(hubId) => void} [o.onPaired]   called when a hub becomes the paired one (e.g. inject content scripts)
 */
export function createSatellite({ chrome, modules, meta, module, bundle = "", offscreen, hubId = "", timeoutMs, onPaired }) {
  const list = modules ?? [{ meta, module }];
  const byId = new Map(list.map((m) => [m.meta.id, { meta: m.meta, handlers: m.module?.handlers ?? {}, module: m.module }]));
  const ids = [...byId.keys()];
  const first = ids[0];
  const own = (mod) => byId.has(mod);
  const manifest = chrome.runtime.getManifest?.() ?? {};
  const version = manifest.version ?? "0";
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

  // ---------- settings / secrets of each module, in the satellite's own storage ----------

  const defaultsOf = (id) => byId.get(id)?.meta.defaults ?? {};
  async function getSettings(id) {
    const k = `m:${id}`;
    return { ...defaultsOf(id), ...(await chrome.storage.sync.get(k))[k] };
  }
  async function setSettings(id, patch) {
    const next = { ...(await getSettings(id)), ...patch };
    const diff = {};
    for (const [k, v] of Object.entries(next)) if (JSON.stringify(v) !== JSON.stringify(defaultsOf(id)[k])) diff[k] = v;
    await chrome.storage.sync.set({ [`m:${id}`]: diff });
    return next;
  }
  const getSecret = async (id) => (await chrome.storage.local.get(`s:${id}`))[`s:${id}`] ?? {};
  async function setSecret(id, patch) {
    const next = { ...(await getSecret(id)), ...patch };
    await chrome.storage.local.set({ [`s:${id}`]: next });
    return next;
  }

  /** Event to the satellite's own pages and content scripts (same envelope as the hub's). */
  async function localBroadcast(type, payload) {
    const msg = { hub: "event", type, payload };
    chrome.runtime.sendMessage(msg)?.catch?.(() => {});
    for (const t of await chrome.tabs.query({})) chrome.tabs.sendMessage(t.id, msg)?.catch?.(() => {});
  }

  /** A handler of a module of this bundle, called in-process. */
  function localCall(mod, method, payload, sender = {}) {
    const fn = byId.get(mod)?.handlers[method];
    if (!fn) throw new PeerError("no-handler", `no handler ${mod}.${method}`);
    return fn(payload, sender);
  }

  // ---------- the `hub` object handed to each module ----------

  const hubFor = (id) => ({
    id,
    offscreen: (method, payload) => (offscreen ? offscreen(id, method, payload) : Promise.reject(new Error(`${id}: no offscreen document`))),
    /** Another module of this bundle runs here; anything else is asked from the hub (which may route it on). */
    callModule: async (mod, method, payload) => (own(mod) ? localCall(mod, method, payload) : toHub({ t: "call", mod, method, payload })),
    getSettings: () => getSettings(id),
    setSettings: (patch) => setSettings(id, patch),
    getSecret: () => getSecret(id),
    setSecret: (patch) => setSecret(id, patch),
    sendTab: (tabId, method, payload, frameId) =>
      chrome.tabs.sendMessage(tabId, { hub: "tab", mod: id, method, payload }, frameId == null ? {} : { frameId }).then((r) => r?.result),
    broadcast: async (type, payload) => {
      await localBroadcast(type, payload);
      toHub({ t: "broadcast", type, payload }).catch(() => {}); // no hub: local only
    },
    injectContent: (tabId) =>
      chrome.scripting?.executeScript({ target: { tabId }, files: ["content.js"] }).catch(() => {}) ?? Promise.resolve(),
  });
  const hubs = Object.fromEntries(ids.map((id) => [id, hubFor(id)]));

  // ---------- pairing ----------

  // the hub keeps a mirror of the settings (enabled switch, options its own code reads): sent with every hello
  // capabilities.content: this satellite has a content script (the hub asks it for menu / lookup / drop / shortcut
  // declarations, protocol v1.1)
  const cs = chrome.runtime.getManifest?.().content_scripts ?? [];
  const hasContent = !!cs.length;
  const allFrames = cs.some((c) => c.all_frames); // otherwise its content script (and its declarations) are top-frame only
  const subscribed = [...new Set(ids.flatMap((id) => byId.get(id).meta.subscribe ?? []))];
  const hello = async () => {
    const mods = await Promise.all(ids.map(async (id) => ({ id, meta: plain(byId.get(id).meta), settings: await getSettings(id), subscribe: byId.get(id).meta.subscribe ?? [] })));
    return {
      role: "satellite",
      protocol: PROTOCOL,
      version,
      name: manifest.name ?? "",
      bundle,
      modules: mods, // v1.2: every module of this extension
      // a v1.1 hub reads one module: keep the single-module form too
      ...(mods.length === 1 ? { meta: mods[0].meta, settings: mods[0].settings } : {}),
      capabilities: { subscribe: subscribed, content: hasContent, allFrames },
    };
  };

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
    await chrome.storage.local.remove(NO_AUTO_KEY);
    // another hub may have said hello while these writes ran and become pending: storage follows memory, so that
    // hub is not wiped from storage (it would still show "!" but be lost on the next service-worker start)
    if (pending) await chrome.storage.local.set({ [PENDING_KEY]: pending });
    else await chrome.storage.local.remove(PENDING_KEY);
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
      const mod = p?.mod ?? first;
      if (tabId == null || !Array.isArray(p?.decls) || !own(mod)) return false;
      return toHub({ t: "declare", mod, tabId, frameId: sender.frameId ?? 0, decls: p.decls }, { timeoutMs: 3000 }).then(() => true, () => false);
    },
    /** ctx.core of a content script: the hub's core settings; {} without a hub. */
    core: () => toHub({ t: "call", mod: "core", method: "coreSettings" }, { timeoutMs: 3000 }).catch(() => ({})),
    status: async () => {
      await ready;
      let link = "none";
      if (paired) link = (await sayHello()) ? "open" : "unreachable";
      return { id: first, modules: ids, bundle, name: manifest.name ?? "", version, protocol: PROTOCOL, hub: paired, fixed: !!hubId, pending: pending !== paired ? pending : null, link, auto: !noAuto };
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
    if (own(mod)) return byId.get(mod).handlers[method];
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
        if (!own(msg.mod)) throw new PeerError("no-handler", `${bundle || first}: no module ${msg.mod}`);
        return localCall(msg.mod, msg.method, msg.payload, { external: paired });
      },
      event: async (msg) => {
        if (!subscribed.includes(msg.type)) return false;
        await localBroadcast(msg.type, msg.payload);
        return true;
      },
      openOptions: () => chrome.runtime.openOptionsPage?.().then(() => true),
      /** v1.1: run a function of an item the content script of { tabId, frameId } declared (menu get / set / run,
       *  lookup, drop, shortcut, a click inside a lookup result). */
      invoke: async ({ mod = first, tabId, frameId = 0, kind, id: itemId, op, arg }) => {
        if (!own(mod)) throw new PeerError("no-handler", `no module ${mod}`);
        const res = await chrome.tabs.sendMessage(tabId, { hub: "tab", mod, method: "__invoke", payload: { kind, id: itemId, op, arg } }, { frameId }).catch(() => undefined);
        if (res === undefined) throw new PeerError("no-handler", `${mod}: no content script in tab ${tabId} frame ${frameId}`);
        if (res.error) throw new Error(res.error);
        return res.result ?? null;
      },
      /** v1.1: what the content script of { tabId, frameId } declared so far (the hub content script pulls it). */
      declarations: async ({ tabId, frameId = 0 }) => {
        // every module of this bundle in that frame: [{ mod, kind, item }]
        const res = await chrome.tabs.sendMessage(tabId, { hub: "tab", mod: INTERNAL, method: "__declarations" }, { frameId }).catch(() => undefined);
        return Array.isArray(res?.result) ? res.result.filter((d) => own(d?.mod)) : [];
      },
      /** Data a hub version before the split kept for this module (settings m:<id>, secret s:<id>, the
       *  chrome.storage.local keys listed in meta.handoff.local). The satellite takes each one it does not have yet
       *  (its own value wins) and says what it holds now; the hub then deletes its copy of exactly those. */
      handoff: async ({ mod = first, settings = null, secret = null, local = {} } = {}) => {
        if (!own(mod)) throw new PeerError("no-handler", `no module ${mod}`);
        const skey = `m:${mod}`;
        const secretKey = `s:${mod}`;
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
        const allowed = byId.get(mod).meta.handoff?.local ?? [];
        for (const [k, v] of Object.entries(local && typeof local === "object" ? local : {})) {
          if (!allowed.includes(k)) continue;
          if ((await chrome.storage.local.get(k))[k] === undefined) await chrome.storage.local.set({ [k]: v });
          out.local.push(k);
        }
        return out;
      },
      /** The hub writes this module's settings (its options page switch, a module of the hub changing them). */
      settings: (msg) => {
        const mod = msg.mod ?? first;
        if (!own(mod)) throw new PeerError("no-handler", `no module ${mod}`);
        return setSettings(mod, msg.patch ?? {});
      },
    },
  });

  // A hub paired from another context (options page) → greet it from here too.
  // settings changed (here or through the hub): refresh the hub's mirror
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && paired && ids.some((id) => changes[`m:${id}`])) sayHello();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[HUB_KEY]) return;
    paired = hubId || changes[HUB_KEY].newValue || null;
    if (paired) sayHello();
  });

  for (const id of ids) {
    try {
      byId.get(id).module?.init?.(hubs[id]);
    } catch (e) {
      console.error(`[Lens Hub ${id}] init`, e);
    }
  }
  ready.then(() => paired && sayHello());

  return { hub: hubs[first], hubs, ids, route, internal, ready, sayHello, stop: stopServing, get paired() { return paired; }, get pending() { return pending; } };
}
