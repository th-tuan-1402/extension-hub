// Service-worker side of the vocab module: every write to the notebook goes through here
// (save with a meaning snapshot, status / edits, delete, sightings), plus the compact match index
// for content scripts, the per-tab "words on this page" registry, AnkiConnect and the notebook page.
//
// Other modules' background handlers (store, mazii, translate, ipa, furigana) are called in-process
// through hub.callModule.
import { getSettings } from "../../core/settings.js";
import { jaSegments } from "../../core/lang.js";
import { ITEMS, SIGHTINGS, itemId, normalizeText, shapeItem, shapeSighting, capSightings, cleanPatch, statsOf, ankiNote, clip, isCjk, notebookMatcher } from "./model.js";
import { normalizeUrl, siteOf } from "./url.js";
import { CANDIDATES, IGNORED, matchRules, sightAllowed, mergeRules, extractCandidates, pickCandidates, isJaSentence, levelsFrom, commonFrom } from "./collect.js";
import { hash } from "./model.js";
import { spansOf, notebookMeanings, lookupIn, shortMeaning, mtWorthy, meaningOfTranslation, meaningSegments, MT_CODE } from "./meaning.js";

let hub = null;
const NOTEBOOK = "modules/vocab/notebook.html";
const COUNT_KEY = "vocab:n"; // chrome.storage.local: number of items (content skips all work at 0)
const HITS = (tabId) => `vocab:hits:${tabId}`; // chrome.storage.session: { [frameId]: { hits: [[id, n]], at } }
const SNAPSHOT_MS = 1500;
const LATE_MS = 8000;

const callMod = (mod, method, payload) => hub.callModule(mod, method, payload);
/** furigana's tokens, or Intl.Segmenter words when the furigana module (a satellite) is not installed / off. */
const furiganaTokens = (texts) => callMod("furigana", "tokens", { texts }).catch(() => texts.map((t) => jaSegments(t)));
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
  const url0 = (top && p?.url) || sender?.tab?.url || p?.url || "";
  const url = /^(https?|file):/i.test(url0) ? url0 : ""; // not extension pages (notebook / options)
  let frame = "";
  if (!top && sender?.url) frame = /^(about|data|blob|javascript):/.test(sender.url) ? sender.url.split("#")[0] : normalizeUrl(sender.url);
  return { url, pageKey: normalizeUrl(url), title: (top ? p?.title : sender?.tab?.title) || p?.title || "", site: siteOf(url), frame };
}

// once per page load per (tab, frame, page, item): the marker and the collector may both report
const sighted = new Map(); // "tab|frame|pageKey" → Set(itemId)
function freshHits(hits, w, sender) {
  const tabId = sender?.tab?.id;
  if (tabId == null) return hits;
  const k = `${tabId}|${sender.frameId ?? 0}|${w.pageKey}`;
  const set = sighted.get(k) ?? new Set();
  sighted.set(k, set);
  return hits.filter((h) => !set.has(h.id) && set.add(h.id));
}
const forgetTab = (tabId) => {
  for (const k of sighted.keys()) if (k.startsWith(`${tabId}|`)) sighted.delete(k);
};

