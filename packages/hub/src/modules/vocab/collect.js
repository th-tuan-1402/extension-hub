// Auto-collection by URL rules — pure logic (no DOM, no chrome.*), unit-tested.
//   rules: validation, matching, merge · sentences · candidate words per language · difficulty /
//   common-word filters · picking against notebook + ignore list.
import { normalizeText, itemId, deinflect, wordsOf, clip } from "./model.js";

export const CANDIDATES = "vocab.candidates";
export const IGNORED = "vocab.ignored";
export const MODES = { suggest: "Gợi ý (chọn trong panel)", auto: "Tự thêm vào sổ" };
export const COLLECT_LANGS = ["ja", "en", "zh", "ko", "vi"];

// ---------------- rules ----------------

/** Clean list of regex sources: array or text (one per line), blanks dropped. */
export const patternList = (v) =>
  (Array.isArray(v) ? v : String(v ?? "").split("\n")).map((p) => String(p ?? "").trim()).filter(Boolean);

/** URL patterns of a rule (any matches); old rules stored a single `pattern`. */
export const rulePatterns = (rule) => patternList(rule?.patterns ?? (rule?.pattern ? [rule.pattern] : []));
/** Exclusion patterns of a rule (any matches → the rule doesn't apply). */
export const ruleExcludes = (rule) => patternList(rule?.excludes ?? []);

