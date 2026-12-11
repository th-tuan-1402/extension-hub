// Service-worker side of the board module: the string index (refKey → links, rebuilt when board.links changes),
// card resolution (what a string end shows), connecting / editing strings, following a string (open the other end,
// with a per-tab trail to come back), and the string "held" across pages (cầm chỉ).
import { LINKS, SOURCES, buildIndex, cardOf, isRef, otherEnd, pairKey, refKey, sameRef, scoreCard, shapeLink, linkPatch } from "./model.js";

let hub = null;
const store = (m, p) => hub.callModule("store", m, p);
const session = chrome.storage.session;

const TRAIL = "board:trail"; // session { [tabId]: { entries: [{ ref, url, title }], show } }
const THREAD = "board:thread"; // session { ref, card, at } — the string being held
const TRAIL_MAX = 20;

// ---------- serialized read-modify-write of session entries ----------

const locks = new Map();
function withLock(k, fn) {
  const prev = locks.get(k) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(k, next.catch(() => {}));
  return next;
}
const getS = async (k) => (await session.get(k))[k];

// ---------- index ----------

let index = null; // Promise<{ byId: Map, by: Map refKey → link[] }>
function getIndex() {
  index ??= store("list", { collection: LINKS }).then((list) => ({ byId: new Map(list.map((l) => [l.id, l])), by: buildIndex(list) }));
  index.catch(() => (index = null));
  return index;
}
const invalidate = () => (index = null);

// ---------- cards ----------

async function resolve(ref) {
  if (!isRef(ref)) return cardOf(ref, null);
  const rec = await store("get", { collection: ref.c, id: ref.id }).catch(() => null);
  return cardOf(ref, rec);
}

/** Links of one ref with the other end resolved: [{ id, kind, label, note, dir, other }]. */
async function linksOf(ref) {
  const { by } = await getIndex();
  const key = refKey(ref);
  const list = by.get(key) ?? [];
  const cache = new Map();
  return Promise.all(
    list.map(async (l) => {
      const o = otherEnd(l, key);
      const k = refKey(o.ref);
      if (!cache.has(k)) cache.set(k, resolve(o.ref));
      return { id: l.id, kind: l.kind, label: l.label ?? "", note: l.note ?? "", dir: o.dir, other: await cache.get(k), createdAt: l.createdAt };
    }),
  );
}

async function connect({ a, b, kind, label, note }) {
  const rec = shapeLink({ a, b, kind, label, note });
  const { by } = await getIndex();
  const pk = pairKey(rec.a, rec.b);
  const dup = (by.get(refKey(rec.a)) ?? []).find((l) => pairKey(l.a, l.b) === pk);
  if (dup) return { link: dup, created: false };
  const link = await store("put", { collection: LINKS, record: rec });
  invalidate();
  return { link, created: true };
}

// ---------- following a string ----------

async function navigate(url, { tabId, newTab }) {
  const tab = tabId != null ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (tab && !newTab) return chrome.tabs.update(tab.id, { url, active: true });
  return chrome.tabs.create({ url, ...(tab ? { index: tab.index + 1, openerTabId: tab.id } : {}) });
}

/** Where a card lives (page, editor, board) for the non-highlight ends. */
function urlOf(card) {
  if (card.type === "shot") return chrome.runtime.getURL(`modules/capture/editor.html?id=${encodeURIComponent(card.ref.id)}`);
  if (card.type === "note" || card.type === "frame") return chrome.runtime.getURL(`modules/board/board.html#b=${encodeURIComponent(card.boardId)}&pin=${encodeURIComponent(card.ref.id)}`);
  return card.url || "";
}

/** Open one end. → { ok, tabId, waiting?, same? } */
async function go(ref, { tabId, newTab }) {
  if (ref.c === "highlight.items") {
    const r = await hub.callModule("highlight", "openAndJump", { id: ref.id, tabId, newTab }).catch((e) => ({ ok: false, reason: String(e?.message ?? e) }));
    if (r?.ok) return { ok: true, tabId: r.tabId, waiting: !!r.waiting, same: !r.waiting && r.tabId === tabId };
  }
  const card = await resolve(ref);
  const url = urlOf(card);
  if (!url) return { ok: false, reason: card.type === "missing" ? "missing" : "nowhere" };
  const tab = await navigate(url, { tabId, newTab });
  return { ok: true, tabId: tab.id, waiting: true };
}

async function trailOf(tabId) {
  return ((await getS(TRAIL)) ?? {})[tabId] ?? { entries: [], show: false };
}
async function setTrail(tabId, t) {
  await withLock(TRAIL, async () => {
    const all = (await getS(TRAIL)) ?? {};
    if (t) all[tabId] = t;
    else delete all[tabId];
    await session.set({ [TRAIL]: all });
  });
}

