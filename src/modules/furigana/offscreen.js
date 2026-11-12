// Offscreen: kuromoji (~17 MB dictionary) loaded once for every tab and frame.
import TokenizerBuilder from "kuromoji/src/TokenizerBuilder";
import { tokensToSegments, tokensToLayerSegments, kataToHira } from "./furigana.js";

let tokenizerReady = null;
let levelsReady = null;

function tokenizer() {
  tokenizerReady ??= new Promise((resolve, reject) => {
    new TokenizerBuilder({ dicPath: chrome.runtime.getURL("modules/furigana/dict/") }).build((err, t) =>
      err ? reject(err) : resolve(t),
    );
  });
  return tokenizerReady;
}

function levels() {
  levelsReady ??= fetch(chrome.runtime.getURL("modules/furigana/data/kanji-levels.json")).then((r) => r.json());
  return levelsReady;
}

export default {
  init() {
    tokenizer(); // warm up
  },
  handlers: {
    /** { texts: string[], mode } → { segs: Segment[][] } */
    async tokenize({ texts, mode }) {
      const [tk, lv] = await Promise.all([tokenizer(), levels()]);
      return { segs: texts.map((text) => tokensToSegments(tk.tokenize(text), mode, lv)) };
    },
    /** { texts, mode } → { segs: per text [{ text, ann?, key?, g?, j? }] } (annotation layer segments) */
    async layer({ texts, mode }) {
      const [tk, lv] = await Promise.all([tokenizer(), levels()]);
      return { segs: texts.map((text) => tokensToLayerSegments(tk.tokenize(text), mode, lv)) };
    },
    /** { texts } → per text, every token: [{ surface, basic, reading (hiragana), pos, start, end }] — batched. */
    async tokens({ texts }) {
      const tk = await tokenizer();
      return texts.map((text) => {
        let pos = 0;
        return tk.tokenize(text).map((t) => {
          const start = pos;
          pos += t.surface_form.length;
          return {
            surface: t.surface_form,
            basic: t.basic_form && t.basic_form !== "*" ? t.basic_form : t.surface_form,
            reading: t.reading && t.reading !== "*" ? kataToHira(t.reading) : "",
            pos: t.pos,
            start,
            end: pos,
          };
        });
      });
    },
    /** { text, offset } → the token covering text[offset]: { surface, basic, reading, pos, start, end } | null */
    async wordAt({ text, offset }) {
      const tk = await tokenizer();
      let pos = 0;
      for (const t of tk.tokenize(text)) {
        const end = pos + t.surface_form.length;
        if (offset >= pos && offset < end) {
          const reading = t.reading && t.reading !== "*" ? kataToHira(t.reading) : "";
          return {
            surface: t.surface_form,
            basic: t.basic_form && t.basic_form !== "*" ? t.basic_form : t.surface_form,
            reading,
            pos: t.pos,
            start: pos,
            end,
          };
        }
        pos = end;
      }
      return null;
    },
  },
};
