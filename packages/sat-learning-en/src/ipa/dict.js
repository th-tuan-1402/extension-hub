// Word / phrase → IPA, independent of chrome.* (the background passes the loaders in; the
// unit tests pass fs-based ones). Shards are parsed once and kept in memory.
import { decode, toIpa, derive, parseShard, shardOf, wordsOf } from "./ipa.js";

const uniq = (a) => [...new Set(a)];

/** "https://x/{word}" → URL with the encoded word. */
export const fillUrl = (tpl, word) => tpl.replaceAll("{word}", encodeURIComponent(word));

/**
 * loadText(shardName) → Promise<string>           offline data (a.txt …)
 * fetchOnline(word, urlTemplate) → Promise<{ ipa: string[] }>   online fallback (throws on network error)
 */
export function createDict({ loadText, fetchOnline, cacheSize = 500 }) {
  const shards = new Map(); // name → Promise<Map word → [code…]>
  const online = new Map(); // endpoint + word → { ipa }   (bounded, insertion-ordered)

  function shard(name) {
    if (!shards.has(name)) {
      const p = loadText(name).then(parseShard);
      p.catch(() => shards.delete(name)); // retry next time
      shards.set(name, p);
    }
    return shards.get(name);
  }

  /** Load every shard `words` (and their stems — same first letter) need → sync get(word). */
  async function getterFor(words) {
    const names = uniq(words.map(shardOf));
    const maps = new Map(await Promise.all(names.map(async (n) => [n, await shard(n)])));
    return (w) => maps.get(shardOf(w))?.get(w)?.map(decode);
  }

  async function fromOnline(word, url) {
    const key = `${url} ${word}`; // a changed endpoint never serves old answers
    if (online.has(key)) return online.get(key);
    const r = await fetchOnline(word, url);
    if (online.size >= cacheSize) online.delete(online.keys().next().value);
    online.set(key, r);
    return r;
  }

  /** One word → { word, src: "cmu"|"derived"|"online", ipa: [...], stem? } | { word, miss: true, error? } */
  async function word(w, get, s) {
    const style = { lengthMarks: s.lengthMarks, rhotic: s.rhotic };
    const max = s.showVariants === false ? 1 : 3;
    const found = get(w);
    if (found) return { word: w, src: "cmu", ipa: uniq(found.map((p) => toIpa(p, style))).slice(0, max) };
    if (s.derive !== false) {
      const d = derive(w, get);
      if (d) return { word: w, src: "derived", stem: d.stem, ipa: uniq(d.phones.map((p) => toIpa(p, style))).slice(0, max) };
    }
    if (s.online && s.onlineUrl && fetchOnline) {
      try {
        const r = await fromOnline(w, s.onlineUrl);
        if (r.ipa?.length) return { word: w, src: "online", ipa: r.ipa.slice(0, max) };
      } catch (e) {
        return { word: w, miss: true, error: String(e?.message ?? e) };
      }
    }
    return { word: w, miss: true };
  }

  return {
    /**
     * A word or short phrase (≤ s.maxWords words) → null when there is nothing to show, else
     * { words: [word result…], phrase, web (source website link), error (first online error) }.
     */
    async lookup(text, s) {
      const words = wordsOf(text ?? "");
      if (!words.length || words.length > (s.maxWords ?? 5)) return null;
      const get = await getterFor(words);
      const out = await Promise.all(words.map((w) => word(w, get, s)));
      const err = out.find((r) => r.error)?.error ?? null;
      if (!out.some((r) => !r.miss) && !err) return null;
      return { words: out, phrase: words.length > 1, web: s.webUrl ? fillUrl(s.webUrl, words.join(" ")) : null, error: err };
    },
    /**
     * Offline only (page annotations: no network per word): words → Map word → first IPA | null.
     * Dictionary first, then a derived form when `s.derive` allows.
     */
    async offline(words, s = {}) {
      const list = uniq(words.filter(Boolean));
      const out = new Map();
      if (!list.length) return out;
      const get = await getterFor(list);
      const style = { lengthMarks: s.lengthMarks, rhotic: s.rhotic };
      for (const w of list) {
        const found = get(w);
        if (found?.length) out.set(w, toIpa(found[0], style));
        else if (s.derive !== false) {
          const d = derive(w, get);
          out.set(w, d ? toIpa(d.phones[0], style) : null);
        } else out.set(w, null);
      }
      return out;
    },
    clearOnline: () => online.clear(),
  };
}

/**
 * dictionaryapi.dev-shaped JSON → IPA strings without slashes, US first.
 * Accepts [{ phonetic?, phonetics: [{ text, audio }] }]; anything else → [].
 */
export function parseOnline(json) {
  if (!Array.isArray(json)) return [];
  const all = [];
  for (const e of json) {
    for (const p of e?.phonetics ?? []) if (p?.text) all.push({ text: p.text, us: /-us\.mp3$/i.test(p.audio ?? "") });
    if (e?.phonetic) all.push({ text: e.phonetic, us: false });
  }
  all.sort((a, b) => b.us - a.us);
  return uniq(all.map((p) => p.text.trim().replace(/^[/[]|[/\]]$/g, "")).filter(Boolean)).slice(0, 3);
}

/** Default online fetcher (background / options). 404 = not found, other failures throw. */
export async function fetchOnlineDefault(word, tpl) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(fillUrl(tpl, word), { signal: ctl.signal });
    if (r.status === 404) return { ipa: [] };
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return { ipa: parseOnline(await r.json()) };
  } catch (e) {
    throw new Error(e?.name === "AbortError" ? "hết thời gian chờ" : e?.message ?? String(e));
  } finally {
    clearTimeout(timer);
  }
}
