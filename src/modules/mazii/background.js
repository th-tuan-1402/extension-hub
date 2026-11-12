// Service-worker side of the mazii module: Mazii web API calls, auth, cache.
// Tokens never leave this file (handlers only report whether one exists).
import { buildRequest, parseResponse, normalizeWords, normalizeKanji, webUrl, kanjiOf, MaziiError } from "./api.js";
import { createHanvietCache, hanvietSegments, kanjiIn } from "./hanviet.js";

let hub = null;

const TIMEOUT_MS = 8000;
const CACHE_MAX = 300;
const CACHE_TTL = 30 * 60 * 1000;
const MAX_QUERY = 40; // longer selections are sentences → left to the translate module
const cache = new Map(); // key → { at, value }

function cacheGet(key) {
  const e = cache.get(key);
  if (!e) return undefined;
  if (Date.now() - e.at > CACHE_TTL) {
    cache.delete(key);
    return undefined;
  }
  cache.delete(key); // LRU: move to the end
  cache.set(key, e);
  return e.value;
}

function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

/** Login token: cookie on mazii.net first, then the token pasted in the options tab. */
async function authInfo(cfg, { needToken = true } = {}) {
  const sec = await hub.getSecret();
  let cookie = "";
  if (needToken) try {
    cookie = (await chrome.cookies.get({ url: cfg.baseUrl, name: cfg.cookieName || "token-id" }))?.value ?? "";
  } catch {
    // invalid baseUrl or cookies API unavailable → manual token only
  }
  const token = cookie || sec.token || "";
  return {
    secret: sec.secret || "",
    token,
    source: cookie ? "cookie" : sec.token ? "manual" : "none",
    hasManual: !!sec.token,
  };
}

async function request(cfg, kind, query, auth) {
  const { url, init } = buildRequest(cfg, kind, query, auth);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, { ...init, credentials: "omit", cache: "no-store", signal: ctl.signal });
  } catch (e) {
    if (e?.name === "AbortError") throw new MaziiError("timeout", "Mazii không phản hồi (quá thời gian).");
    throw new MaziiError("network", "Không kết nối được Mazii — kiểm tra mạng hoặc Base URL.");
  } finally {
    clearTimeout(timer);
  }
  return parseResponse(res.status, await res.text());
}

async function search(cfg, kind, query, auth, { fresh = false } = {}) {
  const key = `${cfg.baseUrl}|${cfg.wordPath}|${cfg.kanjiPath}|${cfg.dict}|${kind}|${query}`;
  if (!fresh) {
    const hit = cacheGet(key);
    if (hit) return hit;
  }
  const json = await request(cfg, kind, query, auth);
  const value =
    kind === "kanji"
      ? normalizeKanji(json, { dict: cfg.dict })
      : normalizeWords(json, { dict: cfg.dict, maxWords: 5, maxMeanings: 8, maxExamples: 2 });
  cacheSet(key, value);
  return value;
}

/** payload: { text, surface } → { ok, words, kanji, url } | { ok: false, error, code, url } */
async function lookup(payload) {
  const cfg = await hub.getSettings();
  const candidates = [...new Set([payload?.text, payload?.surface].map((s) => String(s ?? "").trim()))].filter(
    (s) => s && s.length <= MAX_QUERY,
  );
  if (!candidates.length) return { ok: true, words: [], kanji: [], url: null };
  const main = candidates[0];
  const auth = await authInfo(cfg, { needToken: !!cfg.sendAuth });
  const kq = cfg.showKanji ? kanjiOf(main) : "";
  const kanjiP = kq ? search(cfg, "kanji", kq, auth).catch(() => []) : Promise.resolve([]);
  try {
    let words = [];
    for (const q of candidates) {
      words = await search(cfg, "word", q, auth);
      if (words.length) break;
    }
    const kanji = await kanjiP;
    return { ok: true, words, kanji, url: webUrl(cfg, words[0]?.word ?? main) };
  } catch (e) {
    return { ok: false, code: e.code ?? "error", error: e.message || String(e), url: webUrl(cfg, main) };
  }
}

// ---------- annotation layer "ja.hanviet" (annotate module) ----------

