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

// ---------- open a page and scroll to one of its highlights (openAndJump) ----------

const PENDING = "highlight:pendingJump"; // chrome.storage.session { [tabId]: { id, at } }
const PENDING_MS = 90000; // a page that never anchors the highlight stops waiting

async function setPending(tabId, entry) {
  await withLock(PENDING, async () => {
    const map = (await session.get(PENDING))[PENDING] ?? {};
    if (entry) map[tabId] = entry;
    else delete map[tabId];
    await session.set({ [PENDING]: map });
  });
}

/** A frame reported its anchored highlights: the one a jump waits for is there → scroll to it (once). */
async function settlePending(tabId, frameId, anchored) {
  const map = (await session.get(PENDING))[PENDING] ?? {};
  const p = map[tabId];
  if (!p) return;
  if (Date.now() - p.at > PENDING_MS) return setPending(tabId, null);
  if (!anchored.includes(p.id)) return;
  await setPending(tabId, null);
  await hub.sendTab(tabId, "jump", { id: p.id }, frameId).catch(() => false);
}

/** Scroll to a highlight in the frames of a tab that already show it. */
async function jumpInTab(tabId, id, frame) {
  const all = await frames(tabId);
  const hits = Object.entries(all)
    .filter(([, f]) => f.anchored.includes(id) || f.frame === (frame ?? ""))
    .sort((a, b) => Number(b[1].anchored.includes(id)) - Number(a[1].anchored.includes(id)) || b[1].at - a[1].at);
  for (const [frameId] of hits) {
    const ok = await hub.sendTab(tabId, "jump", { id }, Number(frameId)).catch(() => false);
    if (ok) return true;
  }
  return false;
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
      setPending(tabId, null).catch(() => {});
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
      settlePending(tabId, sender.frameId, anchored).catch(() => {});
      return true;
    },
    /**
     * Open the page of a highlight and scroll to it once it is anchored there (other modules: board's strings).
     * `tabId` = the tab to navigate (its page is that highlight's page → just scroll); none or `newTab` → a new tab
     * (next to `tabId` when given). → { ok, tabId, waiting? } | { ok: false, reason: "missing" }
     */
    async openAndJump({ id, tabId, newTab = false, active = true } = {}, sender) {
      const rec = await hub.callModule("store", "get", { collection: "highlight.items", id });
      if (!rec) return { ok: false, reason: "missing" };
      tabId ??= sender?.tab?.id;
      let tab = tabId != null ? await chrome.tabs.get(tabId).catch(() => null) : null;
      if (tab && !newTab && normalizeUrl(tab.url) === rec.key && (await jumpInTab(tab.id, id, rec.frame))) return { ok: true, tabId: tab.id };
      const url = rec.url || rec.key;
      if (tab && !newTab) tab = await chrome.tabs.update(tab.id, { url, active: true });
      else tab = await chrome.tabs.create({ url, active, ...(tab ? { index: tab.index + 1, openerTabId: tab.id } : {}) });
      await setPending(tab.id, { id, at: Date.now() });
      return { ok: true, tabId: tab.id, waiting: true };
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
    /** Generic chat for other modules (board: AI-suggested strings) through the endpoint set up here. → { text, model } */
    async aiChat({ messages, maxTokens = 900 } = {}) {
      if (!Array.isArray(messages) || !messages.length) throw new Error("Thiếu nội dung gửi AI.");
      const clean = messages.slice(0, 20).map((m) => ({ role: ["system", "user", "assistant"].includes(m?.role) ? m.role : "user", content: String(m?.content ?? "").slice(0, 30000) }));
      return chat(clean, { maxTokens: Math.min(Math.max(Number(maxTokens) || 900, 16), 4000) });
    },
    async aiTest() {
      const t0 = Date.now();
      const r = await chat([{ role: "user", content: "Reply with the single word: OK" }], { maxTokens: 5 });
      return { ok: true, ms: Date.now() - t0, reply: r.text.slice(0, 40), model: r.model };
    },
  },
};
