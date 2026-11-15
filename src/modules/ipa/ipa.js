// Pure ARPAbet → IPA (General American) conversion + compact codec for the shipped data.
// Shared by the build script (Node), background.js (service worker) and the unit tests.

/** Every ARPAbet symbol (vowels with stress 0/1/2) — the ORDER is the data format, never reorder. */
const VOWELS = ["AA", "AE", "AH", "AO", "AW", "AY", "EH", "ER", "EY", "IH", "IY", "OW", "OY", "UH", "UW"];
const CONSONANTS = ["B", "CH", "D", "DH", "F", "G", "HH", "JH", "K", "L", "M", "N", "NG", "P", "R", "S", "SH", "T", "TH", "V", "W", "Y", "Z", "ZH"];
export const SYMBOLS = [...VOWELS.flatMap((v) => [v + "0", v + "1", v + "2"]), ...CONSONANTS];
// 69 printable ASCII chars, none of them "\t", "\n", "|".
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,-./:";
const ENC = new Map(SYMBOLS.map((s, i) => [s, ALPHABET[i]]));
const DEC = new Map(SYMBOLS.map((s, i) => [ALPHABET[i], s]));

/** ["HH","AH0","L","OW1"] → "…" (one char per phone). Throws on an unknown symbol. */
export function encode(phones) {
  return phones
    .map((p) => {
      const c = ENC.get(p);
      if (!c) throw new Error(`unknown ARPAbet symbol ${p}`);
      return c;
    })
    .join("");
}

export function decode(code) {
  return [...code].map((c) => {
    const p = DEC.get(c);
    if (!p) throw new Error(`bad code char ${JSON.stringify(c)}`);
    return p;
  });
}

const isVowel = (p) => /\d$/.test(p);
const stressOf = (p) => (isVowel(p) ? Number(p.at(-1)) : -1);
const bare = (p) => p.replace(/\d$/, "");

// Legal English syllable onsets (ARPAbet), for placing stress marks before the onset.
const ONSETS = new Set(
  [
    ...CONSONANTS.filter((c) => c !== "NG").map((c) => [c]),
    ..."P R|P L|B R|B L|T R|D R|K R|K L|G R|G L|F R|F L|TH R|SH R|S P|S T|S K|S M|S N|S L|S W|S F|T W|D W|K W|G W|TH W|P Y|B Y|F Y|V Y|M Y|K Y|HH Y|G Y|N Y|L Y|S P R|S P L|S T R|S K R|S K W|S K Y|S P Y|S M Y"
      .split("|")
      .map((s) => s.split(" ")),
  ].map((a) => a.join(" ")),
);

/** Index where the syllable of the vowel at `vi` starts (maximal legal onset after the previous vowel). */
function onsetStart(phones, vi) {
  let prev = vi - 1;
  while (prev >= 0 && !isVowel(phones[prev])) prev--;
  if (prev < 0) return 0; // first syllable takes every leading consonant
  for (let s = prev + 1; s < vi; s++) {
    if (ONSETS.has(phones.slice(s, vi).join(" "))) return s;
  }
  return vi;
}

export const DEFAULT_STYLE = { lengthMarks: false, rhotic: "r" };

/**
 * ARPAbet phones → IPA without slashes.
 * style.lengthMarks: iː uː ɑː ɔː ɝː (dictionary style) — default off (Wiktionary GA style)
 * style.rhotic: "r" (learner dictionaries) | "ɹ" (strict IPA)
 */
export function toIpa(phones, style = DEFAULT_STYLE) {
  const L = style.lengthMarks ? "ː" : "";
  const R = style.rhotic === "ɹ" ? "ɹ" : "r";
  const V = {
    AA: "ɑ" + L, AE: "æ", AO: "ɔ" + L, AW: "aʊ", AY: "aɪ", EH: "ɛ", EY: "eɪ",
    IH: "ɪ", IY: "i" + L, OW: "oʊ", OY: "ɔɪ", UH: "ʊ", UW: "u" + L,
  };
  const C = {
    B: "b", CH: "tʃ", D: "d", DH: "ð", F: "f", G: "ɡ", HH: "h", JH: "dʒ", K: "k", L: "l", M: "m", N: "n",
    NG: "ŋ", P: "p", R, S: "s", SH: "ʃ", T: "t", TH: "θ", V: "v", W: "w", Y: "j", Z: "z", ZH: "ʒ",
  };
  const sym = (p) => {
    const b = bare(p);
    if (!isVowel(p)) return C[b];
    const st = stressOf(p);
    if (b === "AH") return st === 0 ? "ə" : "ʌ";
    if (b === "ER") return st === 0 ? "ɚ" : "ɝ" + L;
    if (b === "IY" && st === 0) return "i"; // happY: never long
    return V[b];
  };
  const vowels = phones.filter(isVowel);
  const marks = new Map(); // phone index → mark placed before it
  if (vowels.length > 1) {
    phones.forEach((p, i) => {
      const st = stressOf(p);
      if (st === 1 || st === 2) marks.set(onsetStart(phones, i), st === 1 ? "ˈ" : "ˌ");
    });
  }
  return phones.map((p, i) => (marks.get(i) ?? "") + sym(p)).join("");
}

// ---------- shards ----------

/** Shard file for a word: a..z by first letter, "_" for anything else. */
export const shardOf = (word) => (/^[a-z]/.test(word) ? word[0] : "_");

