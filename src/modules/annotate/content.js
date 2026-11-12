// Content side of the annotate module (runs in every frame).
// TODO(annotate): register a lookup provider, e.g.
//   ctx.lookup.provide({ id: "annotate", label: "Chú thích", langs: [], async lookup(query) { … return node | null } });
export default {
  init(ctx) {
    if (ctx.settings.enabled === false) return;
  },
};
