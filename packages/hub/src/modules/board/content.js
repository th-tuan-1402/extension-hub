// Board module — content side. Every frame: the held string (click a highlight to tie it, Esc to let go) and the
// highlight toolbar's "thread" button. Top frame: the in-page strings overlay (strings.js), the trail bar, the
// floating-menu toggle and shortcuts. Talks to the highlight module through its in-page events only
// (docs/MODULES.md › Highlight events): lens-hub:hl-rendered (which highlights are anchored), lens-hub:hl-request
// (state / create from the selection), lens-hub:hl-action (a toolbar / sidebar button of ours).
import { createStrings } from "./strings.js";
import { matchesKey } from "./model.js";
import { ICON_BOARD, ICON_THREAD } from "./meta.js";

const EV_RENDERED = "lens-hub:hl-rendered";
const EV_REQUEST = "lens-hub:hl-request";
const EV_ACTION = "lens-hub:hl-action";
const HL = "highlight.items";
const WATCH = new Set(["board.links", "board.pins", "highlight.items", "highlight.pages", "vocab.items"]);

/** Ask the highlight module of this frame (null when it doesn't answer in time: off, disabled site, still booting). */
export function hlRequest(op, extra = {}, ms = 1500) {
  return new Promise((ok) => {
    let settled = false;
    const t = setTimeout(() => !settled && ((settled = true), ok(null)), ms);
    const done = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(t);
      ok(r ?? null);
    };
    document.dispatchEvent(new CustomEvent(EV_REQUEST, { detail: { op, ...extra, done } }));
  });
}

let instance = null;
export default {
  init(ctx) {
    instance = start(ctx);
  },
  destroy() {
    instance?.destroy();
    instance = null;
  },
};