/** Parse a shard text ("word\tcode|code\n…") into a Map word → [code…]. */
export function parseShard(text) {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) { // CRLF-safe: a git autocrlf checkout rewrites the shards
    const t = line.indexOf("\t");
    if (t > 0) map.set(line.slice(0, t), line.slice(t + 1).split("|"));
  }
  return map;
}

// ---------- words ----------

/** Normalize a word for the dictionary: lowercase, curly apostrophe → ', trim punctuation. */
export const normWord = (w) =>
  w
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/^['-]+|['-]+$/g, "");

/** English words of a text (letters with inner apostrophes); hyphenated words become parts. */
export const wordsOf = (text) => (String(text).match(/[A-Za-z]+(?:['’][A-Za-z]+)*/g) ?? []).map(normWord);

/** English words of a text with their offsets: [{ s, e, w (normalized) }] (same words as wordsOf). */
export function wordSpans(text) {
  const out = [];
  const re = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;
  for (let m = re.exec(String(text)); m; m = re.exec(String(text))) out.push({ s: m.index, e: m.index + m[0].length, w: normWord(m[0]) });
  return out;
}

/**
 * Annotation-layer segments of one text (annotate module contract): every word with a known IPA
 * gets { text, ann: ipa (no slashes), key: normalized word }; the rest stays plain.
 */
export function ipaSegments(text, spans, ipaOf) {
  const segs = [];
  let pos = 0;
  const plain = (t) => {
    if (!t) return;
    const last = segs[segs.length - 1];
    if (last && !last.ann) last.text += t;
    else segs.push({ text: t });
  };
  for (const sp of spans) {
    const ipa = ipaOf(sp.w);
    plain(text.slice(pos, sp.s));
    if (ipa) segs.push({ text: text.slice(sp.s, sp.e), ann: ipa, key: sp.w });
    else plain(text.slice(sp.s, sp.e));
    pos = sp.e;
  }
  plain(text.slice(pos));
  return segs;
}

// ---------- suffix derivation for words missing from the dictionary ----------

const VOICELESS = new Set(["P", "T", "K", "F", "TH"]);
const SIBILANT = new Set(["S", "Z", "SH", "ZH", "CH", "JH"]);
const last = (ph) => bare(ph.at(-1));

/** -s / -es / 's after the stem's last sound. */
const plural = (ph) => [...ph, ...(SIBILANT.has(last(ph)) ? ["IH0", "Z"] : VOICELESS.has(last(ph)) ? ["S"] : ["Z"])];
/** -ed after the stem's last sound. */
const past = (ph) => {
  const l = last(ph);
  return [...ph, ...(l === "T" || l === "D" ? ["IH0", "D"] : VOICELESS.has(l) || ["S", "SH", "CH"].includes(l) ? ["T"] : ["D"])];
};

/** Stem candidates for -ed/-ing/-er/-est: hope(d) before hop, then a doubled final consonant (plan-ned). */
const withE = (s) => [s + "e", s, s.replace(/(.)\1$/, "$1")];

/**
 * Rules: [suffix, stem candidates(word without suffix) → stems to try, phones(stemPhones) → phones].
 * Tried in order; the first stem found in the dictionary wins.
 */
const RULES = [
  ["'s", (s) => [s], plural],
  ["s'", (s) => [s], plural],
  ["ies", (s) => [s + "y"], plural],
  ["es", (s) => [s], plural],
  ["s", (s) => (s.endsWith("s") ? [] : [s]), plural],
  ["ied", (s) => [s + "y"], past],
  ["ed", withE, past],
  ["ing", withE, (ph) => [...ph, "IH0", "NG"]],
  ["ily", (s) => [s + "y"], (ph) => [...ph.slice(0, -1), "AH0", "L", "IY0"]],
  ["ly", (s) => [s], (ph) => [...ph, "L", "IY0"]],
  ["iness", (s) => [s + "y"], (ph) => [...ph.slice(0, -1), "IY0", "N", "AH0", "S"]],
  ["ness", (s) => [s], (ph) => [...ph, "N", "AH0", "S"]],
  ["ier", (s) => [s + "y"], (ph) => [...ph.slice(0, -1), "IY0", "ER0"]],
  ["er", withE, (ph) => [...ph, "ER0"]],
  ["iest", (s) => [s + "y"], (ph) => [...ph.slice(0, -1), "IY0", "AH0", "S", "T"]],
  ["est", withE, (ph) => [...ph, "AH0", "S", "T"]],
  ["less", (s) => [s], (ph) => [...ph, "L", "AH0", "S"]],
  ["ful", (s) => [s], (ph) => [...ph, "F", "AH0", "L"]],
  ["ment", (s) => [s], (ph) => [...ph, "M", "AH0", "N", "T"]],
];

/**
 * Derive phones for an unknown word from a known stem.
 * get(word) → array of ARPAbet phone arrays | undefined (synchronous dictionary access).
 * Returns { stem, phones: [[…]] } or null.
 */
export function derive(word, get) {
  for (const [suf, stems, apply] of RULES) {
    if (!word.endsWith(suf) || word.length - suf.length < 2) continue;
    const base = word.slice(0, -suf.length);
    for (const stem of new Set(stems(base))) {
      if (stem.length < 2) continue;
      const found = get(stem);
      if (found?.length) return { stem, phones: found.map(apply) };
    }
  }
  return null;
}
