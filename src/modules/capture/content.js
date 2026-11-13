// Content side of capture (runs in every frame; the work happens in the top frame).
//   menu items + shortcuts → pick (area / element) → background "capture" drives prepare / scroll / finish here.
import { ICONS } from "../../core/icons.js";
import { h } from "../../core/dom.js";

const ELEMENT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="m10 10 7 3-3 1-1 3z"/></svg>';
const HISTORY_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="12" rx="1.5"/><path d="M7 20h13a1 1 0 0 0 1-1V9"/><path d="m3 14 4-4 4 4 2-2 4 4"/></svg>';

const OWN_UI = "lens-hub-fab, lens-hub-popup, lens-hub-capture";
const MODES = [
  { id: "visible", label: "Chụp vùng nhìn", short: "Vùng nhìn", icon: ICONS.camera, order: 60 },
  { id: "full", label: "Chụp cả trang", short: "Cả trang", icon: ICONS.page, order: 61 },
  { id: "area", label: "Chụp vùng chọn (kéo chuột)", short: "Vùng chọn", icon: ICONS.crop, order: 62 },
  { id: "element", label: "Chụp một phần tử trên trang", short: "Phần tử", icon: ELEMENT_ICON, order: 63 },
  { id: "history", label: "Lịch sử ảnh chụp", short: "Lịch sử", icon: HISTORY_ICON, order: 64 },
];

const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ctx = null;
let busy = false;
let overlay = null; // picker host
let st = null; // capture state (prepare → finish)
let picked = null; // element picked in element mode

// ---------- small shadow-DOM layer for pickers + toasts ----------

const LAYER_CSS = `
:host { all: initial; }
.cover { position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair; font: 13px/1.3 system-ui, "Segoe UI", sans-serif; }
.cover.pass { pointer-events: none; cursor: default; }
.sel { position: fixed; border: 1.5px solid #4c8bf5; box-shadow: 0 0 0 100vmax rgb(0 0 0 / .35); pointer-events: none; }
.shade { position: fixed; inset: 0; background: rgb(0 0 0 / .35); pointer-events: none; }
.box { position: fixed; border: 2px solid #4c8bf5; background: rgb(76 139 245 / .14); pointer-events: none; border-radius: 2px; }
.size { position: absolute; left: 0; top: -22px; background: #1f1f1f; color: #fff; padding: 2px 6px; border-radius: 4px; font-size: 11px; white-space: nowrap; }
.hint { position: fixed; top: 14px; left: 50%; transform: translateX(-50%); background: rgb(20 20 20 / .88); color: #fff;
  padding: 7px 12px; border-radius: 8px; pointer-events: none; white-space: nowrap; }
.toast { position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%); background: rgb(20 20 20 / .92); color: #fff;
  padding: 9px 14px; border-radius: 8px; z-index: 2147483647; max-width: 80vw; }
.toast.err { background: #b3261e; }
`;

function layer() {
  const host = document.createElement("lens-hub-capture");
  const root = host.attachShadow({ mode: "open" });
  root.append(h("style", {}, LAYER_CSS));
  document.documentElement.append(host);
  return { host, root };
}

let toastBox = null;
function toast(text, err = false) {
  if (!toastBox) toastBox = layer();
  const t = h("div", { class: `toast${err ? " err" : ""}`, role: "status" }, text);
  toastBox.root.querySelectorAll(".toast").forEach((x) => x.remove());
  toastBox.root.append(t);
  setTimeout(() => t.remove(), err ? 6000 : 2500);
}

// ---------- pickers ----------

