// Service-worker side of the translate module: engines, cache, fallback, TTS, health.
import { ENGINES, DEFAULT_ENDPOINTS, applyEndpoints, clearCache, translate, translateOnce, sameLang, sourceLangOf, siteUrl } from "./engines.js";
import * as tts from "./tts.js";

let hub = null;
let endpointsKey = "";

async function settings() {
  const s = await hub.getSettings();
  const k = JSON.stringify(s.endpoints ?? {});
  if (k !== endpointsKey) {
    endpointsKey = k;
    applyEndpoints(s.endpoints);
    clearCache();
  }
  return s;
}

const opts = (s, extra) => ({ engine: s.engine, fallback: s.fallback ?? [], ...extra });

/**
 * Popup lookup. → null (nothing to show) | {
 *   from, to, main: Result, surface?: Result, site, alt?: true (target2 used)
 * }
 */
async function lookup({ text, surface, lang, sentence }) {
  const s = await settings();
  if (!s.enabled) return null;
  const from = sourceLangOf({ lang, text, sentence });
  let to = s.target || "vi";
  const alt = () => s.target2 && !sameLang(s.target2, to) && s.target2;
  if (from !== "auto" && sameLang(from, to)) {
    if (!alt()) return null;
    to = alt();
  }
  const wantSurface = lang === "ja" && surface && surface !== text;
  let [main, surf] = await Promise.all([
    translate(opts(s, { text, from, to })),
    wantSurface ? translate(opts(s, { text: surface, from, to })).catch(() => null) : null,
  ]);
  let usedAlt = to !== s.target;
  if (!usedAlt && sameLang(main.detectedLang, to)) {
    // the text is already in the target language
    if (!alt()) return null;
    to = alt();
    usedAlt = true;
    [main, surf] = await Promise.all([
      translate(opts(s, { text, from: main.detectedLang, to })),
      wantSurface ? translate(opts(s, { text: surface, from: main.detectedLang, to })).catch(() => null) : null,
    ]);
  }
  if (surf && surf.text === main.text) surf = null;
  return {
    from: main.detectedLang || from,
    to,
    main,
    ...(surf ? { surface: surf } : {}),
    ...(usedAlt ? { alt: true } : {}),
    site: siteUrl(main.engine, text, from, to),
  };
}

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    lookup,
    /** { text, from?, to?, engine?, noCache? } → { text, detectedLang, dict?, transliteration?, engine } */
    async translate({ text, from = "auto", to, engine, noCache }) {
      const s = await settings();
      return translate(opts(s, { text, from, to: to || s.target, noCache, ...(engine ? { engine, fallback: [] } : {}) }));
    },
    /** { text, lang } → { engine, fallback? } — resolves when playback ends */
    async speak(p) {
      return tts.speak(hub, await settings(), p);
    },
    stop: () => tts.stop(hub),
    voices: () => tts.voices(),
    /** Engine catalog + default endpoints for the options page. */
    engines: () => ({
      engines: Object.entries(ENGINES).map(([id, e]) => ({ id, label: e.label })),
      endpoints: DEFAULT_ENDPOINTS,
    }),
    /**
     * Connection check of one engine (default: the selected one), bypassing cache + fallback.
     * { engine?, tts? } → { ok, engine, ms, sample?, detail?, error? }
     */
    async health({ engine, tts: checkTts } = {}) {
      const s = await settings();
      const t0 = Date.now();
      if (checkTts) {
        try {
          return { ok: true, ...(await tts.healthTts(s)) };
        } catch (e) {
          return { ok: false, engine: s.ttsEngine, ms: Date.now() - t0, error: String(e?.message ?? e) };
        }
      }
      const id = engine || s.engine;
      try {
        const to = !s.target || sameLang(s.target, "en") ? "vi" : s.target;
        const r = await translateOnce(id, "hello", "en", to);
        return { ok: true, engine: id, ms: Date.now() - t0, sample: r.text };
      } catch (e) {
        return { ok: false, engine: id, ms: Date.now() - t0, error: String(e?.message ?? e) };
      }
    },
  },
};
