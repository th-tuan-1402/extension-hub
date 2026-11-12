// Service-worker side of the vocab module: every write to the notebook goes through here
// (save with a meaning snapshot, status / edits, delete, sightings), plus the compact match index
// for content scripts, the per-tab "words on this page" registry, AnkiConnect and the notebook page.
//
// Other modules' background handlers (store, mazii, translate, ipa, furigana) are called in-process
// through hub.callModule.
import { getSettings } from "../../core/settings.js";
import { ITEMS, SIGHTINGS, itemId, normalizeText, shapeItem, shapeSighting, capSightings, cleanPatch, statsOf, ankiNote, clip, isCjk } from "./model.js";
import { normalizeUrl, siteOf } from "./url.js";

let hub = null;
const NOTEBOOK = "modules/vocab/notebook.html";
const COUNT_KEY = "vocab:n"; // chrome.storage.local: number of items (content skips all work at 0)
const HITS = (tabId) => `vocab:hits:${tabId}`; // chrome.storage.session: { [frameId]: { hits: [[id, n]], at } }
const SNAPSHOT_MS = 1500;
const LATE_MS = 8000;

const callMod = (mod, method, payload) => hub.callModule(mod, method, payload);
const store = (m, p) => callMod("store", m, p);
const enabled = async (mod) => (await getSettings(mod)).enabled !== false; // unbuilt modules are stubbed with enabled: false

// ---------- items cache + compact index ----------

let cache = null; // { at, items }
async function allItems(fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < 4000) return cache.items;
  const items = await store("list", { collection: ITEMS });
  cache = { at: Date.now(), items };
  chrome.storage.local.set({ [COUNT_KEY]: items.length }).catch(() => {});
  return items;
}
const invalidate = () => (cache = null);

const compact = (it) => {
  const o = { id: it.id, lang: it.lang, text: it.text, kind: it.kind, status: it.status };
  for (const k of ["pos", "reading", "ipa", "hanviet", "meaning"]) if (it[k]) o[k] = it[k];
  if (it.forms?.length) o.forms = it.forms;
  return o;
};

/** Content index: items of the wanted languages / statuses. */
async function index({ langs, statuses, fresh } = {}) {
  const items = await allItems(fresh);
  const L = langs ? new Set(langs) : null;
  const S = statuses ? new Set(statuses) : null;
  const want = (it) => {
    if (S && !S.has(it.status)) return false;
    if (!L) return true;
    return L.has(it.lang) || (L.has("other") && !isCjk(it.lang) && !["en", "vi"].includes(it.lang));
  };
  return { total: items.length, items: items.filter(want).map(compact) };
}

// ---------- meaning / reading snapshot (never blocks longer than SNAPSHOT_MS) ----------

function snapshotTasks(q) {
  const t = {};
  const text = q.text;
  if (q.lang === "ja") {
    t.mazii = enabled("mazii").then((on) =>
      on
        ? callMod("mazii", "lookup", { text, surface: q.surface }).then((r) => {
            const w = r?.ok && r.words?.[0];
            if (!w) return null;
            const same = normalizeText(w.word, "ja") === normalizeText(text, "ja");
            return { meaning: w.meanings?.[0]?.mean ?? "", hanviet: same ? w.hanviet : "", reading: same ? w.phonetic : "" };
          })
        : null,
    );
  }
  if (q.lang === "en") {
    t.ipa = enabled("ipa").then((on) =>
      on
        ? callMod("ipa", "lookup", { text }).then((r) => {
            const parts = (r?.words ?? []).map((w) => w.ipa?.[0]).filter(Boolean);
            return parts.length && parts.length === (r.words?.length ?? 0) ? { ipa: parts.map((p) => (p.startsWith("/") ? p : `/${p}/`)).join(" ") } : null;
          })
        : null,
    );
  }
  if (q.lang !== "vi") {
    t.translate = enabled("translate").then((on) =>
      on ? callMod("translate", "translate", { text, from: q.lang === "und" ? "auto" : q.lang }).then((r) => (r?.text && normalizeText(r.text, "vi") !== normalizeText(text, "vi") ? { meaning: r.text } : null)) : null,
    );
  }
  return t;
}