/** Drag a rectangle (wheel scrolls the page meanwhile). → document rect or null. */
function pickArea() {
  return new Promise((resolve) => {
    const L = layer();
    overlay = L.host;
    const cover = h("div", { class: "cover" });
    const shade = h("div", { class: "shade" });
    const sel = h("div", { class: "sel", hidden: true }, h("span", { class: "size" }));
    const hint = h("div", { class: "hint" }, "Kéo chuột để chọn vùng chụp · lăn chuột để cuộn · Esc để huỷ");
    cover.append(shade, sel, hint);
    L.root.append(cover);
    let start = null;
    let last = null;
    const rectOf = () => {
      const x0 = Math.min(start.x, last.x);
      const y0 = Math.min(start.y, last.y);
      return { x: x0, y: y0, w: Math.abs(last.x - start.x), h: Math.abs(last.y - start.y) };
    };
    const draw = () => {
      if (!start) return;
      const r = rectOf();
      Object.assign(sel.style, { left: `${r.x - scrollX}px`, top: `${r.y - scrollY}px`, width: `${r.w}px`, height: `${r.h}px` });
      sel.hidden = false;
      shade.hidden = true;
      sel.firstChild.textContent = `${Math.round(r.w)} × ${Math.round(r.h)}`;
    };
    const done = (r) => {
      removeEventListener("keydown", onKey, true);
      removeEventListener("scroll", draw, true);
      L.host.remove();
      overlay = null;
      resolve(r);
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        done(null);
      }
    };
    cover.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      start = last = { x: e.clientX + scrollX, y: e.clientY + scrollY };
      draw();
    });
    cover.addEventListener("mousemove", (e) => {
      if (!start) return;
      last = { x: e.clientX + scrollX, y: e.clientY + scrollY };
      draw();
    });
    cover.addEventListener("mouseup", () => {
      if (!start) return;
      const r = rectOf();
      done(r.w >= 4 && r.h >= 4 ? r : null);
    });
    cover.addEventListener("wheel", (e) => {
      scrollBy(e.deltaX, e.deltaY);
      if (start) last = { x: last.x + e.deltaX, y: last.y + e.deltaY };
    }, { passive: true });
    addEventListener("keydown", onKey, true);
    addEventListener("scroll", draw, true);
  });
}

/** Hover to highlight an element, click to pick, ↑ / ↓ = parent / child, Esc cancels. → { rect, el } */
function pickElement() {
  return new Promise((resolve) => {
    const L = layer();
    overlay = L.host;
    const cover = h("div", { class: "cover pass" });
    const box = h("div", { class: "box", hidden: true }, h("span", { class: "size" }));
    cover.append(box, h("div", { class: "hint" }, "Bấm vào phần tử cần chụp · ↑ phần tử cha · ↓ quay lại · Esc để huỷ"));
    L.root.append(cover);
    let cur = null;
    const trail = [];
    const show = () => {
      if (!cur) return (box.hidden = true);
      const r = cur.getBoundingClientRect();
      Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      box.firstChild.textContent = `${cur.tagName.toLowerCase()}${cur.id ? "#" + cur.id : ""} · ${Math.round(r.width)} × ${Math.round(r.height)}`;
      box.hidden = false;
    };
    const valid = (el) => el && el !== document.documentElement && !el.closest?.(OWN_UI);
    const onMove = (e) => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      if (valid(el) && el !== cur) {
        cur = el;
        trail.length = 0;
        show();
      }
    };
    const stop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    };
    const onClick = (e) => {
      if (e.button !== 0) return;
      stop(e);
      if (e.type !== "click") return;
      if (cur) {
        const r = cur.getBoundingClientRect();
        finish({ rect: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }, el: cur });
      }
    };
    const onKey = (e) => {
      if (e.key === "Escape") {
        stop(e);
        finish(null);
      } else if (e.key === "ArrowUp" && cur?.parentElement && cur.parentElement !== document.documentElement) {
        stop(e);
        trail.push(cur);
        cur = cur.parentElement;
        show();
      } else if (e.key === "ArrowDown" && trail.length) {
        stop(e);
        cur = trail.pop();
        show();
      }
    };
    const evs = [["mousemove", onMove], ["mousedown", onClick], ["mouseup", onClick], ["click", onClick], ["keydown", onKey], ["scroll", show]];
    for (const [t, f] of evs) addEventListener(t, f, true);
    function finish(r) {
      for (const [t, f] of evs) removeEventListener(t, f, true);
      L.host.remove();
      overlay = null;
      resolve(r);
    }
  });
}

// ---------- page preparation (top frame) ----------

function hideEl(el, list) {
  if (!list.has(el)) list.set(el, [el.style.getPropertyValue("visibility"), el.style.getPropertyPriority("visibility")]);
  el.style.setProperty("visibility", "hidden", "important");
}

function unhideEl(el, list) {
  const saved = list.get(el);
  if (!saved) return;
  list.delete(el);
  if (saved[0]) el.style.setProperty("visibility", saved[0], saved[1]);
  else el.style.removeProperty("visibility");
}

function restore(list) {
  for (const el of [...list.keys()].reverse()) unhideEl(el, list);
}

/**
 * Fixed / sticky elements would repeat in every frame. Phases (per frame of a scrolled capture):
 *   first — hide only bottom-anchored fixed bars (sticky footers, cookie bars): they come back in the last frame
 *   mid   — hide every fixed / sticky element (headers stay only in the first frame)
 *   last  — same, then show the bottom-anchored ones again
 */
