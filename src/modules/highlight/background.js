// Service-worker side of the highlight module.
// Records are written by content / sidebar / library straight into the store module
// (backgrounds can't call each other). Here: tab & frame identity, quick-highlighter state per tab,
// a per-tab frame registry (jump to a highlight in an iframe, anchored/orphan status for the
// sidebar), context menus, the library page and the AI endpoint (network stays out of pages).
import { normalizeUrl } from "./url.js";
import { buildMessages, parseReply, endpointOf, headersOf } from "./ai.js";

let hub = null;
const QUICK = "highlight:quick"; // chrome.storage.session { [tabId]: bool }
const FRAMES = (tabId) => `highlight:frames:${tabId}`; // { [frameId]: { frame, anchored, orphans, at } }
const LIBRARY = "modules/highlight/library.html";

const session = chrome.storage.session;

async function getQuick(tabId) {
  const map = (await session.get(QUICK))[QUICK] ?? {};
  if (tabId in map) return map[tabId];
  return !!(await hub.getSettings()).quickDefault;
}

async function setQuick(tabId, on) {
  await withLock(QUICK, async () => {
    const map = (await session.get(QUICK))[QUICK] ?? {};
    map[tabId] = !!on;
    await session.set({ [QUICK]: map });
  });
  await hub.sendTab(tabId, "quick", { on: !!on }).catch(() => {});
  return !!on;
}

// serialize read-modify-write of session entries per tab (frames report concurrently)
const locks = new Map();
function withLock(k, fn) {
  const prev = locks.get(k) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(k, next.catch(() => {}));
  return next;
}

async function frames(tabId) {
  return (await session.get(FRAMES(tabId)))[FRAMES(tabId)] ?? {};
}

// ---------- context menus ----------

const MENUS = [
  { id: "lh-hl-selection", title: "Highlight đoạn đã chọn", contexts: ["selection"] },
  { id: "lh-hl-image", title: "Highlight ảnh này", contexts: ["image"] },
  { id: "lh-hl-bookmark", title: "Lưu / bỏ lưu trang (bookmark)", contexts: ["page"] },
];

const quiet = () => void chrome.runtime.lastError;

async function syncMenus() {
  if (!chrome.contextMenus) return;
  const s = await hub.getSettings();
  const want = s.enabled !== false && s.contextMenu !== false;
  for (const m of MENUS) {
    await new Promise((ok) => chrome.contextMenus.remove(m.id, () => (quiet(), ok())));
    if (want) chrome.contextMenus.create({ ...m, documentUrlPatterns: ["http://*/*", "https://*/*", "file:///*"] }, quiet);
  }
}

function onMenu(info, tab) {
  if (!tab?.id || !info.menuItemId?.startsWith?.("lh-hl-")) return;
  const frameId = info.frameId ?? 0;
  if (info.menuItemId === "lh-hl-selection") hub.sendTab(tab.id, "highlightSelection", {}, frameId).catch(() => {});
  if (info.menuItemId === "lh-hl-image") hub.sendTab(tab.id, "highlightImage", { src: info.srcUrl }, frameId).catch(() => {});
  if (info.menuItemId === "lh-hl-bookmark") hub.sendTab(tab.id, "bookmark", {}, 0).catch(() => {});
}

// ---------- AI ----------

async function aiConfig() {
  const s = await hub.getSettings();
  const sec = await hub.getSecret();
  return { s, key: sec.apiKey ?? "" };
}

const DEFAULT_BASE = "https://api.openai.com/v1";

