// Pure helpers: split a morphological token into ruby parts.
// No DOM, no chrome.* — unit-tested with `node --test`.
import { toRomaji } from "wanakana";

// Kanji, iteration marks and the small ヵ/ヶ counters need a reading.
export const KANJI_RE = /[㐀-䶿一-鿿豈-﫿\u{20000}-\u{2FA1F}々〆〇ヵヶ]/u;
const KANA_RE = /[ぁ-ゖゝゞァ-ヴヷ-ヺー-ヾ]/;

export const hasKanji = (s) => KANJI_RE.test(s);

/** Katakana → hiragana by code point shift; keeps ー and other characters. */
export function kataToHira(s) {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0);
    out += c >= 0x30a1 && c <= 0x30f6 && c !== 0x30f5 && c !== 0x30f6
      ? String.fromCodePoint(c - 0x60)
      : ch;
  }
  return out;
}

export function hiraToKata(s) {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0);
    out += c >= 0x3041 && c <= 0x3096 ? String.fromCodePoint(c + 0x60) : ch;
  }
  return out;
}

/** Convert a hiragana reading into the furigana script the user picked. */
export function toScript(hira, mode) {
  if (mode === "katakana") return hiraToKata(hira);
  if (mode === "romaji") return toRomaji(hira);
  return hira;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Split a surface into runs: kana runs (no reading needed) and the rest. */
function runs(surface) {
  const out = [];
  for (const ch of surface) {
    const kana = KANA_RE.test(ch) && !KANJI_RE.test(ch);
    const last = out[out.length - 1];
    if (last && last.kana === kana) last.t += ch;
    else out.push({ t: ch, kana });
  }
  return out;
}

/**
 * Align a token's reading with its surface so okurigana stays outside the ruby.
 *   alignReading("食べる", "タベル") → [{t:"食", r:"た"}, {t:"べる"}]
 * @param {string} surface token text as it appears on the page
 * @param {string} reading token reading (katakana or hiragana)
 * @returns {{t:string, r?:string}[]} parts; `r` is hiragana
 */
export function alignReading(surface, reading) {
  if (!reading || !hasKanji(surface)) return [{ t: surface }];
  const hiraReading = kataToHira(reading);
  const rs = runs(surface);
  if (rs.length === 1) return [{ t: surface, r: hiraReading }];

  const pattern = "^" + rs.map((r) => (r.kana ? escapeRe(kataToHira(r.t)) : "(.+?)")).join("") + "$";
  const m = new RegExp(pattern, "u").exec(hiraReading);
  if (!m) return [{ t: surface, r: hiraReading }];

  let g = 1;
  return rs.map((r) => (r.kana ? { t: r.t } : { t: r.t, r: m[g++] }));
}

/**
 * Highest grade / JLPT level among the kanji of a part.
 * levels: { "漢": [grade, jlpt] } — jlpt 5..1 (N5..N1), 0 = unknown.
 */
export function partLevels(text, levels) {
  let grade = 0;
  let jlpt = 0; // lower number = harder, so track the hardest seen
  for (const ch of text) {
    const lv = levels?.[ch];
    if (!lv) continue;
    if (lv[0] > grade) grade = lv[0];
    if (lv[1] && (jlpt === 0 || lv[1] < jlpt)) jlpt = lv[1];
  }
  return { grade, jlpt };
}

/**
 * kuromoji tokens → annotation-layer segments (contract of the annotate module):
 *   [{ text, ann?, key?, g?, j? }] — `ann` the reading in the chosen script, `key` the token's dictionary
 *   form (the notebook filter matches it), g / j its grade / JLPT level. Adjacent plain parts are merged.
 */
export function tokensToLayerSegments(tokens, mode, levels) {
  const segs = [];
  const pushText = (t) => {
    const last = segs[segs.length - 1];
    if (last && !last.ann) last.text += t;
    else segs.push({ text: t });
  };
  for (const tk of tokens) {
    const reading = tk.reading && tk.reading !== "*" ? tk.reading : "";
    const key = tk.basic_form && tk.basic_form !== "*" ? tk.basic_form : tk.surface_form;
    for (const p of alignReading(tk.surface_form, reading)) {
      if (!p.r || kataToHira(p.t) === p.r) {
        pushText(p.t);
        continue;
      }
      const { grade, jlpt } = partLevels(p.t, levels);
      segs.push({ text: p.t, ann: toScript(p.r, mode), key, g: grade, j: jlpt });
    }
  }
  return segs;
}

/**
 * Turn kuromoji tokens into the compact segment list sent to content scripts:
 *   [[text], [text, reading, grade, jlpt], ...]
 * Adjacent plain-text segments are merged.
 */
export function tokensToSegments(tokens, mode, levels) {
  const segs = [];
  const pushText = (t) => {
    const last = segs[segs.length - 1];
    if (last && last.length === 1) last[0] += t;
    else segs.push([t]);
  };
  for (const tk of tokens) {
    const reading = tk.reading && tk.reading !== "*" ? tk.reading : "";
    for (const p of alignReading(tk.surface_form, reading)) {
      if (!p.r || kataToHira(p.t) === p.r) {
        pushText(p.t);
        continue;
      }
      const { grade, jlpt } = partLevels(p.t, levels);
      segs.push([p.t, toScript(p.r, mode), grade, jlpt]);
    }
  }
  return segs;
}