/** Combine results; Mazii's meaning beats the machine translation. */
function combine(res) {
  const out = {};
  for (const k of ["translate", "ipa", "mazii"]) for (const [f, v] of Object.entries(res[k] ?? {})) if (v) out[f] = v;
  return out;
}

async function snapshot(q) {
  const tasks = snapshotTasks(q);
  const res = {};
  const settled = Promise.allSettled(
    Object.entries(tasks).map(([k, p]) =>
      p.then((v) => (res[k] = v)).catch(() => (res[k] = null)),
    ),
  );
  let timer;
  await Promise.race([settled, new Promise((ok) => (timer = setTimeout(ok, SNAPSHOT_MS)))]);
  clearTimeout(timer);
  const now = combine(res);
  const done = Object.keys(tasks).every((k) => k in res);
  const late = done ? null : Promise.race([settled, new Promise((ok) => setTimeout(ok, LATE_MS))]).then(() => combine(res));
  return { now, late };
}

// ---------- sightings ----------

function where(p, sender) {
  const top = sender?.frameId === 0 || p?.top;
  const url = (top && p?.url) || sender?.tab?.url || p?.url || "";
  let frame = "";
  if (!top && sender?.url) frame = /^(about|data|blob|javascript):/.test(sender.url) ? sender.url.split("#")[0] : normalizeUrl(sender.url);
  return { url, pageKey: normalizeUrl(url), title: (top ? p?.title : sender?.tab?.title) || p?.title || "", site: siteOf(url), frame };
}

/** hits: [{ id, sentence, form, lang, count? }] → one merge (one store broadcast) for all of them. */
async function recordSightings(hits, w) {
  if (!hits.length) return 0;
  const now = Date.now();
  const records = [];
  for (const h of hits) {
    const existing = await store("list", { collection: SIGHTINGS, key: h.id });
    const sid = shapeSighting(null, { itemId: h.id, pageKey: w.pageKey, frame: w.frame }).id;
    const prev = existing.find((r) => r.id === sid) ?? null;
    const rec = shapeSighting(prev, { itemId: h.id, pageKey: w.pageKey, url: w.url, title: w.title, site: w.site, frame: w.frame, sentence: h.sentence, form: h.form, lang: h.lang, at: now, count: 1 }); // one per page load (not per occurrence)
    const { drop } = capSightings([...existing.filter((r) => r.id !== sid), rec]);
    records.push({ ...rec, collection: SIGHTINGS, createdAt: prev?.createdAt ?? now, updatedAt: now, deleted: false });
    for (const d of drop) records.push({ collection: SIGHTINGS, id: d.id, key: d.key, createdAt: d.createdAt, updatedAt: now, deleted: true, syncExclude: true });
  }
  await store("merge", { records });
  return records.length;
}

// ---------- per-tab hits (panel "Từ trên trang này") ----------

const session = chrome.storage.session;
const locks = new Map();
function withLock(k, fn) {
  const prev = locks.get(k) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(k, next.catch(() => {}));
  return next;
}
const tabFrames = async (tabId) => (await session.get(HITS(tabId)))[HITS(tabId)] ?? {};

// ---------- AnkiConnect ----------

async function anki(action, params = {}) {
  const s = await hub.getSettings();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  let res;
  try {
    res = await fetch(s.ankiUrl || "http://127.0.0.1:8765", { method: "POST", body: JSON.stringify({ action, version: 6, params }), signal: ctl.signal });
  } catch (e) {
    throw new Error(e?.name === "AbortError" ? "AnkiConnect không phản hồi (quá thời gian)." : "Không kết nối được AnkiConnect — Anki đã mở và cài add-on AnkiConnect chưa?");
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`AnkiConnect HTTP ${res.status}${res.status === 403 ? " — thêm origin của extension vào webCorsOriginList của AnkiConnect" : ""}`);
  const body = await res.json();
  if (body.error) throw new Error(`AnkiConnect: ${body.error}`);
  return body.result;
}