function hideFixedNow(phase = "mid") {
  const all = document.body?.getElementsByTagName("*") ?? [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (st.hidden.has(el) || st.exempt.has(el)) continue;
    const pos = getComputedStyle(el).position;
    if (pos !== "fixed" && pos !== "sticky") continue;
    if (el.closest(OWN_UI) || (picked && (el.contains(picked) || picked.contains(el))) || (st.inner && (el.contains(st.inner) || st.inner.contains(el)) && pos === "fixed")) {
      st.exempt.add(el);
      continue;
    }
    if (phase === "first") {
      if (pos !== "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.height === 0 || r.top < innerHeight / 2) continue;
      st.bottom.add(el);
    }
    hideEl(el, st.hidden);
  }
  if (phase === "last") for (const el of st.bottom) unhideEl(el, st.hidden);
}

function canWindowScroll() {
  const se = document.scrollingElement || document.documentElement;
  if (se.scrollHeight <= innerHeight + 4) return false;
  const y = scrollY;
  scrollTo(scrollX, y + 1);
  const moved = scrollY !== y;
  scrollTo(scrollX, y);
  if (moved) return true;
  scrollTo(scrollX, y - 1);
  const back = scrollY !== y;
  scrollTo(scrollX, y);
  return back;
}

/** Biggest scrollable element in view (body / html count too: "body { overflow: auto }" layouts). → { el, area } | null */
function findInnerScroller() {
  let best = null;
  let bestArea = 0;
  const se = document.scrollingElement || document.documentElement;
  const all = [document.documentElement, document.body, ...(document.body?.getElementsByTagName("*") ?? [])].filter((el) => el && el !== se);
  for (let i = 0; i < all.length && i < 20000; i++) {
    const el = all[i];
    if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < 120) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== "auto" && oy !== "scroll" && oy !== "overlay") continue;
    const r = el.getBoundingClientRect();
    const area = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    if (area > bestArea) {
      best = el;
      bestArea = area;
    }
  }
  return bestArea > innerWidth * innerHeight * 0.15 ? { el: best, area: bestArea / (innerWidth * innerHeight) } : null;
}

/**
 * This frame's scroll extent + its visible child frames (content boxes, viewport coords). The background
 * collects it from every frame to find a big scrolling iframe (e.g. a page shown inside a viewer iframe).
 */
function probeInfo() {
  const se = document.scrollingElement || document.documentElement;
  const win = canWindowScroll() ? Math.max(0, se.scrollHeight - innerHeight) : 0;
  const inner = findInnerScroller();
  const innerHidden = inner ? inner.el.scrollHeight - inner.el.clientHeight : 0;
  const frames = [];
  for (const f of document.querySelectorAll("iframe, frame")) {
    if (f.clientWidth < 100 || f.clientHeight < 100) continue;
    const r = f.getBoundingClientRect();
    const cs = getComputedStyle(f);
    const pl = parseFloat(cs.paddingLeft) || 0;
    const pt = parseFloat(cs.paddingTop) || 0;
    frames.push({
      x: r.left + f.clientLeft + pl,
      y: r.top + f.clientTop + pt,
      w: f.clientWidth - pl - (parseFloat(cs.paddingRight) || 0),
      h: f.clientHeight - pt - (parseFloat(cs.paddingBottom) || 0),
      src: f.src || "",
    });
  }
  return { top: window === window.top, url: location.href, vw: innerWidth, vh: innerHeight, hidden: Math.max(win, innerHidden), frames };
}

function collectLinks(region, toContent) {
  const out = [];
  for (const a of document.querySelectorAll("a[href]")) {
    if (out.length >= 3000) break;
    const href = a.href;
    if (!/^(https?|mailto|ftp):/i.test(href)) continue;
    for (const r of a.getClientRects()) {
      if (r.width < 2 || r.height < 2) continue;
      const p = toContent(r.left, r.top);
      const x = p.x - region.x;
      const y = p.y - region.y;
      if (x + r.width <= 0 || y + r.height <= 0 || x >= region.w || y >= region.h) continue;
      out.push({ x: Math.round(x), y: Math.round(y), w: Math.round(r.width), h: Math.round(r.height), href });
    }
  }
  return out;
}

