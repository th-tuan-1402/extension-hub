// Language of a piece of page text, from its script + the page's lang hints.
// Shared by the lookup popup (and later by annotation layers).
//   kana → ja · hangul → ko · Han only → zh if the element/page says zh, else ja
//   Latin with Vietnamese letters → vi · other Latin → element/page lang if it is a Latin-script
//   language, else en

export const KANA = /[぀-ヿㇰ-ㇿｦ-ﾟ]/;
export const HAN = /[㐀-䶿一-鿿豈-﫿々〆]/;
export const HANGUL = /[가-힯ᄀ-ᇿ㄰-㆏]/;
export const LATIN = /[A-Za-zÀ-ɏḀ-ỿ]/;
/** Letters only Vietnamese uses: đ ơ ư ă ĩ ũ + the Latin Extended Additional block (ạ ả ấ ầ ẩ ẫ ậ … ỹ).
 *  à á â ã è é ê ì í ò ó ô õ ù ú ý are shared with French / Portuguese / …, so they need the page hint. */
export const VI = /[đĐơƠưƯăĂĩĨũŨẠ-ỹ]/;
/** One "word" character of a Latin-script language (letters incl. diacritics, apostrophe, hyphen). */
export const LATIN_WORD = /[A-Za-zÀ-ÖØ-öø-ɏḀ-ỿ'’-]/;

const LATIN_LANGS = new Set(["en", "vi", "fr", "de", "es", "it", "pt", "nl", "id", "ms", "tl", "sv", "da", "no", "pl", "cs", "tr"]);

/** Base language from the closest [lang] (element) or <html lang>, e.g. "zh-TW" → "zh". */
export function langHint(el) {
  const tag = el?.closest?.("[lang]")?.getAttribute("lang") || globalThis.document?.documentElement?.lang || "";
  return tag.toLowerCase().split(/[-_]/)[0];
}

/** @returns "ja" | "zh" | "ko" | "vi" | "en" | <other Latin lang> | null */
export function detectLang(text, hint = "") {
  if (!text) return null;
  if (KANA.test(text)) return "ja";
  if (HANGUL.test(text)) return "ko";
  if (HAN.test(text)) return hint === "zh" ? "zh" : "ja";
  if (LATIN.test(text)) {
    if (VI.test(text)) return "vi";
    return LATIN_LANGS.has(hint) ? hint : "en";
  }
  return null;
}

// ---------- Japanese words without the furigana tokenizer ----------
// The tokenizer (kuromoji) lives in the furigana module, which may be a satellite that is not installed
// (docs/adr/0001-satellite-extensions.md › degradation). Intl.Segmenter("ja") gives coarser words, no reading,
// no dictionary form; same shape as furigana's `tokens` / `wordAt`.

let jaSeg = null;
const segmenter = () => (jaSeg ??= typeof Intl?.Segmenter === "function" ? new Intl.Segmenter("ja", { granularity: "word" }) : null);

/** text → [{ surface, basic, reading: "", pos: "", start, end }] for every word-like segment. */
export function jaSegments(text) {
  const seg = segmenter();
  if (!seg) return [];
  const out = [];
  for (const s of seg.segment(String(text ?? ""))) {
    if (!s.isWordLike) continue;
    out.push({ surface: s.segment, basic: s.segment, reading: "", pos: "", start: s.index, end: s.index + s.segment.length });
  }
  return out;
}

/** The word covering text[offset], or null (same shape as furigana's wordAt). */
export const jaSegmentAt = (text, offset) => jaSegments(text).find((w) => offset >= w.start && offset < w.end) ?? null;
