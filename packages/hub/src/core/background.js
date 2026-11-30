// Service worker: thin router. Module logic lives in packages/hub/src/modules/<id>/background.js; modules that run
// as satellite extensions are reached through ./satellites.js (docs/adr/0001-satellite-extensions.md).
/* global __LH_SATELLITES__ */
import { BACKGROUND } from "./registry.background.js";
import { META } from "./registry.meta.js";
import { serve } from "./rpc.js";
import { getSettings, setSettings, getSecret, setSecret, setSatelliteWriter } from "./settings.js";
import { createSatelliteLink, ALARM as SATELLITE_ALARM } from "./satellites.js";
import { injectIntoOpenTabs } from "../../../shared/src/inject.js";
import { PROTOCOL, sendExternal } from "../../../shared/src/protocol.js";
import { RETIRED, RETIRED_KEY, settingsFrom, diffFrom } from "./retired.js";

/** { <module id>: <extension id> } of the satellites built next to this hub (scripts/build.mjs). */
const SATELLITES = typeof __LH_SATELLITES__ === "object" && __LH_SATELLITES__ ? __LH_SATELLITES__ : {};

// ---------- offscreen document (one per extension, shared by modules) ----------

const OFFSCREEN_URL = "offscreen.html";
let creating = null;

async function ensureOffscreen() {
  if (creating) await creating.catch(() => {}); // a document that is still loading counts as missing
  const ctx = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)],
  });
  if (ctx.length) return;
  const reasons = [...new Set(Object.values(META).flatMap((m) => m.offscreenReasons ?? []))];
  creating ??= chrome.offscreen
    .createDocument({
      url: OFFSCREEN_URL,
      reasons: reasons.length ? reasons : ["WORKERS"],
      justification: "Shared worker page for Lens Hub modules (tokenizer, dictionaries, audio)",
    })
    .finally(() => (creating = null));
  await creating;
}

async function offscreen(mod, method, payload) {
  await ensureOffscreen();
  let res;
  // The document can exist before its script has registered the listener: retry briefly.
  for (let attempt = 0; ; attempt++) {
    try {
      res = await chrome.runtime.sendMessage({ hub: "off", mod, method, payload });
      break;
    } catch (e) {
      if (attempt >= 20 || !/Receiving end does not exist/.test(String(e?.message))) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  if (res === undefined) throw new Error(`offscreen ${mod}.${method}: no response`);
  if (res.error) throw new Error(res.error);
  return res.result;
}

// ---------- the `hub` object handed to every module background ----------

async function localBroadcast(type, payload) {
  const msg = { hub: "event", type, payload };
  chrome.runtime.sendMessage(msg).catch(() => {});
  for (const t of await chrome.tabs.query({})) chrome.tabs.sendMessage(t.id, msg).catch(() => {});
}

function hubFor(id) {
  return {
    id,
    offscreen: (method, payload) => offscreen(id, method, payload),
    /** Call another module's background handler: in-process (sender is empty), or in its satellite. */
    callModule: async (mod, method, payload) => {
      const fn = local(mod, method);
      if (fn) return fn(payload, {});
      if (satellites.has(mod)) return satellites.call(mod, method, payload);
      throw new Error(`no handler ${mod}.${method}`);
    },
    getSettings: () => getSettings(id),
    setSettings: (patch) => setSettings(id, patch),
    getSecret: () => getSecret(id),
    setSecret: (patch) => setSecret(id, patch),
    /** Send to this module's content script in every frame of a tab (or one frame). */
    sendTab: (tabId, method, payload, frameId) =>
      chrome.tabs
        .sendMessage(tabId, { hub: "tab", mod: id, method, payload }, frameId == null ? {} : { frameId })
        .then((r) => r?.result),
    /** Event to every extension page and every tab's content scripts (ctx.onEvent / api.onEvent), and to the
     *  satellites that subscribed to this type. */
    broadcast: async (type, payload) => {
      await localBroadcast(type, payload);
      satellites.forward(type, payload);
    },
    /** Inject the content script into frames that don't have it yet (tabs opened before install). */
    injectContent: (tabId) =>
      chrome.scripting
        .executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] })
        .catch(() => {}),
  };
}

// ---------- core's own handlers ----------

const core = {
  handlers: {
    openOptions: (payload) =>
      chrome.tabs.create({ url: chrome.runtime.getURL(`options.html${payload?.tab ? "#" + payload.tab : ""}`) }),
    ping: () => "pong",
    /** Options › Module: the satellites built for this hub, installed / paired or not. */
    satellites: () => satellites.list(),
    satelliteOptions: ({ mod }) => satellites.openOptions(mod),
    /** Settings of a module that lives in a satellite (written there; core/settings.js keeps the mirror). */
    satSettings: ({ mod, patch }) => satellites.setSettings(mod, patch),
    /** Benchmark counters of hub → satellite calls (scripts/bench-furigana.mjs). */
    satStats: (p) => satellites.stats(p),
    /** ctx.core of a satellite's content script. */
    coreSettings: () => getSettings("core"),
    /** Protocol v1.1, from the hub content script (core/remote.js): a declared item of a satellite runs in that
     *  satellite's content script of the same tab and frame; the declarations made before this frame started. */
    remoteInvoke: ({ mod, kind, id, op, arg } = {}, sender) => {
      if (!satellites.has(mod)) throw new Error(`no satellite ${mod}`);
      if (sender?.tab?.id == null) throw new Error("remoteInvoke: tabs only");
      return satellites.invoke(mod, { tabId: sender.tab.id, frameId: sender.frameId ?? 0, kind, id, op, arg });
    },
    /** Read-only settings of a hub module (e.g. notes in a satellite reads vocab's rule names). No secrets. */
    settingsOf: ({ id } = {}) => (META[id] ? getSettings(id) : null),
    /** The hub button's badge (review: words due), for in-process modules and satellites alike. */
    badge: async ({ text = "", color } = {}) => {
      if (color) await chrome.action.setBadgeBackgroundColor({ color: String(color) }).catch(() => {});
      await chrome.action.setBadgeText({ text: String(text ?? "").slice(0, 4) });
      return true;
    },
    remotePull: (_, sender) => (sender?.tab?.id == null ? [] : satellites.pull(sender.tab.id, sender.frameId ?? 0)),
  },
};

