// Content side of the review module (top frame only): menu item + shortcut "open a review session".
const ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="13" height="15" rx="2"/><path d="M8 3h11a2 2 0 0 1 2 2v12"/><path d="m7 14 2 2 4-4"/></svg>';

export default {
  init(ctx) {
    if (!ctx.isTop) return;
    const open = () => ctx.call("open", {});
    ctx.shortcuts.on("open", open);
    ctx.menu.add({ id: "open", label: "Ôn tập từ vựng", short: "Ôn tập", icon: ICON, type: "action", order: 55, run: open });
  },
};