function start(ctx) {
  let settings = ctx.settings;
  let page = { key: "", ids: [] };
  let holding = null;
  let holdingAsked = false;
  let strings = null;
  let lastOn = settings.pageStrings && settings.pageStrings !== "off" ? settings.pageStrings : "faint";
  let refreshT = 0;
  const hl = (id) => ({ c: HL, id });

  const call = (m, p) => ctx.call(m, p);
  const stringsOn = () => settings.pageStrings !== "off" && !(settings.disabledSites ?? []).some((p) => matchesKey(page.key, p));

  function overlay() {
    strings ??= createStrings({
      settings: () => settings,
      follow: (ref, fromId, newTab) => call("follow", { ref, from: fromId ? hl(fromId) : null, newTab }),
      hold: (srcId) => call("hold", { ref: hl(srcId) }),
      release: () => call("release"),
      connect: (a, b, kind) => call("connect", { a, b, kind }).catch((e) => (strings?.toast(e.message), null)),
      updateLink: (id, patch) => call("updateLink", { id, patch }),
      removeLink: (id) => call("removeLink", { id }),
      search: (q, exclude) => call("search", { q, exclude, limit: 12 }),
      related: (srcId) => (settings.suggest === false ? Promise.resolve([]) : call("related", { ref: hl(srcId), limit: 4 })),
      back: () => call("back"),
      clearTrail: () => call("clearTrail"),
      react: (r) => ctx.pig.react(r),
    });
    return strings;
  }

  async function refresh() {
    if (!ctx.isTop) return;
    const ids = stringsOn() ? page.ids : [];
    const res = ids.length ? await call("pageLinks", { ids }).catch(() => ({})) : {};
    const map = new Map(Object.entries(res ?? {}).filter(([, l]) => l?.length));
    // highlights without strings still get the overlay when suggestions are on (rest on one → "related")
    if (map.size || (ids.length && settings.suggest !== false)) overlay().setData(map);
    else strings?.setData(map);
  }
  const refreshSoon = (ms = 120) => {
    clearTimeout(refreshT);
    refreshT = setTimeout(() => refresh().catch(() => {}), ms);
  };

  async function askHolding() {
    if (holdingAsked) return;
    holdingAsked = true;
    setHolding(await call("holding").catch(() => null));
  }
  function setHolding(t) {
    holding = t ?? null;
    if (ctx.isTop && (holding || strings)) overlay().setHolding(holding);
  }

  // ---------- events from the highlight module ----------

  const onRendered = (e) => {
    const d = e.detail;
    if (!d) return;
    if (d.ids?.length) askHolding();
    if (!ctx.isTop || d.frame) return;
    page = { key: d.key ?? "", ids: d.ids ?? [] };
    refreshSoon();
  };
  const onAction = (e) => {
    const d = e.detail;
    if (d?.module !== "board" || !d.rec?.id) return;
    if (d.act === "thread") call("hold", { ref: hl(d.rec.id) }).catch(() => {});
    if (d.act === "pin") pin(d.rec.id);
  };

  /** Pin a highlight to the active board (toast with a way to open it). */
  async function pin(id) {
    const r = await call("pinToActive", { ref: hl(id) }).catch((e) => ({ error: e.message }));
    if (r?.error) return overlay().toast(r.error);
    ctx.pig.react({ bubble: "done", ttl: 1200 });
    overlay().toast(r.created ? `Đã ghim vào bảng “${r.board.title}”` : `Đã có trên bảng “${r.board.title}”`, {
      label: "Mở bảng",
      run: () => call("openBoard", { boardId: r.board.id, pin: r.pin }),
    });
  }

  // ---------- holding a string: the next highlight clicked (any frame, any tab) is the other end ----------

  const onClick = (e) => {
    if (!holding || e.button !== 0) return;
    const m = e.target?.closest?.("lh-mark[data-lh],img[data-lh]");
    if (!m) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const id = m.dataset.lh;
    if (holding.ref.c === HL && holding.ref.id === id) return;
    const at = { x: e.clientX, y: e.clientY };
    call("attach", { ref: hl(id) })
      .then((r) => {
        ctx.pig.react({ pose: "thinking", bubble: "done", ttl: 1500 });
        if (r?.link && ctx.isTop) overlay().openChooser(r.link, at, r.created);
      })
      .catch((err) => ctx.isTop && overlay().toast(err.message));
  };
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    if (holding) {
      call("release").catch(() => {});
      e.stopPropagation();
    } else if (strings?.closeDialogs()) e.stopPropagation();
  };

  document.addEventListener(EV_RENDERED, onRendered);
  document.addEventListener(EV_ACTION, onAction);
  addEventListener("click", onClick, true);
  addEventListener("keydown", onKey, true);

  ctx.onEvent("board:thread", (t) => {
    holdingAsked = true;
    const was = !!holding;
    setHolding(t);
    if (ctx.isTop && (was || t)) ctx.pig.react(t ? { pose: "thinking" } : null);
  });
  ctx.onEvent("store:changed", ({ collection } = {}) => {
    if (ctx.isTop && page.ids.length && (collection == null || WATCH.has(collection))) refreshSoon(200);
  });
  ctx.onSettings((s) => {
    settings = s;
    if (s.pageStrings !== "off") lastOn = s.pageStrings;
    refreshSoon(0);
    strings?.redraw();
  });

  // ---------- top frame: trail, menu, shortcuts ----------

  const holdFromSelection = async () => {
    const id = strings?.hotSrc() ?? (await hlRequest("create", {}, 5000))?.id;
    if (id) await call("hold", { ref: hl(id) });
  };
  ctx.shortcuts.on("thread", () => holdFromSelection().catch(() => {}));
  ctx.shortcuts.on("pin", async () => {
    const id = strings?.hotSrc() ?? (await hlRequest("create", {}, 5000))?.id;
    if (id) pin(id);
  });
  ctx.shortcuts.on("board", () => call("openBoard").catch(() => {}));

  if (ctx.isTop) {
    ctx.onMessage("trail", ({ entries } = {}) => {
      if (settings.trail !== false) overlay().setTrail(entries ?? []);
      return true;
    });
    const toggle = (on) => call("setStrings", { mode: on ? lastOn : "off" });
    ctx.menu.add({
      id: "strings",
      label: "Sợi chỉ trên trang (bật / tắt)",
      short: "Sợi chỉ",
      icon: ICON_THREAD,
      type: "toggle",
      order: 44,
      get: () => settings.pageStrings !== "off",
      set: (on) => toggle(on),
    });
    ctx.shortcuts.on("strings", () => toggle(settings.pageStrings === "off"));
    ctx.menu.add({ id: "board", label: "Bảng (nối các ghi chú bằng sợi chỉ)", short: "Bảng", icon: ICON_BOARD, type: "action", order: 45, run: () => call("openBoard") });
    // highlight may have booted before us: ask what it shows now
    hlRequest("state", {}, 400).then((st) => st && onRendered({ detail: st }));
  }

  return {
    destroy() {
      clearTimeout(refreshT);
      document.removeEventListener(EV_RENDERED, onRendered);
      document.removeEventListener(EV_ACTION, onAction);
      removeEventListener("click", onClick, true);
      removeEventListener("keydown", onKey, true);
      strings?.destroy();
      strings = null;
    },
  };
}