/** hits: [{ id, sentence, form, lang }] → one merge (one store broadcast) for all of them. */
async function recordSightings(hits0, w, sender) {
  const hits = freshHits(hits0, w, sender);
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


/** Sightings on pages outside the rules (the page a word was saved from is kept). dryRun → only count. */
async function pruneSightings({ dryRun = false } = {}) {
  const s = await hub.getSettings();
  const [all, items] = await Promise.all([store("list", { collection: SIGHTINGS }), allItems(true)]);
  const savedFrom = new Map(items.map((it) => [it.id, normalizeUrl(it.url ?? "")]));
  const drop = all.filter((x) => !x.deleted && !matchRules(x.url ?? "", s.rules ?? []).length && savedFrom.get(x.key) !== (x.page ?? normalizeUrl(x.url ?? "")));
  if (!dryRun && drop.length) {
    const now = Date.now();
    await store("merge", { records: drop.map((d) => ({ collection: SIGHTINGS, id: d.id, key: d.key, createdAt: d.createdAt, updatedAt: now, deleted: true, syncExclude: true })) });
  }
  return { count: drop.length, total: all.filter((x) => !x.deleted).length };
}

// ---------- bulk actions (notebook) ----------

/** Meaning / reading / IPA / Hán Việt for one item, waiting for every provider (≤ LATE_MS). */
async function fullSnapshot(q) {
  const res = {};
  const tasks = snapshotTasks(q);
  const settled = Promise.allSettled(Object.entries(tasks).map(([k, p]) => p.then((v) => (res[k] = v)).catch(() => (res[k] = null))));
  let timer;
  await Promise.race([settled, new Promise((ok) => (timer = setTimeout(ok, LATE_MS)))]);
  clearTimeout(timer);
  return combine(res);
}

/**
 * ids + op: "remove" | "status" (status) | "tags" (tags: added) | "translate" (overwrite: replace
 * existing meaning…; otherwise only empty fields are filled). The notebook sends small chunks.
 * → { done, changed, failed }
 */
async function bulk({ ids = [], op, status, tags = [], overwrite = false } = {}) {
  const out = { done: 0, changed: 0, failed: 0 };
  const list = [...new Set(ids)].slice(0, 500);
  const one = async (id) => {
    try {
      if (op === "remove") {
        if (await remove({ id })) out.changed++;
      } else if (op === "status") {
        const p = cleanPatch({ status });
        if (!p.status) throw new Error("bad status");
        await store("patch", { collection: ITEMS, id, patch: p });
        out.changed++;
      } else if (op === "tags") {
        const cur = await store("get", { collection: ITEMS, id });
        const add = tags.map((t) => String(t).trim().replace(/^#/, "")).filter(Boolean);
        if (cur && add.some((t) => !(cur.tags ?? []).includes(t))) {
          await store("patch", { collection: ITEMS, id, patch: { tags: [...new Set([...(cur.tags ?? []), ...add])] } });
          out.changed++;
        }
      } else if (op === "translate") {
        const cur = await store("get", { collection: ITEMS, id });
        if (!cur) return;
        const got = await fullSnapshot({ text: cur.text, lang: cur.lang, surface: cur.text, sentence: cur.sentence });
        const patch = {};
        for (const k of ["meaning", "reading", "ipa", "hanviet"]) {
          const v = got[k] && clip(got[k], k === "meaning" ? 160 : 80);
          if (v && (overwrite || !cur[k]) && v !== cur[k]) patch[k] = v;
        }
        if (Object.keys(patch).length) {
          await store("patch", { collection: ITEMS, id, patch });
          out.changed++;
        } else if (!got.meaning && !cur.meaning) out.failed++;
      } else throw new Error(`unknown op ${op}`);
    } catch {
      out.failed++;
    } finally {
      out.done++;
    }
  };
  const width = op === "translate" ? 3 : 8;
  for (let i = 0; i < list.length; i += width) await Promise.all(list.slice(i, i + width).map(one));
  invalidate();
  return out;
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

// ---------- auto-collection by URL rules ----------

let data = null; // Promise<{ levels, common }>
function collectData() {
  data ??= Promise.all([
    fetch(chrome.runtime.getURL("modules/vocab/data/kanji-jlpt.json")).then((r) => (r.ok ? r.json() : null)).then(levelsFrom).catch(() => null),
    fetch(chrome.runtime.getURL("modules/vocab/data/en-common.txt")).then((r) => (r.ok ? r.text() : "")).then(commonFrom).catch(() => null),
  ]).then(([levels, common]) => ({ levels: levels && Object.keys(levels).length ? levels : null, common }));
  return data;
}

// ---------- "Nghĩa" annotation layers (ja / en / zh / ko .meaning) ----------
// Saved notebook meaning first; otherwise a machine translation of the word (translate module),
// cached in chrome.storage.local (MT_KEY). Missing translations load in the background: the layer
// answers `partial` and the annotate engine asks again.

const MT_KEY = "vocab:mt"; // { "<from>><to>:<word>": meaning ("" = nothing useful) }
const MT_MAX = 5000;
const MT_WAIT_MS = 1500; // a layer call waits at most this long for new translations
const MT_FAIL_MS = 10 * 60000; // a failed word is not retried for this long
const MT_WORKERS = 3;
const MT_QUEUE_MAX = 400;

const mt = {
  map: null, // Map, insertion order = age
  loading: null,
  failed: new Map(), // key → time
  queue: [],
  queued: new Set(),
  waiters: new Map(), // key → [resolve]
  running: 0,
  saveTimer: 0,
  key: (from, to, w) => `${from}>${to}:${w}`,
  async ready() {
    if (this.map) return;
    this.loading ??= chrome.storage.local.get(MT_KEY).then((r) => (this.map = new Map(Object.entries(r[MT_KEY] ?? {}))));
    await this.loading;
  },
  /** string | undefined (not known yet) — a recent failure counts as "" */
  get(k) {
    if (this.map.has(k)) return this.map.get(k);
    const f = this.failed.get(k);
    if (f && Date.now() - f < MT_FAIL_MS) return "";
    return undefined;
  },
  set(k, v) {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > MT_MAX) this.map.delete(this.map.keys().next().value);
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => chrome.storage.local.set({ [MT_KEY]: Object.fromEntries(this.map) }).catch(() => {}), 1000);
  },
  done(k) {
    this.queued.delete(k);
    for (const r of this.waiters.get(k) ?? []) r();
    this.waiters.delete(k);
  },
  /** Queue words; resolves when they are all in or after `ms`. */
  want(jobs, ms) {
    const waits = [];
    for (const j of jobs) {
      if (!this.queued.has(j.k)) {
        if (this.queue.length >= MT_QUEUE_MAX) continue;
        this.queued.add(j.k);
        this.queue.push(j);
      }
      waits.push(new Promise((ok) => this.waiters.set(j.k, [...(this.waiters.get(j.k) ?? []), ok])));
    }
    this.pump();
    let t;
    return Promise.race([Promise.all(waits), new Promise((ok) => (t = setTimeout(ok, ms)))]).finally(() => clearTimeout(t));
  },
  pump() {
    while (this.running < MT_WORKERS && this.queue.length) {
      const j = this.queue.shift();
      if (!j) break;
      this.running++;
      callMod("translate", "translate", { text: j.word, from: j.from, to: j.to })
        .then((r) => this.set(j.k, meaningOfTranslation(j.word, r)))
        .catch(() => this.failed.set(j.k, Date.now()))
        .finally(() => {
          this.running--;
          this.done(j.k);
          this.pump();
        });
    }
  },
  clear() {
    this.map = new Map();
    this.failed.clear();
    return chrome.storage.local.remove(MT_KEY);
  },
};

const baseOf = (l) => String(l ?? "").toLowerCase().split("-")[0];

/**
 * Layer "<lang>.meaning": { texts, lang, opts: { source, to, maxLen, skipCommon }, filter: { statuses } | null }
 * → { segs, partial } | null (module off). `filter` = the layer's "only notebook words" switch.
 */
async function meaningLayer({ texts = [], lang, opts = {}, filter = null } = {}) {
  if ((await hub.getSettings()).enabled === false || !texts.length || !MT_CODE[lang]) return null;
  const source = opts.source || "auto";
  const max = Number(opts.maxLen) || 24;
  const tr = await getSettings("translate");
  const target = tr.target || "vi";
  const to = opts.to || target;
  const savedOk = source !== "mt" && baseOf(to) === baseOf(target); // saved meanings are in the translate target
  const mtOk = source !== "notebook" && tr.enabled !== false && baseOf(to) !== baseOf(lang);
  const items = await allItems();
  const saved = notebookMeanings(items, lang);
  const only = filter ? notebookMeanings(items, lang, filter.statuses ?? null) : null;
  const tokens = lang === "ja" ? await furiganaTokens(texts) : null;
  const common = mtOk && lang === "en" && opts.skipCommon !== false ? (await collectData()).common : null;
  if (mtOk) await mt.ready();
  const spans = texts.map((t, i) => spansOf(t, lang, Array.isArray(tokens?.[i]) ? tokens[i] : null));
  const from = MT_CODE[lang];
  const build = () => {
    const missing = new Map();
    const segs = texts.map((t, i) =>
      meaningSegments(t, spans[i], (sp) => {
        const inBook = only ? lookupIn(only, sp, lang).hit : false;
        if (only && !inBook) return "";
        if (savedOk) {
          const r = lookupIn(saved, sp, lang);
          if (r.meaning) return shortMeaning(r.meaning, max);
        }
        if (!mtOk || (!inBook && !mtWorthy(sp, lang, common))) return "";
        const word = isCjk(lang) ? sp.key : normalizeText(sp.key, lang);
        const k = mt.key(from, to, word);
        const v = mt.get(k);
        if (v === undefined) {
          missing.set(k, { k, word, from, to });
          return "";
        }
        return v ? shortMeaning(v, max) : "";
      }),
    );
    return { segs, missing };
  };
  let r = build();
  if (r.missing.size) {
    await mt.want([...r.missing.values()], MT_WAIT_MS);
    r = build();
  }
  return { segs: r.segs, partial: r.missing.size > 0 };
}

/** Rules of the sender's tab (the top page URL decides, also for cross-origin iframes). */
async function rulesFor(sender, url) {
  const s = await hub.getSettings();
  if (s.enabled === false || !(s.rules ?? []).some((r) => r.enabled !== false)) return null;
  const pageUrl = (sender?.frameId === 0 && url) || sender?.tab?.url || url || "";
  const cfg = mergeRules(matchRules(pageUrl, s.rules), s);
  return cfg && { ...cfg, jaLevel: Number(s.jaLevel) || 3, katakana: s.collectKatakana !== false, skipCommon: s.enSkipCommon !== false, pageUrl };
}

const candId = (pageKey, id) => `${hash(pageKey)}|${id}`;
const autoCount = new Map(); // tabId → { pageKey, n } — auto additions per page load (all frames)
const ignoredIds = async () => new Set((await store("list", { collection: IGNORED })).map((r) => r.id));

/** Keep suggestions of the latest `keepPages` pages only. */
async function pruneCandidates(keepPages = 30) {
  const all = await store("list", { collection: CANDIDATES });
  const pages = new Map();
  for (const c of all) pages.set(c.key, Math.max(pages.get(c.key) ?? 0, c.at ?? 0));
  if (pages.size <= keepPages) return;
  const old = new Set([...pages].sort((a, b) => b[1] - a[1]).slice(keepPages).map(([k]) => k));
  const now = Date.now();
  const records = all
    .filter((c) => old.has(c.key))
    .map((c) => ({ collection: CANDIDATES, id: c.id, key: c.key, createdAt: c.createdAt, updatedAt: now, deleted: true, syncExclude: true }));
  if (records.length) await store("merge", { records });
}

/**
 * A frame's sentences on a rule page → candidates. Words already in the notebook get the rules'
 * tags + a sighting; new words become suggestions (local) or, in auto mode, notebook items.
 * p: { sentences: [{ t, h }], url, title, top }
 */
async function collect(p, sender) {
  const cfg = await rulesFor(sender, p?.url);
  if (!cfg) return null;
  const sentences = (p.sentences ?? []).slice(0, 4000);
  const w = where(p, sender);
  const d = await collectData();
  const jaSentences = cfg.langs.includes("ja") ? sentences.filter(isJaSentence) : [];
  let jaTokens = [];
  if (jaSentences.length) jaTokens = await furiganaTokens(jaSentences.map((x) => x.t));
  const jaSet = new Set(jaSentences);
  const raw = extractCandidates({ sentences: sentences.filter((x) => !jaSet.has(x)), jaSentences, jaTokens }, cfg, cfg.skipCommon ? d : { ...d, common: null });
  const items = await allItems();
  const byId = new Map(items.map((i) => [i.id, i]));
  const { fresh, saved } = pickCandidates(raw, { saved: new Set(byId.keys()), ignored: await ignoredIds() });
  const out = { mode: cfg.mode, rules: cfg.names, tags: cfg.tags, saved: saved.length, candidates: 0, added: [] };

  // already in the notebook: the rules' tags + a sighting
  const tagPatch = saved.filter((id) => cfg.tags.some((t) => !(byId.get(id).tags ?? []).includes(t)));
  for (const id of tagPatch) await store("patch", { collection: ITEMS, id, patch: { tags: [...new Set([...(byId.get(id).tags ?? []), ...cfg.tags])] } });
  if (tagPatch.length) invalidate();
  const firstOf = new Map(pickCandidates(raw).fresh.map((c) => [c.id, c]));
  await recordSightings(saved.map((id) => ({ id, sentence: firstOf.get(id)?.sentence, form: firstOf.get(id)?.surface, lang: byId.get(id).lang })), w, sender);

  if (cfg.mode === "auto") {
    const tabId = sender?.tab?.id ?? -1;
    let st = autoCount.get(tabId);
    if (!st || st.pageKey !== w.pageKey) autoCount.set(tabId, (st = { pageKey: w.pageKey, n: 0 }));
    const take = fresh.slice(0, Math.max(0, cfg.maxPerPage - st.n));
    st.n += take.length;
    for (const c of take) {
      const it = await save(
        { query: { text: c.text, surface: c.surface, reading: c.reading, pos: c.pos, lang: c.lang, sentence: c.sentence, url: w.url, title: w.title }, status: cfg.status, tags: cfg.tags, rules: cfg.ruleIds, quick: true },
        sender,
      );
      out.added.push({ id: it.id, text: it.text });
    }
    if (out.added.length && sender?.tab?.id != null) hub.sendTab(sender.tab.id, "collected", { added: out.added, tags: cfg.tags }, 0).catch(() => {});
    return out;
  }

  // suggest: local candidates of this page (merged across frames, capped per page)
  const existing = await store("list", { collection: CANDIDATES, key: w.pageKey });
  const have = new Set(existing.map((c) => c.id));
  const room = Math.max(0, cfg.maxPerPage - existing.length);
  const now = Date.now();
  const records = fresh
    .filter((c) => !have.has(candId(w.pageKey, c.id)))
    .slice(0, room)
    .map((c) => ({
      collection: CANDIDATES,
      id: candId(w.pageKey, c.id),
      key: w.pageKey,
      item: c.id,
      lang: c.lang,
      text: c.text,
      surface: c.surface,
      ...(c.reading ? { reading: c.reading } : {}),
      ...(c.pos ? { pos: c.pos } : {}),
      sentence: c.sentence,
      count: c.count,
      url: w.url,
      title: w.title,
      frame: w.frame,
      rules: cfg.ruleIds,
      tags: cfg.tags,
      status: cfg.status,
      at: now,
      createdAt: now,
      updatedAt: now,
      deleted: false,
      syncExclude: true,
    }));
  if (records.length) {
    await store("merge", { records });
    pruneCandidates().catch(() => {});
    if (sender?.tab?.id != null) hub.sendTab(sender.tab.id, "candidatesChanged", { n: records.length }, 0).catch(() => {});
  }
  out.candidates = existing.length + records.length;
  return out;
}

/** Suggestions of the sender's page, minus words saved / ignored since. */
async function pageCandidates(_, sender) {
  const pageKey = normalizeUrl(sender?.tab?.url ?? "");
  const [list, items, ign] = await Promise.all([store("list", { collection: CANDIDATES, key: pageKey }), allItems(true), ignoredIds()]);
  const saved = new Set(items.map((i) => i.id));
  return list.filter((c) => !saved.has(c.item) && !ign.has(c.item)).sort((a, b) => (b.count ?? 1) - (a.count ?? 1) || a.text.localeCompare(b.text));
}

async function candidatesById(ids, sender) {
  const pageKey = normalizeUrl(sender?.tab?.url ?? "");
  const want = new Set(ids);
  return (await store("list", { collection: CANDIDATES, key: pageKey })).filter((c) => want.has(c.id));
}

/** Bounded parallelism (meaning snapshots for several words). */
async function each(list, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) {
        const k = i++;
        out[k] = await fn(list[k]).catch(() => null);
      }
    }),
  );
  return out;
}

