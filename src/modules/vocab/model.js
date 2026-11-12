// Pure logic of the vocab module (no DOM, no chrome.*) — unit-tested with node --test.
//   normalization + ids · English de-inflection · page matchers (Latin words / phrases, CJK
//   candidates) · record shaping and caps · CSV / Anki export.

export const ITEMS = "vocab.items";
export const SIGHTINGS = "vocab.sightings";
export const STATUSES = ["new", "learning", "known"];
export const STATUS_LABEL = { new: "Mới", learning: "Đang học", known: "Đã thuộc" };
export const LANG_LABEL = { ja: "Nhật", en: "Anh", zh: "Trung", ko: "Hàn", vi: "Việt" };
export const SIGHTING_CAP = 20; // latest sightings kept per item (local only)
export const SENTENCE_MAX = 200;

const CJK = new Set(["ja", "zh", "ko"]);
export const isCjk = (lang) => CJK.has(lang);

const EDGE_PUNCT = /^[\s"'“”‘’«»「」『』【】（）()[\]{}<>.,;:!?、。・…\-–—~]+|[\s"'“”‘’«»「」『』【】（）()[\]{}<>.,;:!?、。・…\-–—~]+$/gu;

/** Canonical form of a word / phrase: NFKC, straight apostrophes, one space, no edge punctuation;
 *  lower case for alphabetic languages. */
export function normalizeText(text, lang) {
  let s = String(text ?? "")
    .normalize("NFKC")
    .replace(/[’‘`´]/g, "'")
    .replace(/\s+/g, " ")
    .replace(EDGE_PUNCT, "");
  if (!isCjk(lang)) s = s.toLowerCase();
  return s;
}

export const itemId = (lang, text) => `${lang || "und"}:${normalizeText(text, lang)}`;

/** Word tokens of alphabetic text: [{ w, s, e }] (letters, marks, digits; inner ' and - kept). */
const WORD_RE = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+|-[\p{L}\p{M}\p{N}]+)*/gu;
export function wordsOf(text) {
  const out = [];
  WORD_RE.lastIndex = 0;
  for (let m = WORD_RE.exec(text); m; m = WORD_RE.exec(text)) out.push({ w: m[0], s: m.index, e: m.index + m[0].length });
  return out;
}

const VOWEL = /[aeiouy]/;

/**
 * Possible dictionary forms of an English word form (simple inflections only):
 * -s / -es / -ies, -ed / -ied (+ doubled consonant), -ing (+ e, doubled consonant, -ying → -ie), 's / s'.
 * Always contains the word itself (lower case). Over-generates on purpose: candidates are only
 * looked up in the user's notebook.
 */
export function deinflect(word) {
  const w = normalizeText(word, "en");
  const out = new Set([w]);
  const add = (x) => x.length >= 2 && out.add(x);
  let b = w;
  if (/'s$/.test(b)) add((b = b.slice(0, -2)));
  else if (/s'$/.test(b)) add((b = b.slice(0, -1)));
  if (b.length > 3 && b.endsWith("ies")) add(b.slice(0, -3) + "y");
  if (b.length > 3 && b.endsWith("es")) add(b.slice(0, -2));
  if (b.length > 2 && b.endsWith("s") && !b.endsWith("ss")) add(b.slice(0, -1));
  if (b.length > 3 && b.endsWith("ied")) add(b.slice(0, -3) + "y");
  if (b.length > 3 && b.endsWith("ed")) {
    const st = b.slice(0, -2);
    add(st); // walked → walk
    add(b.slice(0, -1)); // used → use
    if (st.length >= 3 && st.at(-1) === st.at(-2) && !VOWEL.test(st.at(-1))) add(st.slice(0, -1)); // stopped → stop
  }
  if (b.length > 4 && b.endsWith("ing")) {
    const st = b.slice(0, -3);
    add(st);
    add(st + "e"); // making → make
    if (st.length >= 3 && st.at(-1) === st.at(-2) && !VOWEL.test(st.at(-1))) add(st.slice(0, -1)); // running → run
    if (st.endsWith("y")) add(st.slice(0, -1) + "ie"); // lying → lie
  }
  return out;
}

// ---------------- matchers ----------------

/** Compact item used by matchers / content: { id, lang, text, kind, pos?, forms?, status, … }. */

/**
 * Index for alphabetic languages. Every item (and each saved surface form) becomes a word
 * sequence; sequences are bucketed by their first word.
 */
export function buildLatinIndex(items) {
  const first = new Map();
  for (const it of items) {
    if (isCjk(it.lang)) continue;
    const seqs = new Set([normalizeText(it.text, it.lang), ...(it.forms ?? []).map((f) => normalizeText(f, it.lang))]);
    for (const seq of seqs) {
      const words = wordsOf(seq).map((t) => t.w.replace(/’/g, "'"));
      if (!words.length) continue;
      const list = first.get(words[0]) ?? [];
      list.push({ item: it, words, en: it.lang === "en" });
      first.set(words[0], list);
    }
  }
  for (const list of first.values()) list.sort((a, b) => b.words.length - a.words.length);
  return { first, size: first.size };
}

/** One page word → the notebook words it may stand for: exact (lower case) + English de-inflections. */
function formsOf(word, cache) {
  let f = cache.get(word);
  if (!f) {
    const lower = normalizeText(word, "en");
    f = { lower, all: deinflect(word) };
    cache.set(word, f);
  }
  return f;
}

/**
 * Find notebook words / phrases in alphabetic text.
 * → [{ start, end, id, surface }] (non-overlapping, in order). Words of a phrase may be separated
 * by whitespace only. English entries also match simple inflections of every word.
 */
export function matchLatin(text, index, { max = Infinity } = {}) {
  const out = [];
  if (!index?.size) return out;
  const toks = wordsOf(text);
  const cache = new Map();
  const wordOk = (tok, want, en) => {
    const f = formsOf(tok.w, cache);
    return f.lower === want || (en && f.all.has(want));
  };
  for (let i = 0; i < toks.length && out.length < max; i++) {
    const f = formsOf(toks[i].w, cache);
    let best = null;
    for (const cand of f.all) {
      for (const e of index.first.get(cand) ?? []) {
        if (cand !== f.lower && !e.en) continue; // de-inflection is for English only
        if (best && best.words.length >= e.words.length) continue;
        let ok = true;
        for (let j = 1; j < e.words.length && ok; j++) {
          const t = toks[i + j];
          ok = !!t && /^\s+$/.test(text.slice(toks[i + j - 1].e, t.s)) && wordOk(t, e.words[j], e.en);
        }
        if (ok) best = e;
      }
    }
    if (!best) continue;
    const last = toks[i + best.words.length - 1];
    out.push({ start: toks[i].s, end: last.e, id: best.item.id, surface: text.slice(toks[i].s, last.e) });
    i += best.words.length - 1;
  }
  return out;
}

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヵヶ]/;
const KANA = /^[ぁ-ゖァ-ヺー]+$/;
const INFLECTING = /^(動詞|形容詞)/;

/**
 * Search key of a Japanese item: the stem shared by its inflected forms (verbs / i-adjectives drop
 * their last kana: 食べる → 食べ, 書く → 書, 高い → 高). Kana-only stems shorter than 2 keep the full
 * lemma (する, いる would match everywhere).
 */
export function jaKey(item) {
  const t = normalizeText(item.text, "ja");
  if (item.kind === "phrase" || !INFLECTING.test(item.pos ?? "") || t.length < 2) return t;
  const stem = t.slice(0, -1);
  if (!KANJI.test(stem) && stem.length < 2) return t;
  return KANA.test(t.slice(-1)) ? stem : t;
}

/**
 * Index for CJK items, bucketed by first character. Words (kind "word", Japanese) are candidates
 * that the tokenizer confirms; phrases and zh / ko entries match as exact substrings.
 */
export function buildCjkIndex(items) {
  const first = new Map();
  const push = (key, entry) => {
    if (!key) return;
    const list = first.get(key[0]) ?? [];
    list.push({ key, ...entry });
    first.set(key[0], list);
  };
  for (const it of items) {
    if (!isCjk(it.lang)) continue;
    const confirm = it.lang === "ja" && it.kind !== "phrase";
    if (confirm) push(jaKey(it), { item: it, confirm: true });
    else for (const f of new Set([it.text, ...(it.forms ?? [])])) push(normalizeText(f, it.lang), { item: it, confirm: false });
  }
  for (const list of first.values()) list.sort((a, b) => b.key.length - a.key.length);
  return { first, size: first.size };
}

/**
 * Candidates in CJK text: [{ start, end, id, surface, confirm }]. Exact entries are final; `confirm`
 * entries (Japanese words) still need the tokenizer: the token starting at `start` must have the
 * item's lemma as dictionary form.
 */
export function findCjk(text, index, { max = Infinity } = {}) {
  const out = [];
  if (!index?.size) return out;
  for (let i = 0; i < text.length && out.length < max; i++) {
    const list = index.first.get(text[i]);
    if (!list) continue;
    for (const e of list) {
      if (!text.startsWith(e.key, i)) continue;
      out.push({ start: i, end: i + e.key.length, id: e.item.id, surface: e.key, confirm: e.confirm, lemma: e.item.text });
      if (!e.confirm) break; // longest exact entry wins at this position
    }
  }
  return out;
}

/** Is the tokenizer's token (from furigana wordAt) the word we are looking for? */
export function tokenConfirms(tok, cand, item) {
  if (!tok || tok.start !== cand.offset) return false;
  const lemma = normalizeText(item.text, "ja");
  return tok.basic === lemma || tok.surface === lemma || (item.forms ?? []).includes(tok.surface);
}

/**
 * Notebook filter of the annotate module ("only words in the notebook"): which page words are saved
 * words of `lang` with one of `statuses`. Words only (phrases can't be one annotated word).
 * → match({ key, surface }) → boolean — key = the layer's lemma (Japanese dictionary form, English
 * lower-case word), surface = the text on the page (English inflections are reduced like the marker does).
 */
export function notebookMatcher(items, { lang, statuses } = {}) {
  const S = statuses ? new Set(statuses) : null;
  const words = new Set();
  for (const it of items ?? []) {
    if (it.deleted || it.lang !== lang || it.kind === "phrase" || (S && !S.has(it.status))) continue;
    words.add(normalizeText(it.text, lang));
    for (const f of it.forms ?? []) words.add(normalizeText(f, lang));
  }
  const latin = !isCjk(lang);
  const match = ({ key = "", surface = "" } = {}) => {
    if (!words.size) return false;
    if (key && words.has(normalizeText(key, lang))) return true;
    if (!surface) return false;
    if (!latin) return words.has(normalizeText(surface, lang));
    for (const f of deinflect(surface)) if (words.has(f)) return true;
    return false;
  };
  match.size = words.size;
  return match;
}

/** Keep the earliest, then longest, of overlapping matches. */
export function resolveOverlaps(matches) {
  const sorted = [...matches].sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let end = -1;
  for (const m of sorted) {
    if (m.start < end) continue;
    out.push(m);
    end = m.end;
  }
  return out;
}

const SENTENCE_END = /[。．！？!?\n]/;
/** Sentence around [start, end) of `text`, at most `max` chars, trimmed. */
export function sentenceAround(text, start, end = start, max = SENTENCE_MAX) {
  let a = start;
  let b = end;
  const half = Math.floor((max - (end - start)) / 2);
  while (a > 0 && start - a < half && !SENTENCE_END.test(text[a - 1]) && !/\.\s/.test(text.slice(a - 2, a))) a--;
  while (b < text.length && b - end < half && !SENTENCE_END.test(text[b]) && !/^\.(\s|$)/.test(text.slice(b, b + 2))) b++;
  if (b < text.length && (SENTENCE_END.test(text[b]) || text[b] === ".")) b++;
  return clip(text.slice(a, b).replace(/\s+/g, " ").trim(), max);
}

export const clip = (s, n) => {
  const t = String(s ?? "").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

// ---------------- records ----------------

/** Is this lookup a phrase (several words / not a single tokenizer word)? */
export function kindOf(query) {
  const lang = query.lang;
  if (lang === "ja") return query.pos ? "word" : "phrase";
  if (isCjk(lang)) return [...normalizeText(query.text, lang)].length <= 1 ? "word" : "phrase";
  return wordsOf(normalizeText(query.text, lang)).length > 1 ? "phrase" : "word";
}

/**
 * New `vocab.items` record (store adds collection / createdAt / updatedAt).
 * Kept compact: it syncs (Google sync holds ~100 KB for everything).
 */
export function shapeItem(query, snap = {}, now = Date.now()) {
  const lang = query.lang || "und";
  const text = normalizeText(query.text, lang);
  const surface = normalizeText(query.surface ?? "", lang);
  const rec = {
    id: itemId(lang, text),
    lang,
    text,
    kind: kindOf(query),
    forms: surface && surface !== text ? [surface] : [],
    status: STATUSES.includes(query.status) ? query.status : "new",
    tags: [],
    firstSeen: now,
  };
  if (query.pos) rec.pos = String(query.pos).slice(0, 12);
  const reading = snap.reading || (query.reading && (query.surface === query.text || !query.surface) ? query.reading : "");
  if (reading && reading !== text) rec.reading = clip(reading, 60);
  if (snap.ipa) rec.ipa = clip(snap.ipa, 80);
  if (snap.hanviet) rec.hanviet = clip(snap.hanviet, 60);
  if (snap.meaning) rec.meaning = clip(snap.meaning, 160);
  if (query.url) rec.url = clip(query.url, 300);
  if (query.sentence) rec.sentence = clip(query.sentence, SENTENCE_MAX);
  return rec;
}

/** Fields the user may edit from the notebook / popup. */
const EDITABLE = ["status", "tags", "note", "meaning", "reading", "ipa", "hanviet"];
export function cleanPatch(patch) {
  const out = {};
  for (const k of EDITABLE) {
    if (!(k in (patch ?? {}))) continue;
    let v = patch[k];
    if (k === "status") {
      if (!STATUSES.includes(v)) continue;
    } else if (k === "tags") {
      v = [...new Set((Array.isArray(v) ? v : String(v ?? "").split(","))
        .map((t) => String(t).trim().replace(/^#/, ""))
        .filter(Boolean))].slice(0, 20);
    } else v = clip(v ?? "", k === "note" ? 500 : 160);
    out[k] = v;
  }
  return out;
}

/** Small stable hash (FNV-1a, 32-bit hex) for deterministic sighting ids. */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export const sightingId = (itemId, pageKey, frame = "") => `${itemId}@${hash(`${pageKey}\n${frame}`)}`;

/**
 * Merge one sighting into the existing record (or create it). Local only (`syncExclude`): sightings
 * change on every page view, so syncing them would burn the sync write quota and, worse, make
 * the synced item lose a status edit to a concurrent "seen" update (last write wins).
 */
export function shapeSighting(prev, { itemId: key, pageKey, url, title, site, frame = "", sentence, form, lang, at = Date.now(), count = 1 }) {
  const id = sightingId(key, pageKey, frame);
  return {
    ...(prev ?? {}),
    id,
    key,
    page: pageKey,
    url: clip(url, 500),
    title: clip(title ?? prev?.title ?? "", 120),
    site,
    frame,
    sentence: clip(prev?.sentence || sentence || "", SENTENCE_MAX), // first sentence seen on that page
    ...(form ? { form: clip(form, 60) } : {}),
    lang,
    at,
    count: (prev?.count ?? 0) + count,
    syncExclude: true,
  };
}

/** Split sightings of one item into the latest `cap` (kept) and the rest (dropped). */
export function capSightings(list, cap = SIGHTING_CAP) {
  const sorted = [...list].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  return { keep: sorted.slice(0, cap), drop: sorted.slice(cap) };
}

/** Per-item numbers derived from local sightings: { [itemId]: { seenCount, pages, lastSeen } }. */
export function statsOf(sightings) {
  const out = {};
  for (const s of sightings) {
    if (s.deleted) continue;
    const st = (out[s.key] ??= { seenCount: 0, pages: 0, lastSeen: 0, sites: new Set() });
    st.seenCount += s.count ?? 1;
    st.pages++;
    st.lastSeen = Math.max(st.lastSeen, s.at ?? 0);
    if (s.site) st.sites.add(s.site);
  }
  return out;
}

// ---------------- notebook filters ----------------

/** f = { q, langs:Set, statuses:Set, tags:Set, rules:Set, sites:Set, from, to (ms), sort } ; stats from statsOf(). */
export function applyFilter(items, f = {}, stats = {}) {
  const q = normalizeText(f.q ?? "", "en");
  let out = items.filter((it) => {
    if (it.deleted) return false;
    if (f.langs?.size && !f.langs.has(it.lang)) return false;
    if (f.statuses?.size && !f.statuses.has(it.status)) return false;
    if (f.tags?.size && !(it.tags ?? []).some((t) => f.tags.has(t))) return false;
    if (f.rules?.size && !(it.rules ?? []).some((r) => f.rules.has(r))) return false;
    const t = it.firstSeen ?? it.createdAt ?? 0;
    if (f.from && t < f.from) return false;
    if (f.to && t > f.to) return false;
    if (f.sites?.size) {
      const sites = new Set([...(stats[it.id]?.sites ?? []), siteFromUrl(it.url)]);
      if (![...f.sites].some((s) => sites.has(s))) return false;
    }
    if (q) {
      const hay = [it.text, it.reading, it.meaning, it.hanviet, it.note, ...(it.tags ?? []), ...(it.forms ?? [])].join("\n").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const by = {
    recent: (a, b) => (b.firstSeen ?? 0) - (a.firstSeen ?? 0),
    oldest: (a, b) => (a.firstSeen ?? 0) - (b.firstSeen ?? 0),
    alpha: (a, b) => a.text.localeCompare(b.text),
    seen: (a, b) => (stats[b.id]?.seenCount ?? 0) - (stats[a.id]?.seenCount ?? 0),
    lastSeen: (a, b) => (stats[b.id]?.lastSeen ?? 0) - (stats[a.id]?.lastSeen ?? 0),
  };
  out.sort(by[f.sort] ?? by.recent);
  return out;
}

function siteFromUrl(u) {
  const m = /^[a-z]+:\/\/(?:www\.)?([^/:?#]+)/i.exec(u ?? "");
  return m ? m[1].toLowerCase() : "";
}

// ---------------- export ----------------

const csvCell = (v) => {
  const s = String(v ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Front / back / reading / sentence / source of one item (latest sighting fills the gaps). */
export function cardOf(it, sightings = []) {
  const latest = [...sightings].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  const back = [it.meaning, it.hanviet && it.lang === "ja" ? `[${it.hanviet}]` : ""].filter(Boolean).join(" ");
  return {
    front: it.text,
    back,
    reading: it.reading || it.ipa || "",
    sentence: it.sentence || latest?.sentence || "",
    source: it.url || latest?.url || "",
    tags: [...(it.tags ?? []), `lens-hub::${it.status}`, `lang::${it.lang}`].map((t) => t.replace(/\s+/g, "_")),
  };
}

/**
 * Anki-friendly CSV: Anki ≥ 2.1.55 reads the "#" header lines (separator, columns, tags column);
 * older versions / spreadsheets just see the first rows as comments.
 */
export function toCsv(items, sightingsOf = () => []) {
  const lines = ["#separator:comma", "#html:false", "#columns:Front,Back,Reading,Sentence,Source,Tags", "#tags column:6"];
  for (const it of items) {
    const c = cardOf(it, sightingsOf(it.id));
    lines.push([c.front, c.back, c.reading, c.sentence, c.source, c.tags.join(" ")].map(csvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

export function toJson(items, sightingsOf = () => []) {
  const strip = ({ collection, localAt, deleted, syncExclude, ...r }) => r;
  return JSON.stringify(
    { format: "lens-hub-vocab", version: 1, exportedAt: new Date().toISOString(), items: items.map((it) => ({ ...strip(it), sightings: sightingsOf(it.id).map(strip) })) },
    null,
    2,
  );
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** AnkiConnect addNotes note. cfg: { ankiDeck, ankiModel, ankiFront, ankiBack } */
export function ankiNote(it, cfg, sightings = []) {
  const c = cardOf(it, sightings);
  const back = [
    c.reading ? `<div class="reading">${esc(c.reading)}</div>` : "",
    c.back ? `<div class="meaning">${esc(c.back)}</div>` : "",
    c.sentence ? `<div class="sentence">${esc(c.sentence)}</div>` : "",
    c.source ? `<div class="source"><a href="${esc(c.source)}">${esc(siteFromUrl(c.source) || c.source)}</a></div>` : "",
  ].join("");
  return {
    deckName: cfg.ankiDeck || "Lens Hub",
    modelName: cfg.ankiModel || "Basic",
    fields: { [cfg.ankiFront || "Front"]: esc(c.front), [cfg.ankiBack || "Back"]: back || esc(c.front) },
    tags: c.tags,
    options: { allowDuplicate: false, duplicateScope: "deck" },
  };
}