/** A blank rule with sensible defaults (old single `pattern` → `patterns`). */
export function newRule(patch = {}) {
  const { pattern, ...rest } = patch;
  return {
    id: patch.id ?? `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: "Luật mới",
    enabled: true,
    flags: "i",
    tags: [],
    langs: [],
    mode: "suggest",
    status: "new",
    maxPerPage: 30,
    minLen: 4,
    ...rest,
    patterns: rulePatterns(patch),
    excludes: ruleExcludes(patch),
  };
}

/**
 * → { ok, error?, res?, exs?, test? } — never throws. res / exs = compiled URL / exclusion regexes,
 * test(url) = matches one URL pattern and no exclusion. Errors name the line ("Mẫu URL dòng 2: …").
 */
export function validateRule(rule) {
  const patterns = rulePatterns(rule);
  if (!patterns.length) return { ok: false, error: "Chưa có mẫu URL (regex)." };
  const rawFlags = String(rule?.flags ?? "");
  if (/[^dgimsuyv]/.test(rawFlags)) return { ok: false, error: `Cờ regex không hợp lệ: “${rule.flags}” (dùng i, m, s, u).` };
  const flags = rawFlags.replace(/[gy]/g, ""); // g / y make test() stateful
  const compile = (list, label) => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      try {
        out.push(new RegExp(list[i], flags));
      } catch (e) {
        const where = list.length > 1 ? `${label} dòng ${i + 1}: ` : label === "Loại trừ" ? "Loại trừ: " : "";
        return { error: `${where}Regex lỗi: ${e?.message ?? e}` };
      }
    }
    return { out };
  };
  const inc = compile(patterns, "Mẫu URL");
  if (inc.error) return { ok: false, error: inc.error };
  const exc = compile(ruleExcludes(rule), "Loại trừ");
  if (exc.error) return { ok: false, error: exc.error };
  const res = inc.out;
  const exs = exc.out;
  return { ok: true, res, exs, test: (url) => res.some((re) => re.test(url)) && !exs.some((re) => re.test(url)) };
}

/** Enabled, valid rules that match `url` (one URL pattern, no exclusion), in list order (first = highest priority). */
export function matchRules(url, rules = []) {
  const out = [];
  for (const r of rules ?? []) {
    if (!r || r.enabled === false) continue;
    const v = validateRule(r);
    if (v.ok && v.test(String(url ?? ""))) out.push(r);
  }
  return out;
}

/** May a sighting be recorded on this page? Scope "rules" (default): only pages matching an enabled rule. */
export function sightAllowed(url, s = {}) {
  if (s.recordSightings === false || !url) return false;
  if (s.sightScope === "all") return true;
  return matchRules(url, s.rules ?? []).length > 0;
}

/** "Thử URL": enabled valid rules whose URL patterns match but an exclusion removes them. */
export function excludedRules(url, rules = []) {
  const u = String(url ?? "");
  return (rules ?? []).filter((r) => {
    if (!r || r.enabled === false) return false;
    const v = validateRule(r);
    return v.ok && v.res.some((re) => re.test(u)) && v.exs.some((re) => re.test(u));
  });
}

/**
 * Settings for a page from its matching rules: tags and rule ids are unioned; mode, status,
 * maxPerPage, minLen and languages come from the first rule (its langs, else the global ones).
 */
export function mergeRules(matched, global = {}) {
  if (!matched.length) return null;
  const first = matched[0];
  const langs = first.langs?.length ? first.langs : global.collectLangs ?? ["ja", "en"];
  return {
    ruleIds: matched.map((r) => r.id),
    names: matched.map((r) => r.name),
    tags: [...new Set(matched.flatMap((r) => r.tags ?? []).map((t) => String(t).trim()).filter(Boolean))],
    langs: [...new Set(langs)],
    mode: first.mode === "auto" ? "auto" : "suggest",
    status: ["new", "learning", "known"].includes(first.status) ? first.status : "new",
    maxPerPage: Math.max(1, Math.min(500, Number(first.maxPerPage) || 30)),
    minLen: Math.max(1, Math.min(30, Number(first.minLen) || 4)),
  };
}

// ---------------- sentences ----------------

/** Split block text into sentences (≤ max chars each, long ones cut at spaces). */
export function splitSentences(text, max = 300) {
  const out = [];
  for (const part of String(text ?? "").split(/(?<=[。．！？!?])|(?<=\.)\s+|\n+/)) {
    let s = part.replace(/\s+/g, " ").trim();
    while (s.length > max) {
      let cut = s.lastIndexOf(" ", max);
      if (cut < max / 2) cut = max;
      out.push(s.slice(0, cut).trim());
      s = s.slice(cut).trim();
    }
    if (s) out.push(s);
  }
  return out;
}

// ---------------- language of a piece of text ----------------

const KANA = /[぀-ヿㇰ-ㇿｦ-ﾟ]/;
const HAN = /[㐀-䶿一-鿿豈-﫿々〆]/;
const HANGUL = /[가-힯]/;
const LATIN = /[A-Za-zÀ-ɏḀ-ỿ]/;
const VI = /[đĐơƠưƯăĂĩĨũŨẠ-ỹ]/;
const LATIN_LANGS = new Set(["en", "vi", "fr", "de", "es", "it", "pt", "nl", "id", "ms", "tl", "sv", "da", "no", "pl", "cs", "tr"]);

/** Same rules as core/lang.js detectLang (kept here so this file stays pure / testable). */
export function langOf(text, hint = "") {
  if (KANA.test(text)) return "ja";
  if (HANGUL.test(text)) return "ko";
  if (HAN.test(text)) return hint === "zh" ? "zh" : "ja";
  if (LATIN.test(text)) return VI.test(text) ? "vi" : LATIN_LANGS.has(hint) ? hint : "en";
  return null;
}

/** Runs of one script inside a sentence: [{ text, kind: "cjk" | "hangul" | "latin" }]. */
const RUN_RE = /([぀-ヿㇰ-ㇿｦ-ﾟ㐀-䶿一-鿿豈-﫿々〆ー]+)|([가-힯]+)|([\p{L}\p{M}\p{N}'’-]+)/gu;
export function runsOf(text) {
  const out = [];
  RUN_RE.lastIndex = 0;
  for (let m = RUN_RE.exec(text); m; m = RUN_RE.exec(text)) out.push({ text: m[0], kind: m[1] ? "cjk" : m[2] ? "hangul" : "latin", start: m.index });
  return out;
}

// ---------------- per-language candidates ----------------

const JA_KEEP = /^(名詞|動詞|形容詞|副詞)/;
const JA_NUM = /^[\d０-９〇一二三四五六七八九十百千万億兆.,．，]+$/;
const HIRA_ONLY = /^[ぁ-ゖゝゞー]+$/;
const KATA_ONLY = /^[ァ-ヺー・]+$/;
const HAS_KANJI = /[㐀-䶿一-鿿豈-﫿々〆]/;

/**
 * Hardest JLPT level among the kanji of a word: 5 (N5, easy) … 1 (N1); kanji without a JLPT
 * level count as 1. Words without kanji → 0 (unknown).
 * levels: { [kanji]: jlpt } (0 = not in JLPT lists)
 */
export function kanjiLevel(word, levels) {
  let hardest = 0;
  for (const ch of word) {
    if (!HAS_KANJI.test(ch)) continue;
    const lv = levels?.[ch] || 1;
    hardest = hardest === 0 ? lv : Math.min(hardest, lv);
  }
  return hardest;
}

/**
 * Japanese tokens (furigana `tokens`) → candidates. Keeps content words (名詞 動詞 形容詞 副詞),
 * drops particles / auxiliaries / symbols, numbers, hiragana-only words and single kana;
 * katakana words (loanwords) only if `katakana` and ≥ 3 chars; kanji words only if their hardest
 * kanji is at JLPT `jaLevel` or harder (5 = keep everything).
 */
export function jaCandidates(tokens, { levels = null, jaLevel = 3, katakana = true } = {}) {
  const out = [];
  for (const t of tokens ?? []) {
    // no POS = Intl.Segmenter fallback (Learning-JP not installed): the kana / kanji rules below still drop particles
    if (t.pos && !JA_KEEP.test(t.pos)) continue;
    const lemma = normalizeText(t.basic || t.surface, "ja");
    if (!lemma || JA_NUM.test(lemma) || HIRA_ONLY.test(lemma) || [...lemma].length < 2 && !HAS_KANJI.test(lemma)) continue;
    if (KATA_ONLY.test(lemma)) {
      if (!katakana || [...lemma].length < 3) continue;
    } else if (!HAS_KANJI.test(lemma)) continue;
    else if (levels && kanjiLevel(lemma, levels) > jaLevel) continue;
    out.push({ lang: "ja", text: lemma, surface: t.surface, pos: String(t.pos ?? "").slice(0, 12), reading: t.surface === lemma ? t.reading ?? "" : "" });
  }
  return out;
}

/** Is an English word (any simple inflection) in the common list? */
export const isCommonEn = (word, common) => !!common && [...deinflect(word)].some((w) => common.has(w));

const KO_PARTICLE = /(에서|으로|에게|까지|부터|처럼|은|는|이|가|을|를|의|에|로|와|과|도|만)$/;

/**
 * Latin / Hangul / Chinese runs of one sentence → candidates for the wanted languages.
 *  - Latin: word split; English drops the common list (any inflection) and words shorter than
 *    minLen, numbers, words with digits, ALL-CAPS acronyms; lemma = lower case without 's.
 *  - vi / other Latin languages: same split, no common list (crude: Vietnamese syllables).
 *  - ko: space-separated Hangul words with one trailing particle stripped (≥ 2 syllables).
 *  - zh: Han runs of 2–4 characters as they are (no segmentation).
 */
export function otherCandidates(sentence, hint, { langs, minLen = 4, common = null } = {}) {
  const want = new Set(langs);
  const out = [];
  for (const run of runsOf(sentence)) {
    if (run.kind === "latin") {
      for (const tok of wordsOf(run.text)) {
        const w = tok.w;
        if (/\d/.test(w) || w.length < minLen || (w.length > 1 && w === w.toUpperCase())) continue;
        const lang = langOf(w, hint);
        if (!want.has(lang)) continue;
        const lemma = normalizeText(w.replace(/['’]s$/i, ""), lang);
        if (lemma.length < minLen) continue;
        if (lang === "en" && isCommonEn(lemma, common)) continue;
        out.push({ lang, text: lemma, surface: w });
      }
    } else if (run.kind === "hangul" && want.has("ko")) {
      const w = run.text.replace(KO_PARTICLE, "");
      if (w.length >= 2) out.push({ lang: "ko", text: w, surface: run.text });
    } else if (run.kind === "cjk" && want.has("zh") && langOf(run.text, hint) === "zh") {
      if (run.text.length >= 2 && run.text.length <= 4) out.push({ lang: "zh", text: run.text, surface: run.text });
    }
  }
  return out;
}

/**
 * Deduplicate candidates by item id (first sentence kept, occurrences counted) and split them
 * against the notebook and the ignore list.
 *   cands: [{ lang, text, surface, reading?, pos?, sentence }]
 *   → { fresh: [cand + { id, count }], saved: [id …] }   (fresh in page order, capped at max)
 */
export function pickCandidates(cands, { saved = new Set(), ignored = new Set(), max = Infinity } = {}) {
  const by = new Map();
  for (const c of cands) {
    const id = itemId(c.lang, c.text);
    const e = by.get(id);
    if (e) e.count++;
    else by.set(id, { ...c, id, count: 1, sentence: clip(c.sentence ?? "", 200) });
  }
  const fresh = [];
  const seen = [];
  for (const c of by.values()) {
    if (saved.has(c.id)) seen.push(c.id);
    else if (!ignored.has(c.id) && fresh.length < max) fresh.push(c);
  }
  return { fresh, saved: seen };
}

/** Candidates of a page from its sentences + Japanese tokens (tokens[i] belongs to jaSentences[i]). */
export function extractCandidates({ sentences, jaSentences = [], jaTokens = [] }, cfg, data = {}) {
  const out = [];
  const langs = new Set(cfg.langs);
  if (langs.has("ja"))
    jaSentences.forEach((s, i) => {
      for (const c of jaCandidates(jaTokens[i], { levels: data.levels, jaLevel: cfg.jaLevel ?? 3, katakana: cfg.katakana !== false })) out.push({ ...c, sentence: s.t });
    });
  for (const s of sentences) for (const c of otherCandidates(s.t, s.h, { langs: cfg.langs, minLen: cfg.minLen, common: data.common })) out.push({ ...c, sentence: s.t });
  return out;
}

/** Sentences that need the Japanese tokenizer (they contain kana / kanji read as Japanese). */
export const isJaSentence = (s) => langOf(s.t, s.h) === "ja" || (KANA.test(s.t) || (HAN.test(s.t) && s.h !== "zh"));

/** "経 済 …" level data: { "5": "一二…", "4": "…", … } → { 一: 5, … }. */
export function levelsFrom(byLevel) {
  const out = {};
  for (const [lv, chars] of Object.entries(byLevel ?? {})) for (const ch of chars) out[ch] = Number(lv);
  return out;
}

/** "word word\n# comment" → Set */
export function commonFrom(text) {
  return new Set(
    String(text ?? "")
      .split("\n")
      .filter((l) => !l.startsWith("#"))
      .join(" ")
      .split(/\s+/)
      .filter(Boolean),
  );
}