// ---------- handlers ----------

async function save({ query, status, tags, rules, quick } = {}, sender) {
  if (!query?.text) throw new Error("Không có từ để lưu");
  const lang = query.lang || "und";
  const id = itemId(lang, query.text);
  const cur = await store("get", { collection: ITEMS, id });
  if (cur) {
    const patch = {};
    if (status && status !== cur.status) patch.status = status;
    const surf = normalizeText(query.surface ?? "", lang);
    if (surf && surf !== cur.text && !(cur.forms ?? []).includes(surf) && (cur.forms?.length ?? 0) < 8) patch.forms = [...(cur.forms ?? []), surf];
    if (tags?.some((t) => !(cur.tags ?? []).includes(t))) patch.tags = [...new Set([...(cur.tags ?? []), ...tags])];
    if (rules?.some((r) => !(cur.rules ?? []).includes(r))) patch.rules = [...new Set([...(cur.rules ?? []), ...rules])];
    invalidate();
    return Object.keys(patch).length ? store("patch", { collection: ITEMS, id, patch }) : cur;
  }
  const w = where(query, sender);
  const { now, late } = quick ? { now: {}, late: null } : await snapshot({ ...query, lang });
  const rec = shapeItem({ ...query, lang, status, url: w.url || query.url }, now);
  if (tags?.length) rec.tags = [...new Set(tags)];
  if (rules?.length) rec.rules = [...new Set(rules)];
  const saved = await store("put", { collection: ITEMS, record: rec });
  invalidate();
  // where it was saved = the first sighting
  if (w.url) recordSightings([{ id: saved.id, sentence: query.sentence, form: query.surface, lang }], w, sender).catch(() => {});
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
    globalThis.addEventListener?.("lh:store-changed", (e) => {
      if (e.detail?.collection == null || e.detail.collection === ITEMS) invalidate();
    });
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status !== "loading") return;
      withLock(tabId, () => session.remove(HITS(tabId))).catch(() => {});
      forgetTab(tabId);
      autoCount.delete(tabId);
    });
    chrome.tabs.onRemoved.addListener((tabId) => {
      withLock(tabId, () => session.remove(HITS(tabId))).catch(() => {});
      forgetTab(tabId);
      autoCount.delete(tabId);
    });
  },
  handlers: {
    index,
    meaningLayer,
    /** Options (annotate tab): state of the "Nghĩa" layers → { ok, reason, cached } */
    async meaningStatus() {
      const tr = await getSettings("translate");
      await mt.ready();
      const n = mt.map.size;
      if (tr.enabled === false) return { ok: true, text: "Module Dịch đang tắt — chỉ dùng nghĩa đã lưu trong sổ từ." };
      return { ok: true, text: n ? `Sẵn sàng · đã lưu ${n} nghĩa dịch máy trên máy này` : "Sẵn sàng" };
    },
    clearMeanings: () => mt.clear().then(() => true),
    // ---- notebook filter of the annotate module ("only words in the notebook") ----
    /** { lang, statuses } → does the notebook hold any word of this language with these statuses? */
    async notebookAny({ lang, statuses } = {}) {
      return notebookMatcher(await allItems(), { lang, statuses }).size > 0;
    },
    /** { lang, statuses, words: [{ key, surface }] } → boolean per word */
    async notebookMatch({ lang, statuses, words = [] } = {}) {
      const match = notebookMatcher(await allItems(), { lang, statuses });
      return words.map((w) => match(w));
    },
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
      const w = where(p, sender);
      if (!sightAllowed(sender?.tab?.url || w.url, await hub.getSettings())) return 0;
      return recordSightings(p?.hits ?? [], w, sender);
    },
    pruneSightings,
    bulk,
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

    // ---- auto-collection by URL rules ----
    /** Does a rule match this tab's page? (frames ask before reading their text) */
    async collectCheck({ url } = {}, sender) {
      const cfg = await rulesFor(sender, url);
      return cfg ? { mode: cfg.mode, langs: cfg.langs } : null;
    },
    collect,
    pageCandidates,
    /** Panel "Thêm đã chọn": suggestions → items with the rules' tags / status (meaning snapshot each). */
    async addCandidates({ ids = [] } = {}, sender) {
      const cands = await candidatesById(ids, sender);
      const added = await each(cands, 4, (c) =>
        save({ query: { text: c.text, surface: c.surface, reading: c.reading, pos: c.pos, lang: c.lang, sentence: c.sentence, url: c.url, title: c.title }, status: c.status, tags: c.tags, rules: c.rules }, sender),
      );
      return added.filter(Boolean).map((it) => it.id);
    },
    /** Panel "Bỏ qua": never suggest these words again (local list). */
    async ignoreCandidates({ ids = [] } = {}, sender) {
      const cands = await candidatesById(ids, sender);
      const now = Date.now();
      if (cands.length)
        await store("merge", {
          records: cands.map((c) => ({ collection: IGNORED, id: c.item, key: c.lang, lang: c.lang, text: c.text, at: now, createdAt: now, updatedAt: now, deleted: false, syncExclude: true })),
        });
      return cands.length;
    },
    ignoredList: () => store("list", { collection: IGNORED }),
    async unignore({ ids = [] } = {}) {
      for (const id of ids) await store("remove", { collection: IGNORED, id });
      return ids.length;
    },
    /** Toast "Hoàn tác": remove the items an auto rule just added. */
    async undoAuto({ ids = [] } = {}) {
      for (const id of ids) await remove({ id });
      return ids.length;
    },
    /** Panel "Quét lại" / SPA navigation: every frame of the tab collects again. */
    recollectTab: (_, sender) => hub.sendTab(sender.tab.id, "recollect", {}).then(() => true, () => false),

    // ---- Japanese: confirm candidates with furigana's tokenizer (one batched call) ----
    /** { cands: [{ text, offset }] } → [token covering text[offset] | null] */
    async jaConfirm({ cands = [] } = {}) {
      const list = cands.slice(0, 1000);
      const texts = [...new Set(list.map((c) => c.text))];
      const res = await furiganaTokens(texts);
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
