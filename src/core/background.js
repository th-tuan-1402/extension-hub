// Service worker: thin router. Module logic lives in src/modules/<id>/background.js.
import { BACKGROUND } from "./registry.background.js";
import { META } from "./registry.meta.js";
import { serve } from "./rpc.js";
import { getSettings, setSettings, getSecret, setSecret } from "./settings.js";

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

function hubFor(id) {
  return {
    id,
    offscreen: (method, payload) => offscreen(id, method, payload),
    /** Call another module's background handler in-process (no messaging; sender is empty). */
    callModule: async (mod, method, payload) => {
      const fn = modules[mod]?.handlers?.[method];
      if (!fn) throw new Error(`no handler ${mod}.${method}`);
      return fn(payload, {});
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
    /** Event to every extension page and every tab's content scripts: ctx.onEvent / api.onEvent. */
    broadcast: async (type, payload) => {
      const msg = { hub: "event", type, payload };
      chrome.runtime.sendMessage(msg).catch(() => {});
      for (const t of await chrome.tabs.query({})) chrome.tabs.sendMessage(t.id, msg).catch(() => {});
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
  },
};

const modules = { core, ...BACKGROUND };
for (const [id, m] of Object.entries(modules)) {
  try {
    m.init?.(hubFor(id));
  } catch (e) {
    console.error(`[Lens Hub] init ${id}`, e);
  }
}

serve("call", (mod, method) => modules[mod]?.handlers?.[method]);

// Toolbar button → open the floating menu panel in the top frame.
chrome.action.onClicked.addListener((tab) => {
  chrome.tabs
    .sendMessage(tab.id, { hub: "tab", mod: "core", method: "openPanel" }, { frameId: 0 })
    .catch(() => hubFor("core").injectContent(tab.id));
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") chrome.runtime.openOptionsPage();
});
