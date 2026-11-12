// Language of a block of page text (pure, unit-tested in langdetect.test.mjs).
// Order of evidence: the closest `lang` attribute when it fits the script of the text → the script
// itself (kana → ja, hangul → ko) → for ambiguous text (Han only, Latin) Chrome's language detector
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

/**
 * → { lang, detect } — `lang` is the decision (or the fallback when `detect` is true: the caller may
 * ask chrome.i18n.detectLanguage and refine it with pickDetected()).
 */
export function decideLang(text, attr = "") {
  const script = scriptOf(text);
  if (!script) return { lang: null, detect: false, script };
  const a = baseLang(attr);
  if (a && fits(a, script)) return { lang: a, detect: false, script };
  if (script === "kana") return { lang: "ja", detect: false, script };
  if (script === "hangul") return { lang: "ko", detect: false, script };
  if (script === "han") return { lang: "ja", detect: true, script };
  if (VI.test(text)) return { lang: "vi", detect: false, script };
  return { lang: "en", detect: true, script };
}

/**
 * chrome.i18n.detectLanguage result → a language that fits the script, else `fallback`.
 * Only trusted when reliable or ≥ 60 % of the text.
 */
export function pickDetected(result, script, fallback) {
  const top = result?.languages?.[0];
  if (!top?.language || !(result.isReliable || (top.percentage ?? 0) >= 60)) return fallback;
  const l = baseLang(top.language);
  if (l === "und") return fallback;
  if (script === "han") return l === "zh" || l === "ja" ? l : fallback;
  return fits(l, script) ? l : fallback;
}
