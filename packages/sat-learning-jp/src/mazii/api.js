// Pure Mazii API helpers (no chrome.*): request builder, response parsing, normalizer.
// Used by background.js and unit-tested in api.test.mjs.
import { kindLabel } from "./kinds.js";

export class MaziiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code; // config | network | timeout | http | auth | encrypted | format
    this.status = status;
  }
}

const KANJI = /[㐀-䶿一-鿿豈-﫿々]/;
export const hasKanji = (s) => KANJI.test(s ?? "");

export function joinUrl(base, path) {
  let u;
  try {
    u = new URL(String(path ?? ""), String(base ?? "").replace(/\/*$/, "/"));
  } catch {
    throw new MaziiError("config", "Cấu hình endpoint Mazii không hợp lệ (Base URL / đường dẫn).");
  }
  if (!/^https?:$/.test(u.protocol)) throw new MaziiError("config", "Endpoint Mazii phải là http(s).");
  return u.href;
}

/**
 * kind: "word" | "kanji". cfg = module settings. auth = { secret, token } from secrets/cookie.
 * Returns { url, init } for fetch().
 */
export function buildRequest(cfg, kind, query, auth = {}) {
  const path = kind === "kanji" ? cfg.kanjiPath : cfg.wordPath;
  const url = joinUrl(cfg.baseUrl, path);
  const headers = {};
  for (const [k, v] of Object.entries(cfg.headers ?? {})) if (k && v != null && v !== "") headers[k] = String(v);
  if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
  if (cfg.secretHeader && auth.secret) headers[cfg.secretHeader] = auth.secret;
  if (cfg.sendAuth && cfg.authHeader && auth.token) headers[cfg.authHeader] = auth.token;
  return {
    url,
    init: { method: "POST", headers, body: JSON.stringify({ dict: cfg.dict || "javi", query, page: 1 }) },
  };
}

/** HTTP status + body text → parsed JSON, or a MaziiError with a short Vietnamese message. */
export function parseResponse(status, text) {
  if (status === 401 || status === 403) {
    throw new MaziiError("auth", `Mazii từ chối truy cập (HTTP ${status}) — kiểm tra đăng nhập / token.`, status);
  }
  if (status < 200 || status >= 300) throw new MaziiError("http", `Mazii trả lỗi HTTP ${status}.`, status);
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new MaziiError("format", "Phản hồi Mazii không phải JSON — API có thể đã đổi, kiểm tra endpoint.", status);
  }
  if (json && typeof json === "object" && "encryptedData" in json) {
    throw new MaziiError("encrypted", "Mazii trả dữ liệu mã hoá — thiếu hoặc sai header x-no-encryption (Cài đặt › Mazii).", status);
  }
  if (json?.status != null && Number(json.status) >= 400) {
    const s = Number(json.status);
    throw new MaziiError(s === 401 || s === 403 ? "auth" : "http", `Mazii báo lỗi ${s}${json.message ? `: ${json.message}` : ""}.`, s);
  }
  return json;
}

const stripTags = (s) => String(s ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();

/** Word search JSON → [{ word, phonetic, hanviet, level, meanings: [{ kind, kindLabel, mean, examples }] }]. */
export function normalizeWords(json, { dict = "javi", maxWords = 5, maxMeanings = 6, maxExamples = 2 } = {}) {
  const words = json?.data?.words;
  if (!Array.isArray(words)) throw new MaziiError("format", "API Mazii đã đổi định dạng (thiếu data.words).");
  return words
    .filter((w) => w && w.word)
    .slice(0, maxWords)
    .map((w) => ({
      word: String(w.word),
      phonetic: stripTags(w.phonetic),
      hanviet: dict === "javi" ? stripTags(w.han) : "",
      level: Array.isArray(w.level) ? w.level.join(", ") : stripTags(w.level),
      meanings: (Array.isArray(w.means) ? w.means : [])
        .filter((m) => m && m.mean)
        .slice(0, maxMeanings)
        .map((m) => ({
          kind: String(m.kind ?? "").trim(),
          kindLabel: kindLabel(m.kind, dict),
          mean: stripTags(m.mean),
          examples: (Array.isArray(m.examples) ? m.examples : [])
            .filter((e) => e && e.content)
            .slice(0, maxExamples)
            .map((e) => ({ ja: stripTags(e.content), reading: stripTags(e.transcription), mean: stripTags(e.mean) })),
        })),
    }));
}

/** "1. trường học; …\nVD: …\n2. học" → "trường học; … · học" (numbered lines only, max 3). */
export function kanjiGloss(detail, max = 3) {
  const lines = String(detail ?? "")
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => /^\d+[.)]/.test(l))
    .map((l) => stripTags(l.replace(/^\d+[.)]\s*/, "")).replace(/[;,\s]+$/, ""));
  return lines.slice(0, max).join(" · ");
}

/** Kanji search JSON → [{ kanji, hanviet, mean, on, kun, level, strokes }]. */
export function normalizeKanji(json, { dict = "javi" } = {}) {
  const list = json?.results;
  if (!Array.isArray(list)) throw new MaziiError("format", "API Mazii đã đổi định dạng (thiếu results).");
  return list
    .filter((k) => k && k.kanji)
    .map((k) => ({
      kanji: String(k.kanji),
      hanviet: dict === "javi" ? stripTags(k.mean) : "",
      mean: kanjiGloss(k.detail) || (dict === "javi" ? "" : stripTags(k.mean)),
      on: stripTags(k.on),
      kun: stripTags(k.kun),
      level: Array.isArray(k.level) ? k.level.join(", ") : stripTags(k.level),
      strokes: k.stroke_count ? Number(k.stroke_count) || null : null,
    }));
}

/** Detail page on mazii.net for a word (template with {dict} / {word}). */
export function webUrl(cfg, word) {
  const tpl = cfg.webUrl || "https://mazii.net/vi-VN/search/word/{dict}/{word}";
  return tpl.replaceAll("{dict}", encodeURIComponent(cfg.dict || "javi")).replaceAll("{word}", encodeURIComponent(word ?? ""));
}

/** Unique kanji of a string, in order (kanji search query). */
export function kanjiOf(text, max = 6) {
  return [...new Set([...String(text ?? "")].filter((c) => KANJI.test(c) && c !== "々"))].slice(0, max).join("");
}