async function chat(messages, { maxTokens = 900 } = {}) {
  const { s, key } = await aiConfig();
  if (!key && (s.aiBaseUrl || DEFAULT_BASE) === DEFAULT_BASE) throw new Error("Chưa cấu hình AI (Cài đặt › Highlight › AI).");
  const res = await fetch(endpointOf(s), {
    method: "POST",
    headers: headersOf(s, key),
    body: JSON.stringify({ model: s.aiModel, messages, max_tokens: maxTokens, temperature: 0.3 }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
  return { text: parseReply(body), model: s.aiModel };
}

export default {
  init(h) {
    hub = h;
    chrome.contextMenus?.onClicked.addListener(onMenu);
    syncMenus().catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && changes["m:highlight"]) syncMenus().catch(() => {});
    });
    // a new document in the tab: its frames will report again
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status === "loading") withLock(tabId, () => session.remove(FRAMES(tabId))).catch(() => {});
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      withLock(tabId, () => session.remove(FRAMES(tabId))).catch(() => {});
      withLock(QUICK, async () => {
        const map = (await session.get(QUICK))[QUICK] ?? {};
        if (tabId in map) {
          delete map[tabId];
          await session.set({ [QUICK]: map });
        }
      }).catch(() => {});
    });
  },
  handlers: {
    /** Who is calling: page key (normalized top URL), this frame's key, quick state. */
    async whereAmI({ index = -1, href, title } = {}, sender) {
      const top = sender.frameId === 0;
      const tabUrl = (top ? href : null) || sender.tab?.url || href || sender.url || "";
      let frame = "";
      if (!top) {
        const u = sender.url || "";
        frame = /^(about|data|blob|javascript):/.test(u) ? `${u.split("#")[0]}#${index}` : normalizeUrl(u);
      }
      const tabId = sender.tab?.id;
      return {
        key: normalizeUrl(tabUrl),
        url: tabUrl,
        title: (top ? title : sender.tab?.title) || "",
        frame,
        tabId,
        frameId: sender.frameId,
        quick: tabId == null ? false : await getQuick(tabId),
      };
    },
    getQuick: (_, sender) => getQuick(sender.tab?.id),
    setQuick: ({ on }, sender) => setQuick(sender.tab.id, on),

    /** A frame reports which of its highlights are anchored / orphaned. */
    async frameState({ frame, anchored = [], orphans = [] }, sender) {
      const tabId = sender.tab?.id;
      if (tabId == null) return false;
      await withLock(tabId, async () => {
        const all = await frames(tabId);
        all[sender.frameId] = { frame, anchored, orphans, at: Date.now() };
        await session.set({ [FRAMES(tabId)]: all });
      });
      if (sender.frameId !== 0) hub.sendTab(tabId, "frameStateChanged", null, 0).catch(() => {});
      return true;
    },
    async tabState(_, sender) {
      const all = await frames(sender.tab?.id);
      const anchored = new Set();
      const orphans = new Set();
      for (const f of Object.values(all)) {
        f.anchored.forEach((id) => anchored.add(id));
        f.orphans.forEach((id) => orphans.add(id));
      }
      return { anchored: [...anchored], orphans: [...orphans].filter((id) => !anchored.has(id)) };
    },
    /** Scroll to a highlight that lives in another frame of the sender's tab. */
    async jump({ id, frame }, sender) {
      const tabId = sender.tab.id;
      const all = await frames(tabId);
      const hits = Object.entries(all)
        .filter(([, f]) => f.frame === (frame ?? "") || f.anchored.includes(id))
        .sort((a, b) => b[1].at - a[1].at);
      for (const [frameId] of hits) {
        const ok = await hub.sendTab(tabId, "jump", { id }, Number(frameId)).catch(() => false);
        if (ok) return true;
      }
      return false;
    },
    toggleSidebar: (_, sender) => hub.sendTab(sender.tab.id, "sidebar", {}, 0),
    /** Top frame changed URL without reloading (SPA): every frame re-reads its highlights. */
    navigated: (_, sender) => hub.sendTab(sender.tab.id, "reload", {}).catch(() => {}),
    openLibrary: ({ q } = {}) => chrome.tabs.create({ url: chrome.runtime.getURL(LIBRARY) + (q ? `#q=${encodeURIComponent(q)}` : "") }).then(() => true),

    // ---- AI (OpenAI-compatible) ----
    async aiStatus() {
      const { s, key } = await aiConfig();
      return { configured: !!key || (s.aiBaseUrl || DEFAULT_BASE) !== DEFAULT_BASE, model: s.aiModel };
    },
    async summarize(p) {
      const { s } = await aiConfig();
      return chat(buildMessages(p, s));
    },
    async aiTest() {
      const t0 = Date.now();
      const r = await chat([{ role: "user", content: "Reply with the single word: OK" }], { maxTokens: 5 });
      return { ok: true, ms: Date.now() - t0, reply: r.text.slice(0, 40), model: r.model };
    },
  },
};