const HV_KEY = "mazii:hanviet"; // chrome.storage.local: { [kanji]: "HỌC" | "" } — Hán Việt never changes
const hvCache = createHanvietCache({
  load: async () => (await chrome.storage.local.get(HV_KEY))[HV_KEY] ?? {},
  save: (obj) => chrome.storage.local.set({ [HV_KEY]: obj }),
  // Hán Việt is the `mean` of the javi kanji dictionary, whatever dictionary the popup uses.
  fetch: async (query) => {
    const cfg = { ...(await hub.getSettings()), dict: "javi" };
    const auth = await authInfo(cfg, { needToken: !!cfg.sendAuth });
    return normalizeKanji(await request(cfg, "kanji", query, auth), { dict: "javi" });
  },
});

/** Why the layer can't fetch (shown in the options tab), or "" when it can. */
async function hvBlocker(cfg) {
  if (cfg.enabled === false) return "Module Mazii đang tắt.";
  const sec = await hub.getSecret();
  if (!sec.secret) return "Chưa cấu hình giá trị header x-no-encryption (Cài đặt › Mazii) — chỉ dùng được Hán Việt đã lưu sẵn.";
  return "";
}

/** { texts } → { segs: per text [{ text, ann?, key? }], partial } | null (module off). */
async function hanvietLayer({ texts = [] } = {}) {
  const cfg = await hub.getSettings();
  if (cfg.enabled === false || !texts.length) return null;
  const tokensP = hub.callModule("furigana", "tokens", { texts }).catch(() => null); // word boundaries (optional)
  await hvCache.ready();
  const canFetch = !(await hvBlocker(cfg));
  if (canFetch) await hvCache.want(kanjiIn(texts), 1000); // the rest keeps loading; the engine asks again (partial)
  const tokens = await tokensP;
  const hvOf = (ch) => {
    const v = hvCache.get(ch);
    if (v !== undefined) return v;
    return canFetch && !hvCache.isFailed(ch) ? undefined : ""; // can't get it → none (not "pending")
  };
  let partial = false;
  const segs = texts.map((t, i) => {
    const r = hanvietSegments(t, Array.isArray(tokens?.[i]) ? tokens[i] : null, hvOf);
    if (r.missing) partial = true;
    return r.segs;
  });
  return { segs, partial };
}

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    lookup,
    hanvietLayer,
    /** Options (annotate tab): can the Hán Việt layer work? → { ok, reason, cached } */
    async hanvietStatus() {
      const cfg = await hub.getSettings();
      await hvCache.ready();
      const reason = (await hvBlocker(cfg)) || (hvCache.lastError ? `Lần tải gần nhất lỗi: ${hvCache.lastError}` : "");
      return { ok: !reason, reason, cached: hvCache.size };
    },

    /** "Kiểm tra kết nối": one fresh word search, no cache. */
    async health() {
      const cfg = await hub.getSettings();
      const auth = await authInfo(cfg);
      const base = { secretSet: !!auth.secret, auth: auth.source };
      const t0 = Date.now();
      try {
        const words = await search(cfg, "word", "学校", auth, { fresh: true });
        const w = words[0];
        return {
          ...base,
          ok: words.length > 0,
          ms: Date.now() - t0,
          count: words.length,
          sample: w ? `${w.word}${w.phonetic ? ` 「${w.phonetic}」` : ""} — ${w.meanings[0]?.mean ?? ""}` : "",
          error: words.length ? "" : "API trả về rỗng cho 学校 — kiểm tra từ điển / endpoint.",
        };
      } catch (e) {
        return { ...base, ok: false, ms: Date.now() - t0, code: e.code ?? "error", error: e.message || String(e) };
      }
    },

    /** Login status without exposing the token. */
    async authStatus() {
      const cfg = await hub.getSettings();
      const a = await authInfo(cfg);
      return { source: a.source, cookie: a.source === "cookie", manual: a.hasManual, secretSet: !!a.secret, sendAuth: !!cfg.sendAuth };
    },

    clearCache() {
      const n = cache.size;
      cache.clear();
      hvCache.clearFailed();
      return n;
    },
  },
};
