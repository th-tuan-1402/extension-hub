// Adapter between Lens Hub and the vendored MouseTooltipTranslator engines (vendor/).
// Pure module (no chrome.*): registry, endpoint overrides, output normalization,
// fallback chain with a short per-pair bench, small LRU cache. Node-testable.
import google from "./vendor/translator/google.js";
import googleGTX from "./vendor/translator/googleGTX.js";
import googleV2 from "./vendor/translator/googleV2.js";
import bing from "./vendor/translator/bing.js";
import yandex from "./vendor/translator/yandex.js";
import GoogleTranslateTTS from "./vendor/tts/engine_google_tts.js";

/** Engines kept from upstream: all keyless. `site` = page shown when the engine fails. */
export const ENGINES = {
  google: { label: "Google", cls: google, site: "https://translate.google.com/?sl={from}&tl={to}&text={text}&op=translate" },
  googleGTX: { label: "Google (te_lib)", cls: googleGTX, site: "https://translate.google.com/?sl={from}&tl={to}&text={text}&op=translate" },
  googleV2: { label: "Google (web)", cls: googleV2, site: "https://translate.google.com/?sl={from}&tl={to}&text={text}&op=translate" },
  bing: { label: "Bing", cls: bing, site: "https://www.bing.com/translator?from=&to={to}&text={text}" },
  yandex: { label: "Yandex", cls: yandex, site: "https://translate.yandex.com/?source_lang={from}&target_lang={to}&text={text}" },
};

/** Endpoint groups shown in the options editor. TTS endpoints live under their own ids. */
const ENDPOINT_OWNERS = { ...Object.fromEntries(Object.entries(ENGINES).map(([id, e]) => [id, e.cls])), googleTts: GoogleTranslateTTS };
export const DEFAULT_ENDPOINTS = Object.fromEntries(
  Object.entries(ENDPOINT_OWNERS).map(([id, cls]) => [id, { ...cls.endpoints }]),
);

/** Apply settings.endpoints (overrides only) onto the engine classes. */
export function applyEndpoints(overrides = {}) {
  for (const [id, cls] of Object.entries(ENDPOINT_OWNERS)) {
    const o = overrides[id] ?? {};
    const clean = Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v.trim()));
    cls.endpoints = { ...DEFAULT_ENDPOINTS[id], ...clean };
  }
}

export function siteUrl(engine, text, from, to) {
  const tpl = (ENGINES[engine] ?? ENGINES.google).site;
  return tpl
    .replace("{from}", from === "auto" ? "auto" : encodeURIComponent(from))
    .replace("{to}", encodeURIComponent(to))
    .replace("{text}", encodeURIComponent(text.slice(0, 1000)));
}

// ---------- normalization ----------

/** "pos: a, b, c\npos2: d" (upstream google dict string) → [{ pos, terms }] */
export function parseDictString(s) {
  if (!s || typeof s !== "string") return [];
  return s
    .split("\n")
    .map((line) => {
      const i = line.indexOf(": ");
      return i < 0 ? null : { pos: line.slice(0, i), terms: line.slice(i + 2).split(", ").filter(Boolean) };
    })
    .filter((d) => d?.terms.length);
}

/**
 * Upstream BaseTranslator.translate() result → Lens Hub shape.
 *   { targetText, sourceLang, transliteration, dict, dictRaw? } → { text, detectedLang, dict, transliteration }
 */
export function normalize(res, from = "auto", maxTerms = 6) {
  // NFC: Google's dict terms use deprecated combining tone marks (U+0340/U+0341) that
  // many fonts draw detached from the vowel; NFC turns them into precomposed letters.
  const nfc = (x) => String(x).normalize("NFC");
  const text = typeof res?.targetText === "string" ? nfc(res.targetText.trim()) : "";
  if (!text) throw new Error("kết quả rỗng");
  let dict = [];
  if (Array.isArray(res.dictRaw)) {
    dict = res.dictRaw
      .filter((d) => d?.pos && Array.isArray(d.terms) && d.terms.length)
      .map((d) => ({ pos: nfc(d.pos), terms: d.terms.slice(0, maxTerms).map(nfc) }));
  } else if (res.dict) {
    dict = parseDictString(nfc(res.dict));
  }
  const detected = res.sourceLang && res.sourceLang !== "auto" ? String(res.sourceLang) : from !== "auto" ? from : "";
  const out = { text, detectedLang: detected };
  if (dict.length) out.dict = dict;
  if (typeof res.transliteration === "string" && res.transliteration.trim()) out.transliteration = nfc(res.transliteration.trim());
  return out;
}

/** Same language? ("zh-CN" ≈ "zh", "pt-BR" ≈ "pt", "iw" ≈ "he") */
export function sameLang(a, b) {
  if (!a || !b) return false;
  const base = (x) => ({ iw: "he", jw: "jv" })[x.toLowerCase().split(/[-_]/)[0]] ?? x.toLowerCase().split(/[-_]/)[0];
  return base(a) === base(b);
}

// ---------- calling with cache + fallback ----------

const CACHE_MAX = 400;
const cache = new Map();
const BENCH_MS = 10 * 60 * 1000;
const benched = new Map(); // `${engine}|${from}|${to}` → until (ms)

export function clearCache() {
  cache.clear();
  benched.clear();
}

/** One engine, no fallback, no cache. Throws on failure. */
export async function translateOnce(engine, text, from, to) {
  const e = ENGINES[engine];
  if (!e) throw new Error(`engine lạ: ${engine}`);
  return normalize(await e.cls.translate(text, from, to), from);
}

/**
 * Translate with the primary engine, then each fallback in order (benched pairs last).
 * → { text, detectedLang, dict?, transliteration?, engine }
 */
export async function translate({ text, from = "auto", to, engine = "google", fallback = [], noCache = false }) {
  text = String(text ?? "").trim();
  if (!text) throw new Error("không có văn bản");
  if (!to) throw new Error("thiếu ngôn ngữ đích");
  const now = Date.now();
  const chain = [...new Set([engine, ...fallback])].filter((id) => ENGINES[id]);
  const pk = (id) => `${id}|${from}|${to}`;
  chain.sort((a, b) => ((benched.get(pk(a)) ?? 0) > now) - ((benched.get(pk(b)) ?? 0) > now));

  const errors = [];
  for (const id of chain) {
    const key = `${id}\u0000${from}\u0000${to}\u0000${text}`;
    if (!noCache && cache.has(key)) {
      const hit = cache.get(key);
      cache.delete(key);
      cache.set(key, hit);
      return hit;
    }
    try {
      const r = { ...(await translateOnce(id, text, from, to)), engine: id };
      benched.delete(pk(id));
      cache.set(key, r);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      return r;
    } catch (err) {
      if (chain.length > 1) benched.set(pk(id), now + BENCH_MS);
      errors.push(`${ENGINES[id].label}: ${err?.message ?? err}`);
    }
  }
  const e = new Error(errors.join("; ") || "không có engine");
  e.engines = chain;
  throw e;
}

/** Guess the source language for the API from the hub's query. */
export function sourceLangOf({ lang, text = "", sentence = "" }) {
  // kana → certainly Japanese; kanji-only text could be Chinese → let the engine detect
  if (lang === "ja") return /[぀-ヿ]/.test(text + sentence) ? "ja" : "auto";
  return "auto";
}
