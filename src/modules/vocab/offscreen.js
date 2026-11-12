// Offscreen side of the vocab module: confirm Japanese candidates in one batch with the furigana
// module's tokenizer (kuromoji, loaded once in this shared document). Called in-process through the
// core registry, so no second copy of the 17 MB dictionary is loaded.
import { OFFSCREEN } from "../../core/registry.offscreen.js";

export default {
  handlers: {
    /** { cands: [{ text, offset }] } → [{ surface, basic, reading, pos, start, end } | null] */
    async jaConfirm({ cands = [] } = {}) {
      const wordAt = OFFSCREEN.furigana?.handlers?.wordAt;
      if (!wordAt) throw new Error("furigana tokenizer not built");
      const out = [];
      for (const c of cands.slice(0, 1000)) {
        try {
          out.push(await wordAt({ text: c.text, offset: c.offset }));
        } catch {
          out.push(null);
        }
      }
      return out;
    },
  },
};