/** Tell the tab's top frame to show its trail bar (the content script may still be starting: retry a few times). */
async function showTrail(tabId, tries = 6) {
  const t = await trailOf(tabId);
  if (!t.entries.length) return;
  for (let i = 0; i < tries; i++) {
    const ok = await hub.sendTab(tabId, "trail", { entries: t.entries }, 0).catch(() => false);
    if (ok) return setTrail(tabId, { ...t, show: false });
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function follow({ ref, from, newTab = false } = {}, sender) {
  if (!isRef(ref)) throw new Error("Đầu dây không hợp lệ.");
  const s = await hub.getSettings();
  const tab = sender?.tab ?? null;
  const tabId = tab?.id;
  const inNew = newTab || s.openIn === "new" || tabId == null;
  const keep = s.trail && isRef(from) && tabId != null;
  const prev = keep ? await trailOf(tabId) : null;
  const entries = keep ? [...prev.entries, { ref: from, url: tab.url ?? "", title: tab.title ?? "" }].slice(-TRAIL_MAX) : [];
  // this tab navigates: the trail must be there before its new page completes loading (tabs.onUpdated → showTrail)
  if (keep && !inNew) await setTrail(tabId, { entries, show: true });
  const res = await go(ref, { tabId, newTab: inNew });
  if (!keep) return res;
  if (!res.ok) {
    if (!inNew) await setTrail(tabId, prev.entries.length ? prev : null);
  } else if (res.same) {
    await setTrail(tabId, { entries, show: false });
    await hub.sendTab(tabId, "trail", { entries }, 0).catch(() => {});
  } else if (res.tabId !== tabId) {
    await setTrail(res.tabId, { entries, show: true });
    showTrail(res.tabId, 15).catch(() => {}); // its page may have completed already
  }
  return res;
}

async function back(_, sender) {
  const tabId = sender?.tab?.id;
  if (tabId == null) return { ok: false };
  const t = await trailOf(tabId);
  const last = t.entries.at(-1);
  if (!last) return { ok: false };
  const rest = t.entries.slice(0, -1);
  await setTrail(tabId, rest.length ? { entries: rest, show: true } : null);
  let res = await go(last.ref, { tabId, newTab: false });
  if (!res.ok && last.url) res = { ok: true, tabId: (await navigate(last.url, { tabId })).id, waiting: true };
  if (res.same) await hub.sendTab(tabId, "trail", { entries: rest }, 0).catch(() => {});
  return res;
}

// ---------- the held string ----------

async function setThread(t) {
  if (t) await session.set({ [THREAD]: t });
  else await session.remove(THREAD);
  await hub.broadcast("board:thread", t ?? null);
  return t ?? null;
}

// ---------- search (connect with… / add to a board) ----------

const SEARCHED = ["highlight.items", "highlight.pages", "vocab.items", "board.pins"];

async function search({ q = "", limit = 20, exclude = [], types } = {}) {
  const skip = new Set(exclude.map(refKey));
  const cols = SEARCHED.filter((c) => !types || types.includes(SOURCES[c]) || (c === "highlight.items" && types.includes("image")));
  const out = [];
  for (const c of cols) {
    const list = await store("list", { collection: c }).catch(() => []);
    for (const rec of list) {
      if (c === "highlight.pages" && !rec.bookmarked && !rec.note && !rec.tags?.length) continue; // pages are only worth it when kept
      if (c === "board.pins" && rec.ref) continue; // a card of a source: the source itself is listed
      const card = cardOf({ c, id: rec.id }, rec);
      if (skip.has(card.key)) continue;
      const score = scoreCard(card, q);
      if (score) out.push({ card, score, at: rec.updatedAt ?? 0 });
    }
  }
  out.sort((a, b) => b.score - a.score || b.at - a.at);
  return out.slice(0, limit).map((x) => x.card);
}

export default {
  init(h) {
    hub = h;
    // the store tells the service worker about its own writes (broadcasts don't reach it)
    globalThis.addEventListener?.("lh:store-changed", (e) => {
      const c = e.detail?.collection;
      if (c === LINKS || c == null) invalidate();
    });
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status !== "complete") return;
      trailOf(tabId)
        .then((t) => t.show && showTrail(tabId))
        .catch(() => {});
    });
    chrome.tabs.onRemoved.addListener((tabId) => setTrail(tabId, null).catch(() => {}));
  },
  handlers: {
    /** Strings of the highlights anchored in a frame: { [highlight id]: [link + resolved other end] } (only those with strings). */
    async pageLinks({ ids = [] } = {}) {
      const { by } = await getIndex();
      const out = {};
      for (const id of ids) {
        if (!by.has(refKey({ c: "highlight.items", id }))) continue;
        out[id] = await linksOf({ c: "highlight.items", id });
      }
      return out;
    },
    linksOf: ({ ref }) => linksOf(ref),
    card: ({ ref }) => resolve(ref),
    connect: (p) => connect(p),
    async updateLink({ id, patch }) {
      const cur = await store("get", { collection: LINKS, id });
      if (!cur) throw new Error("Sợi chỉ không còn.");
      const r = await store("patch", { collection: LINKS, id, patch: linkPatch(patch, cur) });
      invalidate();
      return r;
    },
    async removeLink({ id }) {
      await store("remove", { collection: LINKS, id });
      invalidate();
      return true;
    },
    search: (p) => search(p),

    follow: (p, sender) => follow(p, sender),
    back: (p, sender) => back(p, sender),
    async trail(_, sender) {
      return (await trailOf(sender?.tab?.id)).entries;
    },
    clearTrail: (_, sender) => setTrail(sender?.tab?.id, null).then(() => true),

    holding: () => getS(THREAD).then((t) => t ?? null),
    async hold({ ref }) {
      if (!isRef(ref)) throw new Error("Đầu dây không hợp lệ.");
      return setThread({ ref, card: await resolve(ref), at: Date.now() });
    },
    release: () => setThread(null),
    /** Tie the held string to `ref`. → { link, created } */
    async attach({ ref, kind }) {
      const t = await getS(THREAD);
      if (!t) throw new Error("Không cầm sợi chỉ nào.");
      if (sameRef(t.ref, ref)) return { link: null, created: false, same: true };
      const r = await connect({ a: t.ref, b: ref, kind });
      await setThread(null);
      return r;
    },

    setStrings: ({ mode }) => hub.setSettings({ pageStrings: ["off", "faint", "hover"].includes(mode) ? mode : "faint" }).then(() => true),
  },
};
