// Service-worker side of the ipa module: offline CMUdict lookup (sharded, loaded lazily — after
// an SW restart only the shard of the looked-up word is re-read, ~10–200 KB), suffix derivation,
// optional online fallback, chrome.tts.
import { createDict, fetchOnlineDefault } from "./dict.js";
import { wordsOf, wordSpans, ipaSegments } from "./ipa.js";

let hub = null;

const dict = createDict({
  loadText: async (name) => {
    const r = await fetch(chrome.runtime.getURL(`modules/ipa/data/${name}.txt`));
    if (!r.ok) throw new Error(`IPA data ${name}: HTTP ${r.status}`);
    return r.text();
  },
  fetchOnline: fetchOnlineDefault,
});

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    async lookup({ text }) {
      const s = await hub.getSettings();
      if (s.enabled === false) return null;
      return dict.lookup(text, s);
    },
    /** Options test box: same lookup, but always returns something to show. */
    async test({ text }) {
      const s = await hub.getSettings();
      const words = wordsOf(text ?? "");
      return (await dict.lookup(text, { ...s, maxWords: 20 })) ?? { words: words.map((word) => ({ word, miss: true })), phrase: words.length > 1 };
    },
    async speak({ text }) {
      const s = await hub.getSettings();
      const t = String(text ?? "").slice(0, 200).trim();
      if (!t) return false;
      chrome.tts.stop();
      chrome.tts.speak(t, { lang: "en-US", rate: Number(s.ttsRate) || 1 });
      return true;
    },
    /** "Kiểm tra kết nối": looks up a known word online, bypassing the cache. */
    async health({ url } = {}) {
      const s = await hub.getSettings();
      const t0 = Date.now();
      const r = await fetchOnlineDefault("hello", url || s.onlineUrl);
      return { ok: r.ipa.length > 0, ms: Date.now() - t0, ipa: r.ipa };
    },
    async info() {
      const r = await fetch(chrome.runtime.getURL("modules/ipa/data/index.json"));
      return r.json();
    },
    clearCache: () => (dict.clearOnline(), true),
    /** Annotation layer "en.ipa" (annotate module): { texts } → { segs } | null (module off). Offline only. */
    async ipaLayer({ texts = [] } = {}) {
      const s = await hub.getSettings();
      if (s.enabled === false || !texts.length) return null;
      const spans = texts.map(wordSpans);
      const ipa = await dict.offline(spans.flatMap((l) => l.map((x) => x.w)), s);
      return { segs: texts.map((t, i) => ipaSegments(t, spans[i], (w) => ipa.get(w))) };
    },
  },
};
