// "Nghĩa" annotation layers (ja / en / zh / ko .meaning) — pure helpers, unit-tested in meaning.test.mjs.
//   spansOf(text, lang, tokens)      words of a text: Japanese → tokenizer tokens (content words only),
//                                    Latin → letters, Chinese / Korean → Intl.Segmenter
//   notebookMeanings(items, lang, …) normalized word / form → saved meaning ("" = in the notebook, no meaning)
//   lookupIn(map, span, lang)        { hit, meaning } — English tries de-inflected forms (studies → study)
//   shortMeaning(text, max)          first sense, notes in brackets dropped, cut at a word boundary
//   mtWorthy(span, lang, common)     worth a machine translation? (no particles / common words / digits)
//   meaningSegments(text, spans, fn) annotate-layer segments (contract: docs/MODULES.md › Annotation layers)
import { normalizeText, deinflect, isCjk } from "./model.js";

export const MEANING_LANGS = ["ja", "en", "zh", "ko"];
/** Google language codes of the source languages. */
export const MT_CODE = { ja: "ja", en: "en", zh: "zh-CN", ko: "ko" };

const JA_SKIP_POS = new Set(["助詞", "助動詞", "記号", "接頭詞", "フィラー", "その他"]);
const HAN = /\p{Script=Han}/u;
const KATAKANA_ONLY = /^[\p{Script=Katakana}ー・]+$/u;
const KANA_ONLY = /^[\p{Script=Hiragana}\p{Script=Katakana}ー]+$/u;
const LETTERS = /\p{L}/u;
const LATIN_WORD = /\p{L}+(?:['’]\p{L}+)*/gu;

const segmenters = {};
const segmenter = (lang) => {
  if (typeof Intl?.Segmenter !== "function") return null;
  return (segmenters[lang] ??= new Intl.Segmenter(lang, { granularity: "word" }));
};

/** → [{ s, e, surface, key }] sorted, non-overlapping. */
export function spansOf(text, lang, tokens = null) {
  const t = String(text ?? "");
  if (lang === "ja" && Array.isArray(tokens)) {
    return tokens
      .filter((k) => !JA_SKIP_POS.has(k.pos) && LETTERS.test(k.surface) && !(KANA_ONLY.test(k.surface) && k.surface.length < 2))
      .map((k) => ({ s: k.start, e: k.end, surface: k.surface, key: k.basic || k.surface }));
  }
  if (!isCjk(lang)) {
    const out = [];
    for (const m of t.matchAll(LATIN_WORD)) out.push({ s: m.index, e: m.index + m[0].length, surface: m[0], key: normalizeText(m[0], lang) });
    return out;
  }
  const seg = segmenter(lang);
  if (!seg) return [];
  const out = [];
  for (const x of seg.segment(t)) if (x.isWordLike && LETTERS.test(x.segment)) out.push({ s: x.index, e: x.index + x.segment.length, surface: x.segment, key: x.segment });
  return out;
}

/** Notebook items of one language (optionally only some statuses) → Map(normalized word / form → meaning). */
export function notebookMeanings(items, lang, statuses = null) {
  const S = statuses ? new Set(statuses) : null;
  const map = new Map();
  for (const it of items ?? []) {
    if (!it || it.deleted || it.lang !== lang || it.kind === "phrase" || (S && !S.has(it.status))) continue;
    for (const w of [it.text, ...(it.forms ?? [])]) {
      const k = normalizeText(w, lang);
      if (k && (!map.has(k) || (!map.get(k) && it.meaning))) map.set(k, it.meaning ?? "");
    }
  }
  return map;
}

export function lookupIn(map, span, lang) {
  if (!map?.size) return { hit: false, meaning: "" };
  const keys = isCjk(lang) ? [span.key, span.surface] : [span.key, ...deinflect(span.surface)];
  for (const k of keys) {
    const n = normalizeText(k, lang);
    if (n && map.has(n)) return { hit: true, meaning: map.get(n) };
  }
  return { hit: false, meaning: "" };
}

/** "1. học tập; sự học (danh từ)" → "học tập" — at most `max` characters. */
export function shortMeaning(text, max = 24) {
  let s = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:\d+\s*[.)]|[①-⑳]|\([^)]{1,12}\))\s*/u, "");
  s = s.split(/\s*[;；|｜\n]\s*|\s+\d+\s*[.)]\s+|[①-⑳]/u)[0] ?? "";
  const bare = s.replace(/\s*[（(［[][^)）］\]]*[)）］\]]\s*/gu, " ").replace(/\s+/g, " ").trim();
  if (bare) s = bare;
  s = s.replace(/[,，、:：]+$/u, "").trim();
  max = Math.max(4, Number(max) || 24);
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const at = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf("，"), cut.lastIndexOf("、"));
  if (at >= max / 2) return cut.slice(0, at);
  const sp = cut.lastIndexOf(" ");
  return `${(sp >= max / 2 ? cut.slice(0, sp) : cut).trim()}…`;
}

/** Worth a machine translation: content words only (the notebook decides on its own). */
export function mtWorthy(span, lang, common = null) {
  const w = span.surface;
  if (/\d/.test(w)) return false;
  if (lang === "ja") return HAN.test(w) || (KATAKANA_ONLY.test(w) && w.length >= 3);
  if (lang === "zh") return HAN.test(w);
  if (lang === "ko") return w.length >= 2;
  if (w.length < 3) return false;
  if (common && [...deinflect(w)].some((f) => common.has(f))) return false;
  return true;
}

/** Translation result of the translate module → a short meaning ("" = nothing useful). */
export function meaningOfTranslation(word, r) {
  if (!r) return "";
  const terms = r.dict?.[0]?.terms ?? [];
  const v = terms.length ? terms.slice(0, 2).join(", ") : String(r.text ?? "");
  const clean = v.replace(/\s+/g, " ").trim();
  if (!clean || clean.toLowerCase() === String(word).toLowerCase()) return "";
  return clean;
}

export function meaningSegments(text, spans, meaningOf) {
  const segs = [];
  let pos = 0;
  const plain = (t) => {
    if (!t) return;
    const last = segs[segs.length - 1];
    if (last && !last.ann) last.text += t;
    else segs.push({ text: t });
  };
  for (const sp of spans) {
    if (sp.s < pos) continue;
    plain(text.slice(pos, sp.s));
    const m = meaningOf(sp);
    if (m) segs.push({ text: text.slice(sp.s, sp.e), ann: m, key: sp.key });
    else plain(text.slice(sp.s, sp.e));
    pos = sp.e;
  }
  plain(text.slice(pos));
  return segs;
}
