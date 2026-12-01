// Hub side of the hub ⇄ satellite protocol (docs/adr/0001-satellite-extensions.md).
// Knows the satellites built next to the hub (module id → extension id, fixed by their manifest `key`; one extension
// may host several modules: a bundle), greets them on every service-worker start, answers their messages (only
// theirs: allowlist) and forwards hub-side calls to them. Registry of what answered: chrome.storage.local
// `core:satellites` = { <extension id>: { ext, mods, name, bundle, version, protocol, installed, paired, error, seen,
// subscribe, content, allFrames, modules: { <module id>: { meta, settings, subscribe } } } }.
import { PROTOCOL, PeerError, sendExternal, serveExternal } from "../../../shared/src/protocol.js";

export const REGISTRY_KEY = "core:satellites";
export const ALARM = "core:satellites"; // re-greet while a satellite is not paired

/**
 * @param {object} o
 * @param {object} o.chrome
 * @param {object} o.satellites              { <module id>: <extension id> } (several modules may share an ID)
 * @param {(mod, method) => Function|undefined} o.handler   a hub module's background handler
 * @param {(type, payload) => Promise} o.broadcast          the hub's own broadcast (pages + tabs)
 * @param {string} o.version
 * @param {(mod) => void} [o.onPaired]   a satellite answered as paired for the first time since this worker started,
 *                                       once per module it hosts (the hub hands it data an older hub kept for it)
 */
