// Hub side of the hub ⇄ satellite protocol (docs/adr/0001-satellite-extensions.md).
// Knows the satellites built next to the hub (module id → extension id, fixed by their manifest `key`), greets
// them on every service-worker start, answers their messages (only theirs: allowlist) and forwards hub-side
// calls to them. Registry of what answered: chrome.storage.local `core:satellites`.
import { PROTOCOL, PeerError, sendExternal, serveExternal } from "../../../shared/src/protocol.js";

export const REGISTRY_KEY = "core:satellites";
export const ALARM = "core:satellites"; // re-greet while a satellite is not paired

/**
 * @param {object} o
 * @param {object} o.chrome
 * @param {object} o.satellites              { <module id>: <extension id> }
 * @param {(mod, method) => Function|undefined} o.handler   a hub module's background handler
 * @param {(type, payload) => Promise} o.broadcast          the hub's own broadcast (pages + tabs)
 * @param {string} o.version
 */
export function createSatelliteLink({ chrome, satellites, handler, broadcast, version, timeoutMs }) {
  const byExt = Object.fromEntries(Object.entries(satellites).map(([mod, ext]) => [ext, mod]));
  const info = {}; // ext → { id, title, version, protocol, subscribe, installed, paired, seen, error }
  const pigSeq = {}; // `${ext}:${tabId}` → { inst, seq } of the last reaction forwarded

  const load = chrome.storage.local.get(REGISTRY_KEY).then((r) => Object.assign(info, r[REGISTRY_KEY] ?? {}));
  const save = () => chrome.storage.local.set({ [REGISTRY_KEY]: info }).catch(() => {});

  function record(ext, patch) {
    const mod = byExt[ext];
    info[ext] = { ...info[ext], id: mod, ...patch, seen: Date.now() };
    save();
  }
  const fromHello = (msg) => ({
    title: msg.meta?.title ?? null,
    version: msg.version,
    protocol: msg.protocol,
    meta: msg.meta ?? null,
    subscribe: msg.capabilities?.subscribe ?? [],
  });

  /** Greet one satellite; the answer tells whether it is installed and paired. */
  async function greet(mod) {
    const ext = satellites[mod];
    try {
      const r = await sendExternal(chrome, ext, { t: "hello", role: "hub", protocol: PROTOCOL, version }, { timeoutMs: timeoutMs ?? 3000 });
      record(ext, { ...fromHello(r), installed: true, paired: true, error: "" });
    } catch (e) {
      const code = e.code ?? "error";
      record(ext, { installed: code !== "no-peer" && code !== "timeout", paired: false, error: code });
    }
    return info[ext];
  }
  const greetAll = () => load.then(() => Promise.all(Object.keys(satellites).map(greet)));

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

  const stop = serveExternal(chrome, {
    accept: (sender) => !!byExt[sender],
    handlers: {
      hello: (msg, sender) => {
        record(sender.id, { ...fromHello(msg), installed: true, paired: true, error: "" });
        return { role: "hub", protocol: PROTOCOL, version };
      },
      call: (msg, sender) => {
        const fn = handler(msg.mod, msg.method);
        if (!fn) throw new PeerError("no-handler", `no handler ${msg.mod}.${msg.method}`);
        return fn(msg.payload, { external: sender.id, module: byExt[sender.id] });
      },
      broadcast: async (msg) => {
        await broadcast(msg.type, msg.payload);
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
    /** hub.callModule / ctx.callModule for a module that lives in a satellite. */
    call: (mod, method, payload) => sendExternal(chrome, satellites[mod], { t: "call", mod, method, payload }, { timeoutMs }),
    /** Hub broadcast → satellites that subscribed to this type. */
    forward(type, payload) {
      for (const [ext, x] of Object.entries(info)) {
        if (x.paired && x.subscribe?.includes(type) && byExt[ext]) sendExternal(chrome, ext, { t: "event", type, payload }, { timeoutMs }).catch(() => {});
      }
    },
    openOptions: (mod) => sendExternal(chrome, satellites[mod], { t: "openOptions" }, { timeoutMs }),
    /** For the options page: every known satellite, installed or not. */
    async list() {
      await greetAll();
      return Object.entries(satellites).map(([mod, ext]) => ({ mod, ext, ...info[ext], id: mod }));
    },
    stop,
  };
}
