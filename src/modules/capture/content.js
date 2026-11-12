// Content side of the capture module (runs in every frame).
// TODO(capture): register a lookup provider, e.g.
//   ctx.lookup.provide({ id: "capture", label: "Chụp màn hình", langs: [], async lookup(query) { … return node | null } });
export default {
  init(ctx) {
    if (ctx.settings.enabled === false) return;
  },
};