// ---------- handlers ----------

async function save({ query, status } = {}, sender) {
  if (!query?.text) throw new Error("Không có từ để lưu");
  const lang = query.lang || "und";
  const id = itemId(lang, query.text);
  const cur = await store("get", { collection: ITEMS, id });
  if (cur) {
    const patch = {};
    if (status && status !== cur.status) patch.status = status;
    const surf = normalizeText(query.surface ?? "", lang);
    if (surf && surf !== cur.text && !(cur.forms ?? []).includes(surf) && (cur.forms?.length ?? 0) < 8) patch.forms = [...(cur.forms ?? []), surf];
    invalidate();
    return Object.keys(patch).length ? store("patch", { collection: ITEMS, id, patch }) : cur;
  }
  const w = where(query, sender);
  const { now, late } = await snapshot({ ...query, lang });
  const rec = shapeItem({ ...query, lang, status, url: w.url || query.url }, now);
  const saved = await store("put", { collection: ITEMS, record: rec });
  invalidate();
  // where it was saved = the first sighting
  recordSightings([{ id: saved.id, sentence: query.sentence, form: query.surface, lang }], w).catch(() => {});
  late?.then(async (more) => {
    const r = await store("get", { collection: ITEMS, id });
    if (!r) return;
    const patch = {};
    for (const k of ["meaning", "reading", "ipa", "hanviet"]) if (more[k] && !r[k]) patch[k] = clip(more[k], k === "meaning" ? 160 : 80);
    if (Object.keys(patch).length) {
      await store("patch", { collection: ITEMS, id, patch });
      invalidate();
    }
  }).catch(() => {});
  return saved;
}

async function remove({ id }) {
  const sightings = await store("list", { collection: SIGHTINGS, key: id });
  const now = Date.now();
  if (sightings.length)
    await store("merge", { records: sightings.map((d) => ({ collection: SIGHTINGS, id: d.id, key: d.key, createdAt: d.createdAt, updatedAt: now, deleted: true, syncExclude: true })) });
  const r = await store("remove", { collection: ITEMS, id });
  invalidate();
  return !!r;
}