export function createSatelliteLink({ chrome, satellites, handler, broadcast, version, timeoutMs, onPaired }) {
  /** extension id → [module ids], in build order */
  const modsOf = {};
  for (const [mod, ext] of Object.entries(satellites)) (modsOf[ext] ??= []).push(mod);
  const exts = Object.keys(modsOf);
  const hosts = (ext, mod) => !!modsOf[ext]?.includes(mod);
  const info = {}; // ext → registry entry (see top)
  const pigSeq = {}; // `${ext}:${tabId}` → { inst, seq } of the last reaction forwarded
  const stats = { on: false, by: {} }; // benchmark counters of call()

  // entries of extensions this build does not know (older layouts, removed satellites) are dropped
  const load = chrome.storage.local.get(REGISTRY_KEY).then((r) => {
    for (const [ext, e] of Object.entries(r[REGISTRY_KEY] ?? {})) if (modsOf[ext]) info[ext] = e;
  });
  const save = () => chrome.storage.local.set({ [REGISTRY_KEY]: info }).catch(() => {});

  const pairedOnce = new Set();
  function record(ext, patch) {
    info[ext] = { ...info[ext], ext, mods: modsOf[ext], id: modsOf[ext][0], ...patch, seen: Date.now() };
    save();
    if (!patch.paired) return;
    for (const mod of modsOf[ext]) {
      if (pairedOnce.has(mod)) continue;
      pairedOnce.add(mod);
      Promise.resolve()
        .then(() => onPaired?.(mod))
        .catch(() => pairedOnce.delete(mod)); // try again on the next hello
    }
  }
  /** hello (v1.2: `modules`; v1.1: one module in `meta` / `settings`) → registry fields */
  function fromHello(msg, ext) {
    const list = Array.isArray(msg.modules)
      ? msg.modules
      : [{ id: modsOf[ext][0], meta: msg.meta ?? null, settings: msg.settings ?? null, subscribe: msg.capabilities?.subscribe ?? [] }];
    const modules = {};
    for (const m of list) if (m && hosts(ext, m.id)) modules[m.id] = { meta: m.meta ?? null, settings: m.settings ?? null, subscribe: m.subscribe ?? [] };
    return {
      name: msg.name || (list.length === 1 ? (list[0].meta?.title ?? null) : null),
      title: msg.name || list[0]?.meta?.title || null,
      bundle: msg.bundle ?? null,
      version: msg.version,
      protocol: msg.protocol,
      modules,
      subscribe: msg.capabilities?.subscribe ?? [],
      content: msg.capabilities?.content !== false, // v1 satellites do not say: ask them (they answer no-handler)
      allFrames: msg.capabilities?.allFrames !== false,
    };
  }

  /** Greet one satellite extension; the answer tells whether it is installed and paired. */
  async function greet(ext) {
    try {
      const r = await sendExternal(chrome, ext, { t: "hello", role: "hub", protocol: PROTOCOL, version }, { timeoutMs: timeoutMs ?? 3000 });
      record(ext, { ...fromHello(r, ext), installed: true, paired: true, error: "" });
    } catch (e) {
      const code = e.code ?? "error";
      record(ext, { installed: code !== "no-peer" && code !== "timeout", paired: false, error: code });
    }
    return info[ext];
  }
  const greetAll = () => load.then(() => Promise.all(exts.map(greet)));

  /** Greet now and keep greeting while a satellite is not paired yet: every minute when it is installed (it pairs
   *  itself on the first hello, or waits for the user's OK), every 5 minutes when it is not installed. A satellite
   *  cannot find the hub by itself (the hub ID is not fixed), so the hub's hello is what pairs a new install. */
  async function watch() {
    const list = await greetAll();
    const open = list.filter((x) => !x?.paired);
    if (!chrome.alarms) return list;
    if (!open.length) await chrome.alarms.clear(ALARM).catch(() => {});
    else {
      const periodInMinutes = open.some((x) => x.installed) ? 1 : 5;
      const cur = await chrome.alarms.get(ALARM).catch(() => null);
      if (cur?.periodInMinutes !== periodInMinutes) chrome.alarms.create(ALARM, { periodInMinutes });
    }
    return list;
  }

  const send = (mod, msg, opts) => sendExternal(chrome, satellites[mod], msg, { timeoutMs, ...opts });

  const stop = serveExternal(chrome, {
    accept: (sender) => !!modsOf[sender],
    handlers: {
      hello: (msg, sender) => {
        record(sender.id, { ...fromHello(msg, sender.id), installed: true, paired: true, error: "" });
        return { role: "hub", protocol: PROTOCOL, version };
      },
      call: (msg, sender) => {
        const fn = handler(msg.mod, msg.method);
        if (!fn) throw new PeerError("no-handler", `no handler ${msg.mod}.${msg.method}`);
        return fn(msg.payload, { external: sender.id, module: modsOf[sender.id][0] });
      },
      broadcast: async (msg) => {
        await broadcast(msg.type, msg.payload);
        return true;
      },
      /** v1.1: a satellite's content script declared menu items / lookup / drop providers / shortcuts → the hub
       *  content script of that tab and frame (core/remote.js). v1.2: `mod` says which of its modules. */
      declare: async (msg, sender) => {
        const tabId = Number(msg.tabId);
        const frameId = Number(msg.frameId ?? 0);
        const mod = msg.mod ?? modsOf[sender.id][0];
        if (!Number.isInteger(tabId) || !Number.isInteger(frameId) || !Array.isArray(msg.decls)) throw new Error("declare: tabId / frameId / decls");
        if (!hosts(sender.id, mod)) throw new PeerError("no-handler", `declare: ${mod} is not a module of this satellite`);
        const payload = { mod, decls: msg.decls.slice(0, 50) };
        await chrome.tabs.sendMessage(tabId, { hub: "tab", mod: "core", method: "remoteDeclare", payload }, { frameId }).catch(() => {});
        return true;
      },
      pig: async (msg, sender) => {
        const tabId = Number(msg.tabId);
        if (!Number.isInteger(tabId)) throw new Error("pig: tabId");
        const k = `${sender.id}:${tabId}`;
        const seq = Number(msg.seq) || 0;
        const inst = String(msg.inst ?? "");
        const last = pigSeq[k];
        // an older reaction overtaken by a newer one of the same page copy; a reloaded page (new inst) counts from 1 again
        if (seq && last?.seq && last.inst === inst && seq < last.seq) return false;
        pigSeq[k] = { inst, seq };
        await chrome.tabs.sendMessage(tabId, { hub: "tab", mod: "core", method: "pigReact", payload: msg.r ?? null }, { frameId: 0 }).catch(() => {});
        return true;
      },
    },
  });

  return {
    greetAll,
    watch,
    has: (mod) => mod in satellites,
    /** hub.callModule / ctx.callModule for a module that lives in a satellite. With stats on (core.satStats, used by
     *  the furigana benchmark), counts calls, JSON bytes each way and time per module. */
    async call(mod, method, payload) {
      if (!stats.on) return send(mod, { t: "call", mod, method, payload });
      const t0 = Date.now();
      const r = await send(mod, { t: "call", mod, method, payload });
      const m = (stats.by[mod] ??= { calls: 0, bytesOut: 0, bytesIn: 0, ms: 0 });
      m.calls++;
      const bytes = (v) => new TextEncoder().encode(JSON.stringify(v ?? null)).length; // UTF-8 bytes of the JSON
      m.bytesOut += bytes(payload);
      m.bytesIn += bytes(r);
      m.ms += Date.now() - t0;
      return r;
    },
    /** { on?, reset? } → counters of call() per module. */
    stats({ on, reset } = {}) {
      if (on !== undefined) stats.on = !!on;
      if (reset) stats.by = {};
      return { on: stats.on, by: stats.by };
    },
    /** Hub broadcast → satellites that subscribed to this type (once per extension). */
    forward(type, payload) {
      for (const [ext, x] of Object.entries(info)) {
        if (x.paired && x.subscribe?.includes(type) && modsOf[ext]) sendExternal(chrome, ext, { t: "event", type, payload }, { timeoutMs }).catch(() => {});
      }
    },
    /** v1.1: run a declared item's function in the satellite's content script of { tabId, frameId }. */
    invoke: (mod, { tabId, frameId = 0, kind, id, op, arg }) => send(mod, { t: "invoke", mod, tabId, frameId, kind, id, op, arg }),
    /** v1.1: declarations of every paired satellite's content script in { tabId, frameId }: [{ mod, kind, item }]. */
    async pull(tabId, frameId = 0) {
      await load;
      const asks = Object.entries(info)
        // a sub-frame asks only satellites whose content script runs in every frame (no wake-up for the others)
        .filter(([ext, x]) => x.paired && x.content !== false && (frameId === 0 || x.allFrames !== false) && modsOf[ext])
        .map(([ext]) =>
          sendExternal(chrome, ext, { t: "declarations", tabId, frameId }, { timeoutMs: 3000 }).then(
            (list) =>
              (Array.isArray(list) ? list : [])
                .map((d) => ({ ...d, mod: d?.mod ?? modsOf[ext][0] })) // a v1.1 satellite hosts one module
                .filter((d) => hosts(ext, d.mod)),
            () => [],
          ),
        );
      return (await Promise.all(asks)).flat();
    },
    openOptions: (mod) => send(mod, { t: "openOptions", mod }),
    /** Hand a satellite the data a hub version before the split kept for one of its modules (settings, secret, listed
     *  chrome.storage.local keys). The answer says what the satellite holds now: the hub deletes only that. */
    handoff: (mod, data) => send(mod, { t: "handoff", mod, ...data }),
    /** Write a satellite module's settings (stored in the satellite; the mirror follows with its next hello). */
    async setSettings(mod, patch) {
      const next = await send(mod, { t: "settings", mod, patch });
      const ext = satellites[mod];
      if (info[ext]) record(ext, { modules: { ...info[ext].modules, [mod]: { ...info[ext].modules?.[mod], settings: next } } });
      return next;
    },
    /** For the options page: one row per satellite module, with its extension's state. */
    async list() {
      await greetAll();
      return Object.entries(satellites).map(([mod, ext]) => {
        const e = info[ext] ?? {};
        return { mod, ext, name: e.name ?? null, bundle: e.bundle ?? null, mods: modsOf[ext], title: e.modules?.[mod]?.meta?.title ?? null, version: e.version ?? null, installed: !!e.installed, paired: !!e.paired, error: e.error ?? "", seen: e.seen ?? 0 };
      });
    },
    stop,
  };
}