function prepare({ mode, rect, hideFixed = true, advScroll = true, maxHeight = 60000, delay = 150 }) {
  if (st) finish();
  st = { hidden: new Map(), exempt: new Set(), bottom: new Set(), inner: null, delay, hideFixedOn: hideFixed, startX: scrollX, startY: scrollY };
  for (const el of document.querySelectorAll(OWN_UI)) hideEl(el, st.hidden);
  st.style = h("style", {}, "*, html, body { scroll-behavior: auto !important; }");
  document.documentElement.append(st.style);
  armWatchdog();

  const base = { innerWidth, innerHeight, dpr: devicePixelRatio, url: location.href, title: document.title };
  if (mode === "visible") return { ...base, kind: "visible" };
  if (mode === "host") {
    // the top frame only hides Lens Hub's UI while an iframe is scrolled; scroll steps go there, not here
    clearTimeout(st.watchdog);
    st.watchdog = setTimeout(finish, 600000);
    return { ...base, kind: "host" };
  }

  const se = document.scrollingElement || document.documentElement;
  const de = document.documentElement;
  const view = { w: Math.min(innerWidth, de.clientWidth || innerWidth), h: Math.min(innerHeight, de.clientHeight || innerHeight) };
  const winMax = { x: Math.max(0, se.scrollWidth - view.w), y: Math.max(0, se.scrollHeight - view.h) };
  const cur = { x: scrollX, y: scrollY };
  const docToContent = (x, y) => ({ x: x + scrollX, y: y + scrollY });

  if (mode === "area" || mode === "element") {
    let r = { ...rect };
    // element inside a fixed layer doesn't move with scrolling → crop it from the current view
    let fixed = false;
    for (let el = picked; el && el !== document.body; el = el.parentElement) {
      if (getComputedStyle(el).position === "fixed") fixed = true;
    }
    // bigger than the view but the window can't scroll (element inside an inner scroller) → visible part only
    if (!fixed && (r.h > view.h || r.w > view.w) && !canWindowScroll()) fixed = !!picked;
    if (!fixed && !picked && (r.y < scrollY || r.y + r.h > scrollY + view.h) && !canWindowScroll()) {
      r = { x: r.x, y: Math.max(r.y, scrollY), w: r.w, h: Math.min(r.y + r.h, scrollY + view.h) - Math.max(r.y, scrollY) };
    }
    if (fixed) {
      const b = picked.getBoundingClientRect();
      const x0 = Math.max(0, b.left);
      const y0 = Math.max(0, b.top);
      r = { x: x0 + scrollX, y: y0 + scrollY, w: Math.max(1, Math.min(view.w, b.right) - x0), h: Math.max(1, Math.min(view.h, b.bottom) - y0) };
    }
    r.x = Math.max(0, r.x);
    r.y = Math.max(0, r.y);
    r.w = Math.max(1, Math.min(r.w, se.scrollWidth - r.x));
    r.h = Math.max(1, Math.min(r.h, se.scrollHeight - r.y, maxHeight));
    if (mode === "element" && hideFixed && !fixed) hideFixedNow("mid");
    st.scroll = (x, y) => scrollTo(x, y);
    st.pos = () => ({ x: scrollX, y: scrollY });
    return { ...base, kind: mode, region: r, view, origin: { x: 0, y: 0 }, maxScroll: winMax, cur, links: collectLinks(r, docToContent) };
  }

  // full page: the window, or the biggest inner scroller when the document doesn't scroll — or scrolls only a
  // little (a footer below a full-height scrolling pane) while the pane hides much more
  let inner = null;
  if (advScroll) {
    const winScrolls = canWindowScroll();
    const cand = findInnerScroller();
    const hidden = cand ? cand.el.scrollHeight - cand.el.clientHeight : 0;
    if (cand && (!winScrolls || (cand.area >= 0.5 && hidden > 2 * winMax.y))) inner = cand.el;
  }
  if (inner) {
    // keep the pane's top edge in view (frames are cropped to its client box)
    const top = inner.getBoundingClientRect().top;
    if (top < 0 || top > innerHeight / 2) scrollBy(0, top);
    st.inner = inner;
    st.innerStart = { x: inner.scrollLeft, y: inner.scrollTop };
    const b = inner.getBoundingClientRect();
    const origin = { x: b.left + inner.clientLeft, y: b.top + inner.clientTop };
    const iv = { w: inner.clientWidth, h: inner.clientHeight };
    const region = { x: 0, y: 0, w: inner.scrollWidth > iv.w + 32 ? inner.scrollWidth : iv.w, h: Math.min(inner.scrollHeight, maxHeight) };
    st.scroll = (x, y) => {
      inner.scrollLeft = x;
      inner.scrollTop = y;
    };
    st.pos = () => ({ x: inner.scrollLeft, y: inner.scrollTop, extent: inner.scrollHeight });
    const toContent = (x, y) => ({ x: x - origin.x + inner.scrollLeft, y: y - origin.y + inner.scrollTop });
    return {
      ...base,
      kind: "full",
      grow: true,
      maxHeight,
      inner: true,
      region,
      view: iv,
      origin,
      maxScroll: { x: Math.max(0, inner.scrollWidth - iv.w), y: Math.max(0, inner.scrollHeight - iv.h) },
      cur: { x: inner.scrollLeft, y: inner.scrollTop },
      links: collectLinks(region, toContent),
    };
  }
  const W = se.scrollWidth > view.w + 32 ? se.scrollWidth : view.w;
  const region = { x: 0, y: 0, w: W, h: Math.min(se.scrollHeight, maxHeight) };
  st.scroll = (x, y) => scrollTo(x, y);
  st.pos = () => ({ x: scrollX, y: scrollY, extent: se.scrollHeight });
  return { ...base, kind: "full", grow: true, maxHeight, region, view, origin: { x: 0, y: 0 }, maxScroll: winMax, cur, links: collectLinks(region, docToContent) };
}