export default {
  init(h) {
    hub = h;
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status === "loading") withLock(tabId, () => session.remove(HITS(tabId))).catch(() => {});
    });
    chrome.tabs.onRemoved.addListener((tabId) => withLock(tabId, () => session.remove(HITS(tabId))).catch(() => {}));
  },
  handlers: {
    index,
    /** Popup: is this word in the notebook? → { item, seen } | { item: null } */
    async get({ id }) {
      const item = await store("get", { collection: ITEMS, id });
      if (!item) return { item: null };
      const s = await store("list", { collection: SIGHTINGS, key: id });
      return { item, pages: s.length };
    },
    save,
    async setStatus({ id, status }) {
      const r = await store("patch", { collection: ITEMS, id, patch: cleanPatch({ status }) });
      invalidate();
      return r;
    },
    async update({ id, patch }) {
      const r = await store("patch", { collection: ITEMS, id, patch: cleanPatch(patch) });
      invalidate();
      return r;
    },
    remove,
    /** A frame saw notebook words: [{ id, sentence, form, lang }] (once per page load per item). */
    async sight(p, sender) {
      if (!(await hub.getSettings()).recordSightings) return 0;
      return recordSightings(p?.hits ?? [], where(p, sender));
    },
    /** Notebook / panel: local stats per item. */
    async stats() {
      return Object.fromEntries(Object.entries(statsOf(await store("list", { collection: SIGHTINGS }))).map(([k, v]) => [k, { ...v, sites: [...v.sites] }]));
    },

    // ---- per-tab hits (all frames) ----
    async frameHits({ hits = [] }, sender) {
      const tabId = sender.tab?.id;
      if (tabId == null) return false;
      await withLock(tabId, async () => {
        const all = await tabFrames(tabId);
        if (hits.length) all[sender.frameId] = { hits, at: Date.now() };
        else delete all[sender.frameId];
        await session.set({ [HITS(tabId)]: all });
      });
      hub.sendTab(tabId, "hitsChanged", null, 0).catch(() => {});
      return true;
    },
    async tabHits(_, sender) {
      const all = await tabFrames(sender.tab?.id);
      const by = new Map();
      for (const [frameId, f] of Object.entries(all)) {
        for (const [id, n] of f.hits) {
          const e = by.get(id) ?? { id, count: 0, frames: [] };
          e.count += n;
          e.frames.push(Number(frameId));
          by.set(id, e);
        }
      }
      const items = new Map((await allItems()).map((it) => [it.id, it]));
      return [...by.values()].filter((e) => items.has(e.id)).map((e) => ({ ...e, item: items.get(e.id) }));
    },
    async jump({ id, frameId, n = 0 }, sender) {
      const tabId = sender.tab.id;
      const all = await tabFrames(tabId);
      const frames = frameId != null ? [frameId] : Object.keys(all).filter((f) => all[f].hits.some(([x]) => x === id)).map(Number);
      for (const f of frames) if (await hub.sendTab(tabId, "jump", { id, n }, f).catch(() => false)) return true;
      return false;
    },
    togglePanel: (_, sender) => hub.sendTab(sender.tab.id, "panel", {}, 0),
    /** Menu "Lưu từ": ask every frame of the tab; the one holding a selection saves it. */
    saveSelectionInTab: (_, sender) => hub.sendTab(sender.tab.id, "saveSelection", {}),

    // ---- Japanese: confirm candidates with furigana's tokenizer (one batched call) ----
    /** { cands: [{ text, offset }] } → [token covering text[offset] | null] */
    async jaConfirm({ cands = [] } = {}) {
      const list = cands.slice(0, 1000);
      const texts = [...new Set(list.map((c) => c.text))];
      const res = await callMod("furigana", "tokens", { texts });
      const byText = new Map(texts.map((t, i) => [t, res?.[i] ?? []]));
      return list.map((c) => byText.get(c.text).find((t) => c.offset >= t.start && c.offset < t.end) ?? null);
    },

    openNotebook: ({ q } = {}) => chrome.tabs.create({ url: chrome.runtime.getURL(NOTEBOOK) + (q ? `#q=${encodeURIComponent(q)}` : "") }).then(() => true),

    // ---- AnkiConnect ----
    async ankiTest() {
      const t0 = Date.now();
      const version = await anki("version");
      const decks = await anki("deckNames").catch(() => []);
      return { ok: true, version, ms: Date.now() - t0, decks: decks.length };
    },
    async ankiSend({ ids }) {
      const s = await hub.getSettings();
      if (!s.ankiEnabled) throw new Error("AnkiConnect đang tắt (Cài đặt › Sổ từ).");
      const all = await allItems(true);
      const want = new Set(ids ?? all.map((i) => i.id));
      const items = all.filter((i) => want.has(i.id));
      if (!items.length) return { added: 0, skipped: 0 };
      await anki("createDeck", { deck: s.ankiDeck || "Lens Hub" });
      const notes = [];
      for (const it of items) notes.push(ankiNote(it, s, await store("list", { collection: SIGHTINGS, key: it.id })));
      const can = await anki("canAddNotes", { notes });
      const ok = notes.filter((_, i) => can[i]);
      const res = ok.length ? await anki("addNotes", { notes: ok }) : [];
      const added = res.filter(Boolean).length;
      return { added, skipped: items.length - added };
    },
  },
};
