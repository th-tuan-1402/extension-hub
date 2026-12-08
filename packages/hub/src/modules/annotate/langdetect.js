// Language of a block of page text (pure, unit-tested in langdetect.test.mjs).
// Order of evidence: the closest `lang` attribute when it fits the script of the text → the script
// itself (kana → ja, hangul → ko; Latin with many Vietnamese-only letters → vi, even against lang="en") → for ambiguous text (Han only, Latin) Chrome's language detector
// (chrome.i18n.detectLanguage, done by the caller) → a fallback (Han → ja, Latin → en).
import { KANA, HAN, HANGUL, LATIN, VI } from "../../core/lang.js";

const CJK_ATTR = new Set(["ja", "zh", "ko"]);
export const LETTER = /\p{L}/u;

const count = (re, text) => {
  let n = 0;
  for (const ch of text) if (re.test(ch)) n++;
  return n;
};

/** Dominant script of a text: "kana" (Japanese) | "hangul" | "han" | "latin" | null. */
export function scriptOf(text) {
  const t = String(text ?? "").slice(0, 600);
  const kana = count(KANA, t);
  const han = count(HAN, t);
  const hangul = count(HANGUL, t);
  const latin = count(LATIN, t);
  if (kana && kana + han >= latin) return "kana";
  if (hangul && hangul >= latin) return "hangul";
  if (han && han >= latin) return "han";
  if (latin) return "latin";
  if (kana) return "kana";
  if (hangul) return "hangul";
  if (han) return "han";
  return null;
}

/** Does language `lang` use script `script`? */
export function fits(lang, script) {
  if (!lang || !script) return false;
  if (script === "kana") return lang === "ja";
  if (script === "hangul") return lang === "ko";
  if (script === "han") return CJK_ATTR.has(lang);
  return !CJK_ATTR.has(lang); // latin
}

/** "zh-Hant" / "ZH_tw" → "zh" */
export const baseLang = (tag) => String(tag ?? "").toLowerCase().split(/[-_]/)[0];

/** Letters Vietnamese shares with French / Portuguese / Spanish (à á â ã è é ê ì í ò ó ô õ ù ú ý). */
const VI_SHARED = /[àáâãèéêìíòóôõùúýÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝ]/;
const WORD = /[\p{L}'’]+/gu;

/**
 * Vietnamese evidence in Latin text: `unique` = has a letter only Vietnamese uses (đ ơ ư ă ĩ ũ ạ…ỹ);
 * `share` = part of the words carrying a Vietnamese diacritic (unique or shared). Vietnamese prose:
 * 0.5–0.8; French / Portuguese: no unique letter; English with a Vietnamese name: low share.
 */
export function viEvidence(text, max = 600) {
  const words = String(text ?? "").slice(0, max).match(WORD) ?? [];
  let marked = 0;
  let unique = 0;
  for (const w of words) {
    if (VI.test(w)) unique++;
    if (VI.test(w) || VI_SHARED.test(w)) marked++;
  }
  const share = words.length ? marked / words.length : 0;
  // strong: Vietnamese whatever the lang attribute says (pages often keep a template's lang="en")
  const strong = unique > 0 && share >= 0.35 && (words.length >= 2 || unique === words.length);
  return { words: words.length, unique, share, strong };
}

/**
 * → { lang, detect, script, why } — `lang` is the decision (or the fallback when `detect` is true: the
 * caller may ask chrome.i18n.detectLanguage and refine it with pickDetected()). `why` names the evidence
 * (shown by the "show detected language" debug view):
 *   attr · script · vi-letters · vi-hint · page-vi · fallback
 * opts.prior = the frame's language when the page as a whole is clearly Vietnamese ("vi"), used for
 * Latin text without evidence of its own (short menu items, Vietnamese without diacritics).
 */
export function decideLang(text, attr = "", opts = {}) {
  const script = scriptOf(text);
  if (!script) return { lang: null, detect: false, script, why: "none" };
  const a = baseLang(attr);
  if (script === "latin") {
    const vi = viEvidence(text);
    if (vi.strong) return { lang: "vi", detect: false, script, why: "vi-letters" };
    if (a && fits(a, script)) return { lang: a, detect: false, script, why: "attr" };
    if (vi.unique) return { lang: "vi", detect: true, script, why: "vi-hint" }; // e.g. English text quoting a name
    if (opts.prior === "vi") return { lang: "vi", detect: true, script, why: "page-vi" };
    return { lang: "en", detect: true, script, why: "fallback" };
  }
  if (a && fits(a, script)) return { lang: a, detect: false, script, why: "attr" };
  if (script === "kana") return { lang: "ja", detect: false, script, why: "script" };
  if (script === "hangul") return { lang: "ko", detect: false, script, why: "script" };
  return { lang: "ja", detect: true, script, why: "fallback" }; // han
}

/** Is the page (a sample of its text) clearly Vietnamese? → "vi" | null; undefined = too little text yet. */
export function pagePrior(sample) {
  const vi = viEvidence(sample, 4000);
  if (vi.words < 20) return undefined;
  return vi.unique >= 3 && vi.share >= 0.3 ? "vi" : null;
}

/**
 * chrome.i18n.detectLanguage result → a language that fits the script, else `fallback`.
 * Only trusted when reliable or ≥ 60 % of the text; `strict` (the fallback rests on Vietnamese evidence:
 * why = page-vi / vi-hint) → only when reliable — Chrome calls Vietnamese without diacritics
 * "gl 100 %, not reliable".
 */
export function pickDetected(result, script, fallback, strict = false) {
  const top = result?.languages?.[0];
  if (!top?.language || !(result.isReliable || (!strict && (top.percentage ?? 0) >= 60))) return fallback;
  const l = baseLang(top.language);
  if (l === "und") return fallback;
  if (script === "han") return l === "zh" || l === "ja" ? l : fallback;
  return fits(l, script) ? l : fallback;
}

/** Lang attribute to trust for a block: <html lang> is dropped on a clearly Vietnamese page (templates keep lang="en"). */
export const blockAttr = (tag, fromRoot, prior) => (fromRoot && prior === "vi" ? "" : baseLang(tag));
