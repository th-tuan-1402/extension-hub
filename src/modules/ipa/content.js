// Content side of the ipa module: registers the "IPA" popup section. Lookup runs in background.
import { renderIpa, CSS } from "./render.js";

export default {
  init(ctx) {
    let on = ctx.settings.enabled !== false;
    ctx.onSettings((s) => (on = s.enabled !== false));
    ctx.lookup.provide({
      id: "ipa",
      label: "IPA (US)",
      langs: ["en"],
      css: CSS,
      async lookup(query) {
        if (!on) return null;
        const res = await ctx.call("lookup", { text: query.text });
        if (!res) return null;
        const node = renderIpa(res, { speak: (text) => ctx.call("speak", { text }) });
        if (node) node.dataset.part = "ipa";
        return node;
      },
    });
  },
};
