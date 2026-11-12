// Japanese tokenizer services (offscreen kuromoji) + the reading layers of the annotate module.
// Per-tab on/off, the Alt+Shift+F command, the page rewriting and the layer options (script,
// colors — passed in `opts`) moved to the annotate module.
import { colorize } from "./render.js";

let hub = null;

/** Annotation layer: { texts } → { segs: per text [{ text, ann?, key?, color?, baseColor? }] } | null (module off). */
async function layer(texts, mode, opts) {
  if ((await hub.getSettings()).enabled === false || !texts?.length) return null;
  const { segs } = await hub.offscreen("layer", { texts, mode });
  return { segs: segs.map((s) => colorize(s, opts)) };
}

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    tokenize: (payload) => hub.offscreen("tokenize", payload),
    wordAt: (payload) => hub.offscreen("wordAt", payload),
    tokens: (payload) => hub.offscreen("tokens", payload),
    /** Layer "ja.reading": opts = { mode, colorEnabled, colorBy, colorWhat, colorTheme } (meta options). */
    readingLayer: ({ texts, opts = {} } = {}) => layer(texts, opts.mode || "hiragana", opts),
    /** Layer "ja.romaji": always romaji, uncolored (e.g. kana above, romaji below). */
    romajiLayer: ({ texts } = {}) => layer(texts, "romaji", {}),
  },
};
