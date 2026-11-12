// Content side of the highlight module (runs in every frame).
// TODO(highlight): register a lookup provider, e.g.
//   ctx.lookup.provide({ id: "highlight", label: "Highlight", langs: [], async lookup(query) { … return node | null } });
export default {
  init(ctx) {
    if (ctx.settings.enabled === false) return;
  },
};
