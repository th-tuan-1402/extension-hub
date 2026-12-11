// Service-worker side of the board module: the string index (refKey → links, rebuilt when board.links changes),
// card resolution (what a string end shows), connecting / editing strings, following a string (open the other end,
// with a per-tab trail to come back), and the string "held" across pages (cầm chỉ).
import { LINKS, BOARDS, PINS, buildIndex, cardOf, isRef, otherEnd, pairKey, pinCard, pinRef, refKey, sameRef, scoreCard, shapeLink, linkPatch, snapOf } from "./model.js";
import { freeSpot, sizeOf } from "./layout.js";
import { aiMessages, parseAiPicks, relatedOf } from "./related.js";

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
  if ((card.type === "note" || card.type === "frame") && card.boardId) {
    // a note lives on its board: show it there (the board tab is reused), the web page stays
    await openBoard({ boardId: card.boardId, pin: ref.id }, tabId ? { tab: await chrome.tabs.get(tabId).catch(() => null) } : null);
    return { ok: true, board: true };
  }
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
  if (!res.ok || res.board) {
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

const SEARCHED = ["highlight.items", "highlight.pages", "vocab.items", "capture.history", "board.pins"];

async function search({ q = "", limit = 20, exclude = [], types } = {}) {
  const skip = new Set(exclude.map(refKey));
  const out = [];
  for (const c of SEARCHED) {
    const list = await store("list", { collection: c }).catch(() => []);
    for (const rec of list) {
      if (c === "highlight.pages" && !rec.bookmarked && !rec.note && !rec.tags?.length) continue; // pages are only worth it when kept
      if (c === "board.pins" && (rec.ref || rec.kind === "frame")) continue; // a card of a source: the source itself is listed
      const card = cardOf({ c, id: rec.id }, rec);
      if (skip.has(card.key) || (types && !types.includes(card.type))) continue;
      const score = scoreCard(card, q);
      if (score) out.push({ card, score, at: rec.updatedAt ?? 0 });
    }
  }
  out.sort((a, b) => b.score - a.score || b.at - a.at);
  return out.slice(0, limit).map((x) => x.card);
}

// ---------- boards & pins ----------

const ACTIVE = "board:active"; // chrome.storage.local: id of the board pins go to (per device)
const BOARD_PAGE = "modules/board/board.html";

async function boards() {
  const [list, pins] = await Promise.all([store("list", { collection: BOARDS }), store("list", { collection: PINS })]);
  const n = {};
  for (const p of pins) n[p.key] = (n[p.key] ?? 0) + 1;
  return list.sort((a, b) => (a.order ?? a.createdAt ?? 0) - (b.order ?? b.createdAt ?? 0)).map((b) => ({ ...b, pins: n[b.id] ?? 0 }));
}

async function createBoard({ title } = {}) {
  const b = await store("put", { collection: BOARDS, record: { title: String(title ?? "").trim().slice(0, 120) || "Bảng mới", note: "", bg: "cork", order: Date.now() } });
  await chrome.storage.local.set({ [ACTIVE]: b.id });
  return b;
}

/** The board pins go to: the one chosen on this device, else the first, else a new one. */
async function activeBoard() {
  const id = (await chrome.storage.local.get(ACTIVE))[ACTIVE];
  const list = await boards();
  const b = list.find((x) => x.id === id) ?? list[0];
  if (b) {
    if (b.id !== id) await chrome.storage.local.set({ [ACTIVE]: b.id });
    return b;
  }
  return createBoard({ title: "Bảng của tôi" });
}

const rectOfPin = (p) => ({ x: p.x ?? 0, y: p.y ?? 0, w: p.w || sizeOf("quote").w, h: p.h || 150 });

/** Put a card on a board (once per source): ref → a source card; no ref → a free note / frame. → { pin, created } */
async function pinTo({ boardId, ref, kind, text = "", x, y, w, h, color, near, cols } = {}) {
  const board = boardId ? await store("get", { collection: BOARDS, id: boardId }) : await activeBoard();
  if (!board) throw new Error("Bảng không còn.");
  const pins = await store("list", { collection: PINS, key: board.id });
  if (ref) {
    if (!isRef(ref) || ref.c === PINS) throw new Error("Không ghim được thứ này.");
    const dup = pins.find((p) => sameRef(p.ref, ref));
    if (dup) return { pin: dup, board, created: false };
  }
  const card = ref ? await resolve(ref) : null;
  const k = ref ? "card" : kind === "frame" ? "frame" : "note";
  const size = sizeOf(ref ? card.type : k);
  const pw = w ?? size.w;
  const ph = h ?? size.h;
  let at = x != null && y != null ? { x: Math.round(x), y: Math.round(y) } : null;
  if (!at) {
    const obstacles = pins.filter((p) => p.kind !== "frame").map(rectOfPin);
    let start = near ?? { x: 40, y: 40 };
    if (!near && obstacles.length) start = { x: 40, y: Math.max(...obstacles.map((r) => r.y)) }; // below the lowest row
    at = freeSpot(obstacles, { w: pw, h: ph }, start, cols ?? 6);
  }
  const rec = { key: board.id, kind: k, x: at.x, y: at.y, w: pw, h: ph };
  if (ref) {
    rec.ref = { c: ref.c, id: ref.id };
    rec.snap = snapOf(card);
  } else {
    rec.text = String(text ?? "").slice(0, 4000);
    rec.color = color ?? (k === "note" ? "#fff3a3" : "");
  }
  const pin = await store("put", { collection: PINS, record: rec });
  return { pin, board, created: true };
}

/** Cards of a board with what they show. */
async function pinsOf({ boardId }) {
  const pins = await store("list", { collection: PINS, key: boardId });
  return Promise.all(
    pins.map(async (p) => {
      const live = p.ref ? await resolve(p.ref) : cardOf({ c: PINS, id: p.id }, p);
      return { pin: p, card: pinCard(p, live) };
    }),
  );
}

/** Strings between cards of a board, and per card the strings that leave the board. */
async function boardLinks({ boardId }) {
  const pins = await store("list", { collection: PINS, key: boardId });
  const on = new Map(pins.map((p) => [refKey(pinRef(p)), p.id]));
  const { by } = await getIndex();
  const inside = new Map();
  const outside = {};
  for (const [k, pinId] of on) {
    for (const l of by.get(k) ?? []) {
      const o = otherEnd(l, k);
      const otherPin = on.get(refKey(o.ref));
      if (otherPin) inside.set(l.id, { ...l, pa: on.get(refKey(l.a)), pb: on.get(refKey(l.b)) });
      else (outside[pinId] ??= []).push(l.id);
    }
  }
  return { links: [...inside.values()], outside };
}

/** Tombstones for a pin, and for the strings of a free note / frame (they die with it). */
async function unpin({ id }) {
  const p = await store("get", { collection: PINS, id });
  if (!p) return false;
  await store("remove", { collection: PINS, id });
  if (!p.ref) {
    const { by } = await getIndex();
    for (const l of by.get(refKey({ c: PINS, id })) ?? []) await store("remove", { collection: LINKS, id: l.id });
    invalidate();
  }
  return true;
}

async function openBoard({ boardId, pin } = {}, sender) {
  const id = boardId ?? (await activeBoard()).id;
  const url = chrome.runtime.getURL(`${BOARD_PAGE}#b=${encodeURIComponent(id)}${pin ? `&pin=${encodeURIComponent(pin)}` : ""}`);
  const page = chrome.runtime.getURL(BOARD_PAGE);
  const open = (await chrome.tabs.query({})).find((t) => t.url?.startsWith(page));
  if (open) {
    await chrome.tabs.update(open.id, { url, active: true });
    await chrome.windows.update(open.windowId, { focused: true }).catch(() => {});
    return true;
  }
  await chrome.tabs.create({ url, ...(sender?.tab ? { index: sender.tab.index + 1 } : {}) });
  return true;
}

// ---------- related: suggestions (same tag, same saved word, same board) and AI picks ----------

let pool = null; // Promise<{ cards, words, boardsOf }> — every card that can be suggested; dropped on writes
const POOLED = new Set(["highlight.items", "highlight.pages", "vocab.items", "board.pins", "board.boards"]);

function getPool() {
  pool ??= (async () => {
    const [items, pages, vocab, pins, bs] = await Promise.all(
      ["highlight.items", "highlight.pages", "vocab.items", PINS, BOARDS].map((c) => store("list", { collection: c }).catch(() => [])),
    );
    const cards = [
      ...items.map((r) => cardOf({ c: "highlight.items", id: r.id }, r)),
      ...pages.filter((r) => r.bookmarked || r.note || r.tags?.length).map((r) => cardOf({ c: "highlight.pages", id: r.id }, r)),
      ...vocab.map((r) => cardOf({ c: "vocab.items", id: r.id }, r)),
      ...pins.filter((p) => !p.ref && p.kind !== "frame" && (p.text ?? "").trim()).map((p) => cardOf({ c: PINS, id: p.id }, p)),
    ];
    const title = new Map(bs.map((b) => [b.id, b.title]));
    const boardsOf = new Map();
    for (const p of pins) {
      const t = title.get(p.key);
      if (!t) continue;
      const k = refKey(pinRef(p));
      boardsOf.set(k, [...(boardsOf.get(k) ?? []), t]);
    }
    return { cards, words: vocab.map((r) => r.text).filter(Boolean), boardsOf };
  })().catch((e) => {
    pool = null;
    throw e;
  });
  return pool;
}

async function related({ ref, limit = 5 } = {}) {
  if (!isRef(ref)) return [];
  const s = await hub.getSettings();
  if (s.suggest === false) return [];
  const [src, p, { by }] = await Promise.all([resolve(ref), getPool(), getIndex()]);
  if (src.type === "missing") return [];
  const skip = new Set([src.key]);
  for (const l of by.get(src.key) ?? []) skip.add(refKey(otherEnd(l, src.key).ref));
  return relatedOf(src, p.cards, { words: p.words, boardsOf: p.boardsOf, skip, limit }).map(({ card, why, kind }) => ({ card, why, kind }));
}

/** Ask the AI (highlight module's OpenAI-compatible endpoint) which cards relate to `ref`. */
async function aiSuggest({ ref, boardId, max = 20 } = {}) {
  if (!isRef(ref)) throw new Error("Thẻ không hợp lệ.");
  const [src, p, { by }] = await Promise.all([resolve(ref), getPool(), getIndex()]);
  const skip = new Set([src.key]);
  for (const l of by.get(src.key) ?? []) skip.add(refKey(otherEnd(l, src.key).ref));
  const cands = [];
  const add = (c) => c && c.type !== "missing" && c.type !== "frame" && !skip.has(c.key) && cands.length < max && (skip.add(c.key), cands.push(c));
  // the other cards of this board first, then the best plain suggestions, then the latest highlights / words
  if (boardId) for (const { card } of await pinsOf({ boardId })) add(card);
  for (const r of relatedOf(src, p.cards, { words: p.words, boardsOf: p.boardsOf, skip: new Set(skip), limit: 10 })) add(r.card);
  for (const c of [...p.cards].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) add(c);
  if (!cands.length) return [];
  const s = await hub.getSettings();
  const r = await hub.callModule("highlight", "aiChat", { messages: aiMessages(src, cands, { lang: s.aiLanguage || "Tiếng Việt" }), maxTokens: 700 });
  return parseAiPicks(r?.text, cands).map(({ card, kind, reason }) => ({ card, kind, why: reason ? `✨ ${reason}` : "✨ AI gợi ý" }));
}

export default {
  init(h) {
    hub = h;
    // the store tells the service worker about its own writes (broadcasts don't reach it)
    globalThis.addEventListener?.("lh:store-changed", (e) => {
      const c = e.detail?.collection;
      if (c === LINKS || c == null) invalidate();
      if (c == null || POOLED.has(c)) pool = null;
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

    // ---- boards (the board page, and "pin" from web pages) ----
    boards: () => boards(),
    createBoard: (p) => createBoard(p),
    async updateBoard({ id, patch = {} }) {
      const out = {};
      if ("title" in patch) out.title = String(patch.title ?? "").trim().slice(0, 120) || "Bảng";
      if ("note" in patch) out.note = String(patch.note ?? "").slice(0, 4000);
      if ("bg" in patch) out.bg = ["cork", "plain", "dark"].includes(patch.bg) ? patch.bg : "cork";
      return store("patch", { collection: BOARDS, id, patch: out });
    },
    async removeBoard({ id }) {
      for (const p of await store("list", { collection: PINS, key: id })) await unpin({ id: p.id });
      await store("remove", { collection: BOARDS, id });
      const cur = (await chrome.storage.local.get(ACTIVE))[ACTIVE];
      if (cur === id) await chrome.storage.local.remove(ACTIVE);
      return true;
    },
    activeBoard: () => activeBoard(),
    setActive: ({ id }) => chrome.storage.local.set({ [ACTIVE]: id }).then(() => true),
    pins: (p) => pinsOf(p),
    boardLinks: (p) => boardLinks(p),
    pin: (p) => pinTo(p),
    async updatePin({ id, patch = {} }) {
      const out = {};
      for (const k of ["x", "y", "w", "h"]) if (k in patch && Number.isFinite(Number(patch[k]))) out[k] = Math.round(Number(patch[k]));
      if ("text" in patch) out.text = String(patch.text ?? "").slice(0, 4000);
      if ("color" in patch) out.color = String(patch.color ?? "").slice(0, 20);
      return store("patch", { collection: PINS, id, patch: out });
    },
    /** Several cards moved at once (a frame with its cards): one write each, positions only. */
    async movePins({ moves = [] }) {
      for (const m of moves) if (m?.id && Number.isFinite(m.x) && Number.isFinite(m.y)) await store("patch", { collection: PINS, id: m.id, patch: { x: Math.round(m.x), y: Math.round(m.y) } });
      return true;
    },
    unpin: (p) => unpin(p),
    openBoard: (p, sender) => openBoard(p, sender),
    /** From a web page: pin a highlight to the active board. → { board: { id, title }, created } */
    async pinToActive({ ref }) {
      const r = await pinTo({ ref });
      return { board: { id: r.board.id, title: r.board.title }, pin: r.pin.id, created: r.created };
    },

    related: (p) => related(p),
    aiSuggest: (p) => aiSuggest(p),
    setStrings: ({ mode }) => hub.setSettings({ pageStrings: ["off", "faint", "hover"].includes(mode) ? mode : "faint" }).then(() => true),
  },
};