const modules = { core, ...BACKGROUND };
const local = (mod, method) => modules[mod]?.handlers?.[method];
const satellites = createSatelliteLink({
  chrome,
  satellites: SATELLITES,
  // a satellite may call hub modules and, through the hub, other satellites (e.g. mazii → furigana.tokens)
  handler: (mod, method) => local(mod, method) ?? (mod in SATELLITES ? (payload) => satellites.call(mod, method, payload) : undefined),
  broadcast: localBroadcast, // a satellite's broadcast reaches hub pages and tabs (not sent back to satellites)
  version: chrome.runtime.getManifest().version,
  onPaired: (mod) => handoff(mod),
});

/** A module that moved to a satellite: settings (sync m:<id>), secret (local s:<id>) and the local keys its meta lists
 *  (meta.handoff.local) that this hub kept from before the split go to the satellite once it is paired; the hub
 *  deletes its copy of what the satellite confirms (docs/adr/0001-satellite-extensions.md › Moving data). */
async function handoff(mod) {
  const sk = `m:${mod}`;
  const sec = `s:${mod}`;
  const extra = META[mod]?.handoff?.local ?? [];
  const [sync, local] = await Promise.all([chrome.storage.sync.get(sk), chrome.storage.local.get([sec, ...extra])]);
  const data = { settings: sync[sk] ?? null, secret: local[sec] ?? null, local: Object.fromEntries(extra.filter((k) => local[k] !== undefined).map((k) => [k, local[k]])) };
  if (!data.settings && !data.secret && !Object.keys(data.local).length) return null;
  const r = await satellites.handoff(mod, data);
  if (r?.settings) await chrome.storage.sync.remove(sk);
  if (r?.secret) await chrome.storage.local.remove(sec);
  const done = (r?.local ?? []).filter((k) => extra.includes(k));
  if (done.length) await chrome.storage.local.remove(done);
  return r;
}
setSatelliteWriter((mod, patch) => satellites.setSettings(mod, patch));

/** Settings a retired satellite (./retired.js) holds for a module that moved, taken back once: into the hub's own
 *  m:<id> when the module is built in again (notes, imagelink), or handed on to its new satellite (furigana, review —
 *  via m:<id> here and the handoff). A value the new owner already has wins. Asked on every worker start until the
 *  retired extension answered once; not installed → nothing to do. */
async function recoverRetired() {
  const done = (await chrome.storage.local.get(RETIRED_KEY))[RETIRED_KEY] ?? {};
  for (const [mod, ext] of Object.entries(RETIRED)) {
    if (done[mod] || !META[mod] || Object.values(SATELLITES).includes(ext)) continue;
    let hello;
    try {
      hello = await sendExternal(chrome, ext, { t: "hello", role: "hub", protocol: PROTOCOL, version: chrome.runtime.getManifest().version }, { timeoutMs: 3000 });
    } catch {
      continue; // not installed, or not paired with this hub
    }
    const got = settingsFrom(hello, mod);
    const k = `m:${mod}`;
    const own = (await chrome.storage.sync.get(k))[k];
    if (got && !(own && Object.keys(own).length)) {
      const { enabled, ...rest } = got;
      const diff = diffFrom(satellites.has(mod) ? got : rest, META[mod].defaults); // a built-in module is always on
      if (Object.keys(diff).length) await chrome.storage.sync.set({ [k]: diff });
      if (satellites.has(mod)) await handoff(mod).catch(() => {}); // its new satellite takes it unless it has its own
    }
    done[mod] = Date.now();
    await chrome.storage.local.set({ [RETIRED_KEY]: done });
  }
}
for (const [id, m] of Object.entries(modules)) {
  try {
    m.init?.(hubFor(id));
  } catch (e) {
    console.error(`[Lens Hub] init ${id}`, e);
  }
}

serve("call", (mod, method) => local(mod, method) ?? (satellites.has(mod) ? (payload) => satellites.call(mod, method, payload) : undefined));
// Every service-worker start, and twice more shortly after (a satellite installed together with the hub may not be
// reachable yet): who is installed / paired now. A new satellite pairs itself on the hub's first hello.
const watchSatellites = () => satellites.watch().catch(() => {});
watchSatellites();
setTimeout(watchSatellites, 2000);
setTimeout(() => recoverRetired().catch(() => {}), 3000);
setTimeout(watchSatellites, 8000);
chrome.alarms?.onAlarm.addListener((a) => a.name === SATELLITE_ALARM && watchSatellites());

// Toolbar button → open the floating menu panel in the top frame.
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs
    .sendMessage(tab.id, { hub: "tab", mod: "core", method: "openPanel" }, { frameId: 0 })
    .catch(() => hubFor("core").injectContent(tab.id));
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
  // install / update / reload: pages already open get the content script now (no F5); the copy a previous version
  // left there is an orphan and takes its DOM out (core/content.js)
  if (reason === "install" || reason === "update") injectIntoOpenTabs(chrome, { files: ["content.js"], allFrames: true });
  watchSatellites();
});