/**
 * phase: only (single frame) | first | mid | last — see hideFixedNow.
 * expectH: content height the plan covers; a page that grew past it (lazy / infinite loading) isn't at its
 * last frame yet → keep bottom bars hidden. Returns the scroll position + current content height (extent).
 */
async function scrollStep({ x, y, phase = "mid", expectH = 0 }) {
  if (!st) throw new Error("capture: not prepared");
  armWatchdog();
  st.scroll(x, y);
  await frames();
  if (st.delay) await sleep(st.delay);
  if (expectH && (phase === "last" || phase === "only") && (st.pos().extent ?? 0) > expectH + 1) phase = phase === "last" ? "mid" : "first";
  if (st.hideFixedOn && phase !== "only") {
    hideFixedNow(phase);
    await frames();
  }
  return st.pos();
}

function finish() {
  if (!st) return true;
  clearTimeout(st.watchdog);
  restore(st.hidden);
  st.style?.remove();
  if (st.inner) {
    st.inner.scrollLeft = st.innerStart.x;
    st.inner.scrollTop = st.innerStart.y;
  }
  scrollTo(st.startX, st.startY);
  st = null;
  picked = null;
  return true;
}

function armWatchdog() {
  clearTimeout(st.watchdog);
  st.watchdog = setTimeout(finish, 60000); // background died mid-capture → put the page back
}

// ---------- clipboard (page must be focused) ----------

async function copyImage({ dataUrl }) {
  const i = dataUrl.indexOf(",");
  const bin = atob(dataUrl.slice(i + 1));
  const bytes = new Uint8Array(bin.length);
  for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": new Blob([bytes], { type: "image/png" }) })]);
  return true;
}

// ---------- flow ----------

async function run(mode) {
  if (mode === "history") return ctx.call("openHistory");
  if (busy || overlay) return;
  busy = true;
  try {
    let rect = null;
    if (mode === "area") {
      rect = await pickArea();
      if (!rect) return;
    } else if (mode === "element") {
      const r = await pickElement();
      if (!r) return;
      picked = r.el;
      rect = r.rect;
    }
    await frames();
    const res = await ctx.call("capture", { mode, rect });
    if (res?.message) toast(res.message);
  } catch (e) {
    finish();
    toast(String(e?.message ?? e), true);
  } finally {
    busy = false;
  }
}

export default {
  init(c) {
    ctx = c;
    for (const m of MODES) {
      ctx.shortcuts.on(m.id, () => (ctx.isTop ? run(m.id) : ctx.call("start", { mode: m.id })));
    }
    // every frame: an iframe can be the part that scrolls (background picks it with "probe")
    ctx.onMessage("probe", ({ token }) => {
      ctx.call("frameInfo", { token, ...probeInfo() }).catch(() => {});
      return undefined; // answered through frameInfo (every frame reports, not just the first)
    });
    ctx.onMessage("prepare", async (p) => {
      const r = prepare(p);
      await frames(); // let hidden UI / fixed elements repaint before the first frame
      return r;
    });
    ctx.onMessage("scroll", scrollStep);
    ctx.onMessage("finish", finish);
    if (!ctx.isTop) return;
    for (const m of MODES) {
      ctx.menu.add({ id: m.id, label: m.label, short: m.short, icon: m.icon, type: "action", order: m.order, run: () => run(m.id) });
    }
    ctx.onMessage("start", ({ mode }) => {
      run(mode);
      return true;
    });
    ctx.onMessage("copy", copyImage);
    ctx.onMessage("toast", ({ text, error }) => toast(text, error));
  },
  destroy() {
    overlay?.remove();
    overlay = null;
    toastBox?.host.remove();
    toastBox = null;
    finish();
  },
};
