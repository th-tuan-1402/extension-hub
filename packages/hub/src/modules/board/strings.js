// In-page "red strings" (top frame): faint strings from every highlight that has one; hover a highlight → its
// strings turn solid and a popup shows the notes at the other ends; click a string / pin / row → go there.
// Ends on this page are joined directly (or point at the top / bottom edge when scrolled away); ends elsewhere
// (another page, a word, a note) are pins stacked along the right edge. A knob on the hovered highlight drags a new
// string to another highlight (or opens "Nối với…"). Also hosts the trail bar ("quay lại") and the held-string pill.
import { h } from "../../core/dom.js";
import { KINDS, TYPE_LABEL, cardLabel, kindOf } from "./model.js";
import { arrowPath, centerOf, edgeTarget, inView, sagPath, stack } from "./geometry.js";

const HL = "highlight.items";
const SVG = "http://www.w3.org/2000/svg";
const PIN_W = 180;
const PIN_H = 26;
const LEAVE_MS = 450;
const DWELL_MS = 700; // rest on a highlight without strings this long → suggestions
const TYPE_ICON = { quote: "❝", image: "▣", page: "▤", word: "あ", shot: "▣", note: "✎", frame: "▢", missing: "?" };

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.lh-b { --bg: #fff; --fg: #1f1f1f; --muted: #6b6b6b; --line: #e6e3dc; --chip: #f4f2ed; --hover: rgb(0 0 0 / .06); --accent: #c8372d;
  font: 13px/1.45 system-ui, "Segoe UI", "Noto Sans JP", sans-serif; color: var(--fg); text-align: left; }
@media (prefers-color-scheme: dark) {
  .lh-b { --bg: #222; --fg: #ececec; --muted: #a3a3a3; --line: #3a3a3a; --chip: #2d2d2d; --hover: rgb(255 255 255 / .08); --accent: #ef6b5f; }
}
button { font: inherit; color: inherit; }
svg.layer { position: fixed; left: 0; top: 0; width: 100vw; height: 100vh; overflow: visible; pointer-events: none; }
.s .line { fill: none; stroke: var(--k); stroke-width: 1.4; opacity: .3; stroke-linecap: round; }
.s .head { fill: var(--k); opacity: .5; }
.s .arrow { fill: var(--k); opacity: .4; }
.s .hit { fill: none; stroke: transparent; stroke-width: 10; pointer-events: none; }
.s.hot .line { opacity: 1; stroke-width: 2.6; filter: drop-shadow(0 1px 1.5px rgb(0 0 0 / .35)); }
.s.hot .head, .s.hot .arrow { opacity: 1; }
.s.hot .hit { pointer-events: stroke; cursor: pointer; }
.s.dim .line { opacity: .07; }
.s.dim .head, .s.dim .arrow { opacity: .1; }
.temp { fill: none; stroke: #d12f2f; stroke-width: 2; stroke-dasharray: 6 5; }
.pin { position: fixed; width: ${PIN_W}px; height: ${PIN_H}px; display: flex; align-items: center; gap: 6px; padding: 0 8px 0 6px;
  border-radius: 4px 13px 13px 4px; border: 1px solid var(--line); border-left: 4px solid var(--k); background: var(--bg); color: var(--fg);
  font-size: 12px; line-height: 1; cursor: pointer; opacity: .5; box-shadow: 0 2px 8px rgb(0 0 0 / .12); transform: translateY(-50%);
  white-space: nowrap; pointer-events: auto; transition: opacity .12s; }
.pin.hot { opacity: 1; }
.pin.dim { opacity: .2; }
.pin .ic { flex: none; width: 14px; text-align: center; color: var(--k); }
.pin .tx { overflow: hidden; text-overflow: ellipsis; }
.edge { position: fixed; transform: translate(-50%, -50%); width: 22px; height: 22px; border-radius: 50%; border: 0; background: var(--k);
  color: #fff; font-size: 11px; cursor: pointer; opacity: .55; pointer-events: auto; display: grid; place-items: center; padding: 0; }
.edge.hot { opacity: 1; }
.knob { position: fixed; width: 16px; height: 16px; border-radius: 50%; background: #d12f2f; border: 2px solid #fff; padding: 0;
  box-shadow: 0 1px 4px rgb(0 0 0 / .45); cursor: grab; pointer-events: auto; transform: translate(-50%, -50%); }
.knob[hidden], .pop[hidden], .dlg[hidden], .pill[hidden], .trail[hidden] { display: none; }
.dragging .pin, .dragging .edge, .dragging .pop, .dragging .knob { pointer-events: none; }
.pop { position: fixed; width: 340px; max-width: calc(100vw - 16px); max-height: min(60vh, 440px); overflow: auto; background: var(--bg);
  border: 1px solid var(--line); border-radius: 10px; box-shadow: 0 8px 28px rgb(0 0 0 / .22); pointer-events: auto; padding: 6px; }
.pop h3 { margin: 2px 4px 6px; font-size: 12px; font-weight: 600; color: var(--muted); display: flex; gap: 6px; align-items: center; }
.row { display: block; width: 100%; border: 0; background: none; text-align: left; border-radius: 8px; padding: 6px 8px; cursor: pointer; position: relative; }
.row:hover, .row.on { background: var(--hover); }
.row .k { display: flex; gap: 6px; align-items: center; font-size: 11.5px; color: var(--muted); }
.row .k i { width: 9px; height: 9px; border-radius: 50%; background: var(--k); flex: none; }
.row .t { margin-top: 2px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.row .t b { font-weight: 600; }
.row .src { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row .n { margin-top: 3px; font-size: 12px; background: var(--chip); border-radius: 6px; padding: 3px 7px; white-space: pre-wrap;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.row .ed { position: absolute; right: 4px; top: 4px; border: 0; background: none; cursor: pointer; color: var(--muted); border-radius: 6px; padding: 0 6px; }
.row .ed:hover { background: var(--hover); color: var(--fg); }
.foot { display: flex; gap: 6px; padding: 6px 4px 2px; border-top: 1px solid var(--line); margin-top: 4px; flex-wrap: wrap; }
.btn { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; padding: 3px 10px; cursor: pointer; font-size: 12.5px; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn.warn { color: var(--accent); }
.muted { color: var(--muted); }
.sec { margin: 8px 4px 4px; font-size: 11.5px; font-weight: 600; color: var(--muted); }
.why { font-size: 11px; color: var(--muted); }
.dlg { position: fixed; width: 320px; max-width: calc(100vw - 16px); background: var(--bg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 10px 32px rgb(0 0 0 / .28); pointer-events: auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.dlg h3 { margin: 0; font-size: 13px; }
.chips { display: flex; flex-wrap: wrap; gap: 5px; }
.chip { border: 1px solid var(--line); background: var(--bg); border-radius: 999px; padding: 2px 9px 2px 7px; cursor: pointer; font-size: 12px; display: inline-flex; gap: 5px; align-items: center; }
.chip i { width: 9px; height: 9px; border-radius: 50%; background: var(--k); }
.chip[aria-pressed="true"] { border-color: var(--k); box-shadow: inset 0 0 0 1px var(--k); font-weight: 600; }
input[type="text"], input[type="search"], textarea { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 5px 8px; width: 100%; }
textarea { resize: vertical; min-height: 54px; }
.acts { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
.acts .grow { flex: 1; }
.res { max-height: 260px; overflow: auto; display: flex; flex-direction: column; gap: 2px; }
.pill { position: fixed; left: 16px; bottom: 16px; max-width: min(560px, calc(100vw - 32px)); display: flex; gap: 8px; align-items: center;
  background: #2a1414; color: #fff; border-radius: 999px; padding: 6px 8px 6px 14px; box-shadow: 0 4px 16px rgb(0 0 0 / .35); pointer-events: auto; font-size: 12.5px; }
.pill .tx { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pill .btn { background: #fff2; border-color: #fff4; color: #fff; }
.trail { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); max-width: min(720px, calc(100vw - 32px)); display: flex; gap: 6px;
  align-items: center; background: var(--bg); border: 1px solid var(--line); border-radius: 999px; padding: 4px 6px 4px 4px;
  box-shadow: 0 4px 18px rgb(0 0 0 / .2); pointer-events: auto; font-size: 12.5px; }
.trail .back { border: 0; background: #d12f2f; color: #fff; border-radius: 999px; padding: 3px 12px; cursor: pointer; white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
.trail .crumbs { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.trail .x { border: 0; background: none; cursor: pointer; color: var(--muted); padding: 0 6px; font-size: 14px; }
.toast { position: fixed; right: 16px; bottom: 16px; background: #1f1f1f; color: #fff; padding: 8px 14px; border-radius: 8px; box-shadow: 0 4px 14px rgb(0 0 0 / .3); pointer-events: auto; display: flex; align-items: center; }
.toast .btn { background: #fff2; border-color: #fff4; color: #fff; }
`;

const els = (id) => document.querySelectorAll(`lh-mark[data-lh="${CSS.escape(id)}"],img[data-lh="${CSS.escape(id)}"]`);
/** First line box of a highlight on this page (null: not anchored here). */
function rectOf(id) {
  const first = els(id)[0];
  if (!first) return null;
  return first.getClientRects()[0] ?? first.getBoundingClientRect();
}
function lastRectOf(id) {
  const all = els(id);
  const last = all[all.length - 1];
  if (!last) return null;
  const rs = last.getClientRects();
  return rs[rs.length - 1] ?? last.getBoundingClientRect();
}

const svgEl = (tag, attrs = {}) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const clampX = (x, w) => Math.min(Math.max(8, x), innerWidth - w - 8);
const clampY = (y, hh) => Math.min(Math.max(8, y), innerHeight - hh - 8);

/**
 * o: { settings(), follow(ref, fromId, newTab) → Promise<{ok}>, hold(srcId), release(), connect(aRef, bRef) → {link},
 *      updateLink(id, patch), removeLink(id), search(q, excludeRefs) → cards, back(), clearTrail(), react(r),
 *      related?(srcId) → [{ card, why }] }
 */
export function createStrings(o) {
  const host = document.createElement("lens-hub-board-strings");
  host.setAttribute("data-lh-ui", "");
  host.style.cssText =
    "all:initial !important;display:block !important;position:fixed !important;top:0 !important;left:0 !important;" +
    "width:0 !important;height:0 !important;overflow:visible !important;z-index:2147483645 !important;";
  const root = host.attachShadow({ mode: "open" });
  root.append(h("style", {}, STYLE));
  const wrap = h("div", { class: "lh-b" });
  root.append(wrap);
  const layer = svgEl("svg", { class: "layer" });
  const temp = svgEl("path", { class: "temp", d: "" });
  layer.append(temp);
  const pinsBox = h("div", { class: "pins" });
  const edgesBox = h("div", { class: "edges" });
  const knob = h("button", { class: "knob", hidden: true, title: "Kéo tới một highlight khác để nối (thả ra chỗ trống: Nối với…)", "aria-label": "Kéo để nối sợi chỉ" });
  const pop = h("div", { class: "pop", hidden: true, role: "dialog", "aria-label": "Sợi chỉ" });
  const dlg = h("div", { class: "dlg", hidden: true, role: "dialog" });
  const pill = h("div", { class: "pill", hidden: true, role: "status" });
  const trail = h("div", { class: "trail", hidden: true, role: "navigation", "aria-label": "Đường đi theo sợi chỉ" });
  wrap.append(layer, pinsBox, edgesBox, knob, pop, dlg, pill, trail);
  const attach = () => host.isConnected || document.documentElement.append(host);
  attach();

  let data = new Map(); // highlight id → [{ id, kind, label, note, dir, other: card }]
  let hot = null; // { src } | { pin: refKey }
  let hotLink = null;
  let leaveT = 0;
  let dwellT = 0;
  let dwellId = null;
  let raf = 0;
  let drag = null; // { src, x, y }
  let holding = null; // { ref, card }
  let cursor = null;
  let popKey = "";
  let lastMark = null; // highlight under the pointer (with strings or not: it may get one while the pointer rests)
  const groups = new Map(); // seg id → <g>
  const pins = new Map(); // refKey → <button>
  const edges = new Map(); // seg id → <button>
  let pinFrom = new Map(); // refKey → src id (the first highlight whose string ends there)

  // next frame; a timer too, for tabs that get no animation frames (hidden, some headless runs)
  let rafT = 0;
  const schedule = () => {
    if (raf) return;
    raf = requestAnimationFrame(draw);
    rafT = setTimeout(draw, 120);
  };
  const anyHot = () => !!(hot || hotLink);

  // ---------- drawing ----------

  function draw() {
    cancelAnimationFrame(raf);
    clearTimeout(rafT);
    raf = 0;
    attach();
    const s = o.settings();
    const vw = innerWidth;
    const vh = innerHeight;
    const max = Math.max(1, Number(s.maxPerMark) || 6);
    const segs = [];
    const wants = new Map(); // refKey → { key, y, card, links: [{ src, link, a }] }
    const edgeList = [];
    const direct = new Set(); // a string between two highlights both on screen is drawn once
    for (const [src, links] of data) {
      const r = rectOf(src);
      if (!r || !inView(r, vw, vh)) continue;
      const srcHot = hot?.src === src;
      const touchesHotPin = hot?.pin && links.some((l) => l.other.key === hot.pin);
      if (s.pageStrings === "hover" && !srcHot && !touchesHotPin) continue;
      const a = centerOf(r);
      for (const l of links.slice(0, max)) {
        const lHot = srcHot || hot?.pin === l.other.key || hotLink === l.id || (l.other.ref.c === HL && hot?.src === l.other.ref.id);
        const tr = l.other.ref.c === HL ? rectOf(l.other.ref.id) : null;
        if (tr && inView(tr, vw, vh)) {
          if (direct.has(l.id)) continue;
          direct.add(l.id);
          segs.push({ id: `${src}|${l.id}`, src, link: l, a, b: centerOf(tr), hot: lHot });
        } else if (tr) {
          const e = edgeTarget(tr, vw, vh);
          segs.push({ id: `${src}|${l.id}`, src, link: l, a, b: { x: e.x, y: e.y }, hot: lHot });
          edgeList.push({ id: `${src}|${l.id}`, src, link: l, ...e, hot: lHot });
        } else {
          const w = wants.get(l.other.key) ?? { key: l.other.key, y: a.y, card: l.other, links: [] };
          w.links.push({ src, link: l, a, hot: lHot });
          wants.set(l.other.key, w);
        }
      }
    }
    const ys = stack([...wants.values()].map((w) => ({ key: w.key, y: w.y })), { top: 56, bottom: vh - 40, gap: PIN_H + 6 });
    const pinX = vw - PIN_W - 14;
    pinFrom = new Map();
    for (const w of wants.values()) {
      const y = ys.get(w.key);
      pinFrom.set(w.key, w.links[0].src);
      for (const it of w.links) segs.push({ id: `${it.src}|${it.link.id}`, src: it.src, link: it.link, a: it.a, b: { x: pinX, y }, hot: it.hot || hot?.pin === w.key });
    }
    drawSegs(segs);
    drawPins([...wants.values()], ys, pinX);
    drawEdges(edgeList);
    drawKnob();
    drawTemp();
    placePop();
  }

  function drawSegs(segs) {
    const seen = new Set();
    for (const sg of segs) {
      seen.add(sg.id);
      let g = groups.get(sg.id);
      if (!g) {
        g = svgEl("g", { class: "s" });
        const hit = svgEl("path", { class: "hit" });
        g.append(svgEl("path", { class: "line" }), svgEl("path", { class: "arrow" }), svgEl("circle", { class: "head", r: "3.5" }), svgEl("circle", { class: "head", r: "3.5" }), hit);
        hit.addEventListener("pointerenter", () => {
          hotLink = g.__seg.link.id;
          keep();
          schedule();
        });
        hit.addEventListener("pointerleave", () => {
          hotLink = null;
          schedule();
        });
        hit.addEventListener("click", (e) => go(g.__seg.link.other.ref, g.__seg.src, e));
        layer.insertBefore(g, temp);
        groups.set(sg.id, g);
      }
      g.__seg = sg;
      const k = kindOf(sg.link.kind);
      g.style.setProperty("--k", k.color);
      g.setAttribute("class", `s${sg.hot ? " hot" : anyHot() ? " dim" : ""}`);
      g.dataset.link = sg.link.id;
      g.dataset.src = sg.src;
      const d = sagPath(sg.a.x, sg.a.y, sg.b.x, sg.b.y);
      const [line, arrow, h1, h2, hit] = g.children;
      line.setAttribute("d", d);
      hit.setAttribute("d", d);
      arrow.setAttribute("d", sg.link.dir === "out" ? arrowPath(sg.a.x, sg.a.y, sg.b.x, sg.b.y) : sg.link.dir === "in" ? arrowPath(sg.b.x, sg.b.y, sg.a.x, sg.a.y) : "");
      h1.setAttribute("cx", sg.a.x);
      h1.setAttribute("cy", sg.a.y);
      h2.setAttribute("cx", sg.b.x);
      h2.setAttribute("cy", sg.b.y);
    }
    for (const [id, g] of groups) if (!seen.has(id)) (g.remove(), groups.delete(id));
  }

  function drawPins(list, ys, x) {
    const seen = new Set();
    for (const w of list) {
      seen.add(w.key);
      let b = pins.get(w.key);
      if (!b) {
        b = h("button", { class: "pin", type: "button" }, h("span", { class: "ic" }), h("span", { class: "tx" }));
        b.addEventListener("pointerenter", () => setHot({ pin: b.dataset.key }));
        b.addEventListener("click", (e) => go(b.__card.ref, pinFrom.get(b.dataset.key), e));
        b.addEventListener("auxclick", (e) => e.button === 1 && go(b.__card.ref, pinFrom.get(b.dataset.key), e));
        pinsBox.append(b);
        pins.set(w.key, b);
      }
      b.__card = w.card;
      b.dataset.key = w.key;
      const lk = w.links[0].link;
      b.style.setProperty("--k", kindOf(lk.kind).color);
      const hotNow = hot?.pin === w.key || w.links.some((it) => it.hot);
      b.className = `pin${hotNow ? " hot" : anyHot() ? " dim" : ""}`;
      b.style.left = `${x}px`;
      b.style.top = `${ys.get(w.key)}px`;
      b.children[0].textContent = TYPE_ICON[w.card.type] ?? "•";
      b.children[1].textContent = pinText(w.card);
      b.title = `${TYPE_LABEL[w.card.type] ?? ""}: ${cardLabel(w.card)}${w.card.site ? ` — ${w.card.site}` : ""}`;
    }
    for (const [k, b] of pins) if (!seen.has(k)) (b.remove(), pins.delete(k));
  }

  function drawEdges(list) {
    const seen = new Set();
    for (const e of list) {
      seen.add(e.id);
      let b = edges.get(e.id);
      if (!b) {
        b = h("button", { class: "edge", type: "button" });
        b.addEventListener("click", (ev) => go(b.__e.link.other.ref, b.__e.src, ev));
        b.addEventListener("pointerenter", () => setHot({ src: b.__e.src }));
        edgesBox.append(b);
        edges.set(e.id, b);
      }
      b.__e = e;
      b.textContent = e.side === "top" ? "▲" : "▼";
      b.title = `${e.side === "top" ? "Ở phía trên" : "Ở phía dưới"}: ${cardLabel(e.link.other)}`;
      b.style.setProperty("--k", kindOf(e.link.kind).color);
      b.className = `edge${e.hot ? " hot" : ""}`;
      b.style.left = `${e.x}px`;
      b.style.top = `${e.y}px`;
    }
    for (const [k, b] of edges) if (!seen.has(k)) (b.remove(), edges.delete(k));
  }

  function drawKnob() {
    const src = hot?.src;
    const r = src && !drag ? lastRectOf(src) : null;
    if (!r || !inView(r, innerWidth, innerHeight)) {
      knob.hidden = !drag;
      return;
    }
    knob.hidden = false;
    knob.style.left = `${r.right + 9}px`;
    knob.style.top = `${r.top + r.height / 2}px`;
  }

  function drawTemp() {
    let from = null;
    if (drag) from = drag.from;
    else if (holding && cursor && holding.ref.c === HL) {
      const r = rectOf(holding.ref.id);
      if (r && inView(r, innerWidth, innerHeight)) from = centerOf(r);
    }
    const to = drag ? { x: drag.x, y: drag.y } : cursor;
    temp.setAttribute("d", from && to ? sagPath(from.x, from.y, to.x, to.y) : "");
  }

  const pinText = (card) => {
    const t = cardLabel(card);
    return card.type === "quote" && card.site ? `${card.site}: ${t}` : t;
  };

  // ---------- hover ----------

  function keep() {
    clearTimeout(leaveT);
    leaveT = 0;
  }
  function setHot(next) {
    keep();
    const k = next ? (next.src ? `s:${next.src}` : `p:${next.pin}`) : "";
    const cur = hot ? (hot.src ? `s:${hot.src}` : `p:${hot.pin}`) : "";
    if (k === cur) return;
    hot = next;
    hotLink = null;
    if (k) host.dataset.hot = k;
    else delete host.dataset.hot; // test hook: what the popup is about
    renderPop();
    schedule();
  }
  function leaveSoon() {
    if (leaveT || !hot || !dlg.hidden) return;
    leaveT = setTimeout(() => {
      leaveT = 0;
      setHot(null);
    }, LEAVE_MS);
  }

  const onMove = (e) => {
    if (drag) return;
    if (holding) {
      cursor = { x: e.clientX, y: e.clientY };
      schedule();
    }
    const path = e.composedPath();
    let m = null;
    if (path.includes(host)) {
      // a solid string's hit area may lie over another highlight: the highlight under it wins
      if (!path[0]?.classList?.contains("hit")) return keep();
      m = document.elementsFromPoint(e.clientX, e.clientY).find((el) => el.matches?.("lh-mark[data-lh],img[data-lh]"));
      if (!m || m.dataset.lh === hot?.src) return keep();
    }
    m ??= e.target?.closest?.("lh-mark[data-lh],img[data-lh]");
    const id = m?.dataset.lh;
    lastMark = id ?? null;
    if (id && data.has(id)) setHot({ src: id });
    else {
      if (hot && hot.src !== id) leaveSoon();
      // resting on a highlight without strings: suggestions after a moment
      if (id && o.related && hot?.src !== id && dwellId !== id) {
        clearTimeout(dwellT);
        dwellId = id;
        dwellT = setTimeout(() => lastMark === id && !drag && dlg.hidden && setHot({ src: id }), DWELL_MS);
      } else if (!id) dwellId = null;
    }
  };
  const onScroll = () => schedule();
  const ro = new ResizeObserver(() => schedule());
  addEventListener("pointermove", onMove, { capture: true, passive: true });
  addEventListener("scroll", onScroll, { capture: true, passive: true });
  addEventListener("resize", onScroll, { passive: true });
  if (document.body) ro.observe(document.body);

  // ---------- popup ----------

  function row(l, srcId) {
    const k = kindOf(l.kind);
    const c = l.other;
    const arrow = l.dir === "out" ? " →" : l.dir === "in" ? " ←" : "";
    const r = h(
      "div",
      { class: "row", role: "button", tabindex: "0", dataset: { link: l.id }, style: `--k:${k.color}`, title: "Bấm: đi tới · Ctrl + bấm: tab mới" },
      h("div", { class: "k" }, h("i"), `${k.label}${arrow}${l.label ? ` · ${l.label}` : ""}`, h("span", { class: "muted" }, ` · ${TYPE_LABEL[c.type] ?? ""}`)),
      h("div", { class: "t" }, c.type === "word" ? h("b", {}, cardLabel(c)) : cardLabel(c), c.type === "word" && c.text ? ` — ${c.text}` : null),
      c.note && c.type !== "word" ? h("div", { class: "n" }, c.note) : null,
      l.note ? h("div", { class: "n" }, `🧵 ${l.note}`) : null,
      c.title && c.type === "quote" ? h("div", { class: "src" }, `${c.site ? `${c.site} · ` : ""}${c.title}`) : null,
      h("button", { class: "ed", type: "button", title: "Sửa sợi chỉ", "aria-label": "Sửa sợi chỉ", onclick: (e) => (e.stopPropagation(), openChooser(l, { x: e.clientX, y: e.clientY })) }, "⋯"),
    );
    r.addEventListener("pointerenter", () => ((hotLink = l.id), schedule()));
    r.addEventListener("pointerleave", () => ((hotLink = null), schedule()));
    r.addEventListener("click", (e) => go(c.ref, srcId, e));
    r.addEventListener("auxclick", (e) => e.button === 1 && go(c.ref, srcId, e));
    r.addEventListener("keydown", (e) => e.key === "Enter" && go(c.ref, srcId, e));
    return r;
  }

  async function renderPop() {
    if (!hot) {
      pop.hidden = true;
      popKey = "";
      return;
    }
    const key = hot.src ? `s:${hot.src}` : `p:${hot.pin}`;
    popKey = key;
    if (hot.src) {
      const src = hot.src;
      const links = data.get(src) ?? [];
      pop.replaceChildren(
        h("h3", {}, links.length ? `🧵 ${links.length} sợi chỉ từ đoạn này` : "🧵 Chưa có sợi chỉ"),
        ...links.map((l) => row(l, src)),
        h("div", { class: "relbox" }),
        h(
          "div",
          { class: "foot" },
          h("button", { class: "btn", type: "button", dataset: { act: "hold" }, onclick: () => o.hold(src) }, "🧵 Cầm chỉ"),
          h("button", { class: "btn", type: "button", dataset: { act: "search" }, onclick: (e) => openSearch(src, { x: e.clientX, y: e.clientY }) }, "＋ Nối với…"),
        ),
      );
      // shown at once when it has strings; a bare highlight (dwell) only when there is something to suggest
      pop.hidden = !links.length;
      if (links.length) placePop();
      if (o.related) {
        const rel = await o.related(src).catch(() => []);
        if (popKey !== key) return;
        if (!rel?.length) {
          if (!links.length) setHot(null);
          return;
        }
        pop.querySelector(".relbox")?.replaceChildren(
          h("div", { class: "sec" }, "Liên quan khác (gợi ý)"),
          ...rel.map((x) => relRow(x, src)),
        );
        pop.hidden = false;
        placePop();
      }
      return;
    } else {
      const fromList = [];
      for (const [src, links] of data) for (const l of links) if (l.other.key === hot.pin) fromList.push([l, src]);
      const card = fromList[0]?.[0].other;
      if (!card) return (pop.hidden = true);
      pop.replaceChildren(h("h3", {}, `${TYPE_ICON[card.type] ?? ""} ${TYPE_LABEL[card.type] ?? ""}${card.site ? ` · ${card.site}` : ""}`), ...fromList.map(([l, src]) => row(l, src)));
    }
    pop.hidden = false;
    placePop();
  }

  function relRow(x, srcId) {
    const c = x.card;
    return h(
      "div",
      { class: "row", dataset: { rel: c.key }, style: "--k:#999" },
      h("div", { class: "t" }, h("span", { class: "muted" }, `${TYPE_ICON[c.type] ?? ""} `), cardLabel(c)),
      h("div", { class: "why" }, x.why),
      h(
        "div",
        { class: "acts", style: { justifyContent: "flex-start", marginTop: "3px" } },
        h("button", { class: "btn", type: "button", dataset: { act: "tie" }, onclick: async (e) => {
          e.stopPropagation();
          const r = await o.connect({ c: HL, id: srcId }, c.ref, x.kind);
          if (r?.link) openChooser({ ...r.link, other: c }, { x: e.clientX, y: e.clientY });
        } }, "Nối hẳn"),
        h("button", { class: "btn", type: "button", onclick: (e) => (e.stopPropagation(), go(c.ref, srcId, e)) }, "Đi tới"),
      ),
    );
  }

  function placePop() {
    if (pop.hidden || !hot) return;
    const pw = pop.offsetWidth || 340;
    const ph = pop.offsetHeight || 200;
    if (hot.src) {
      const r = rectOf(hot.src);
      if (!r) return;
      const below = r.bottom + 10;
      const top = below + ph <= innerHeight - 8 ? below : r.top - ph - 10;
      pop.style.left = `${clampX(r.left, pw)}px`;
      pop.style.top = `${clampY(top, ph)}px`;
    } else {
      const b = pins.get(hot.pin);
      if (!b) return;
      const br = b.getBoundingClientRect();
      pop.style.left = `${clampX(br.left - pw - 10, pw)}px`;
      pop.style.top = `${clampY(br.top - 20, ph)}px`;
    }
  }
  pop.addEventListener("pointerenter", keep);
  pop.addEventListener("pointerleave", () => leaveSoon());
  pinsBox.addEventListener("pointerleave", () => leaveSoon());

  // ---------- follow ----------

  async function go(ref, srcId, e) {
    e?.preventDefault?.();
    const newTab = !!(e && (e.ctrlKey || e.metaKey || e.button === 1));
    const r = await o.follow(ref, srcId, newTab).catch((err) => ({ ok: false, reason: err.message }));
    if (!r?.ok) toast(r?.reason === "missing" ? "Đầu dây đã bị xoá (hoặc chưa đồng bộ tới máy này)." : "Không mở được đầu dây này.");
    else if (!newTab) setHot(null);
  }

  // ---------- knob: drag a new string ----------

  knob.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !hot?.src) return;
    e.preventDefault();
    const r = rectOf(hot.src);
    if (!r) return;
    // window listeners rather than pointer capture: the page under the pointer must be hit-tested at the drop
    drag = { src: hot.src, from: centerOf(r), x: e.clientX, y: e.clientY };
    wrap.classList.add("dragging");
    pop.hidden = true;
    addEventListener("pointermove", onDragMove, true);
    addEventListener("pointerup", onDragUp, true);
    addEventListener("pointercancel", onDragCancel, true);
    schedule();
  });
  const onDragMove = (e) => {
    if (!drag) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    schedule();
  };
  const onDragUp = (e) => endDrag(e, false);
  const onDragCancel = (e) => endDrag(e, true);
  const endDrag = async (e, cancel) => {
    removeEventListener("pointermove", onDragMove, true);
    removeEventListener("pointerup", onDragUp, true);
    removeEventListener("pointercancel", onDragCancel, true);
    if (!drag) return;
    e.preventDefault();
    e.stopPropagation();
    const d = drag;
    drag = null;
    wrap.classList.remove("dragging");
    setHot(null); // the drag is done: what is hovered next decides
    schedule();
    if (cancel) return;
    const at = { x: e.clientX, y: e.clientY };
    const under = document.elementFromPoint(at.x, at.y);
    const m = under?.closest?.("lh-mark[data-lh],img[data-lh]");
    const id = m?.dataset.lh;
    if (id && id !== d.src) {
      const r = await o.connect({ c: HL, id: d.src }, { c: HL, id });
      if (r?.link) openChooser(r.link, at, r.created);
    } else if (!id) openSearch(d.src, at);
  };

  // ---------- dialogs: kind chooser, search ----------

  function placeDlg(at) {
    dlg.hidden = false;
    const w = dlg.offsetWidth || 320;
    const hh = dlg.offsetHeight || 220;
    dlg.style.left = `${clampX(at.x - w / 2, w)}px`;
    dlg.style.top = `${clampY(at.y + 14, hh)}px`;
  }
  function closeDlg() {
    dlg.hidden = true;
    dlg.replaceChildren();
  }
  dlg.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") closeDlg();
  });

  /** Edit a string: kind, label, note, direction, delete. */
  function openChooser(link, at, created = false) {
    let kind = link.kind ?? "link";
    const label = h("input", { type: "text", placeholder: "Nhãn ngắn (tuỳ chọn), vd: cùng nhân vật", value: link.label ?? "", dataset: { field: "label" } });
    const note = h("textarea", { placeholder: "Vì sao nối hai đầu này? (tuỳ chọn)", dataset: { field: "note" } });
    note.value = link.note ?? "";
    const chips = h("div", { class: "chips" });
    const drawChips = () =>
      chips.replaceChildren(
        ...KINDS.map((k) =>
          h("button", { class: "chip", type: "button", style: `--k:${k.color}`, "aria-pressed": String(k.id === kind), dataset: { kind: k.id }, onclick: () => ((kind = k.id), drawChips()) }, h("i"), k.label),
        ),
      );
    drawChips();
    const save = async () => {
      await o.updateLink(link.id, { kind, label: label.value, note: note.value });
      closeDlg();
      o.react?.({ pose: "thinking", bubble: "done", ttl: 1500 });
    };
    dlg.replaceChildren(
      h("h3", {}, created ? "Đã nối sợi chỉ 🧵" : "Sửa sợi chỉ"),
      link.other ? h("div", { class: "muted" }, `→ ${cardLabel(link.other)}`) : null,
      chips,
      label,
      note,
      h(
        "div",
        { class: "acts" },
        h("button", { class: "btn", type: "button", title: "Đảo chiều mũi tên", onclick: async () => (await o.updateLink(link.id, { swap: true }), closeDlg()) }, "⇄"),
        h("button", { class: "btn warn", type: "button", dataset: { act: "unlink" }, onclick: async () => (await o.removeLink(link.id), closeDlg()) }, "Xoá dây"),
        h("span", { class: "grow" }),
        h("button", { class: "btn primary", type: "button", dataset: { act: "save" }, onclick: save }, "Xong"),
      ),
    );
    label.addEventListener("keydown", (e) => e.key === "Enter" && save());
    placeDlg(at);
    label.focus();
  }

  /** "Nối với…": find a highlight / page / word / note to tie the string to. */
  function openSearch(srcId, at) {
    const input = h("input", { type: "search", placeholder: "Tìm highlight, trang, từ vựng, ghi chú…", dataset: { field: "q" } });
    const res = h("div", { class: "res" });
    let t = 0;
    let first = null;
    const pick = async (card, e) => {
      const r = await o.connect({ c: HL, id: srcId }, card.ref);
      closeDlg();
      if (r?.link) openChooser({ ...r.link, other: card }, at, r.created);
    };
    let seq = 0;
    const run = async () => {
      const n = ++seq;
      const list = await o.search(input.value, [{ c: HL, id: srcId }]).catch(() => []);
      if (n !== seq) return; // a later query is on its way
      first = list[0] ?? null;
      res.replaceChildren(
        ...(list.length
          ? list.map((c) =>
              h(
                "button",
                { class: "row", type: "button", dataset: { key: c.key }, onclick: (e) => pick(c, e) },
                h("div", { class: "k" }, `${TYPE_ICON[c.type] ?? ""} ${TYPE_LABEL[c.type] ?? ""}${c.site ? ` · ${c.site}` : ""}`),
                h("div", { class: "t" }, cardLabel(c)),
              ),
            )
          : [h("div", { class: "muted" }, "Không thấy gì.")]),
      );
    };
    input.addEventListener("input", () => (clearTimeout(t), (t = setTimeout(run, 150))));
    input.addEventListener("keydown", (e) => e.key === "Enter" && first && pick(first, e));
    dlg.replaceChildren(h("h3", {}, "Nối với…"), input, res, h("div", { class: "acts" }, h("button", { class: "btn", type: "button", onclick: closeDlg }, "Đóng")));
    placeDlg(at);
    input.focus();
    run();
  }

  // ---------- held string, trail, toast ----------

  function setHolding(t) {
    holding = t;
    if (!t) {
      pill.hidden = true;
      cursor = null;
      schedule();
      return;
    }
    pill.replaceChildren(
      h("span", {}, "🧵"),
      h("span", { class: "tx" }, `Đang cầm chỉ từ “${cardLabel(t.card)}” — bấm vào một highlight (trang nào cũng được) để nối · Esc để buông`),
      h("button", { class: "btn", type: "button", dataset: { act: "release" }, onclick: () => o.release() }, "Buông"),
    );
    pill.hidden = false;
    schedule();
  }

  function setTrail(entries) {
    if (!entries?.length) {
      trail.hidden = true;
      return;
    }
    const last = entries.at(-1);
    const crumbs = entries.map((x) => x.title || x.url).slice(-4);
    trail.replaceChildren(
      h("button", { class: "back", type: "button", dataset: { act: "back" }, title: last.title || last.url, onclick: () => o.back() }, `↩ Quay lại: ${last.title || last.url}`),
      h("span", { class: "crumbs" }, `${entries.length > 4 ? "… › " : ""}${crumbs.join(" › ")} › (đây)`),
      h("button", { class: "x", type: "button", title: "Đóng", "aria-label": "Đóng", onclick: () => ((trail.hidden = true), o.clearTrail()) }, "✕"),
    );
    trail.hidden = false;
  }

  let toastEl = null;
  /** A short message (bottom right); `action` = { label, run } adds a button. */
  function toast(text, action) {
    toastEl?.remove();
    const el = h(
      "div",
      { class: "toast", role: "status" },
      text,
      action ? h("button", { class: "btn", type: "button", style: { marginLeft: "10px", pointerEvents: "auto" }, onclick: () => (action.run(), el.remove()) }, action.label) : null,
    );
    toastEl = el;
    wrap.append(el);
    setTimeout(() => el.remove(), action ? 6000 : 2600);
  }

  return {
    setData(map) {
      data = map;
      host.dataset.srcs = [...map.keys()].join(" "); // test hook: highlights that have strings
      if (hot?.src && !data.has(hot.src)) setHot(null);
      else if (hot) renderPop();
      else if (lastMark && data.has(lastMark)) setHot({ src: lastMark });
      schedule();
    },
    redraw: schedule,
    setHolding,
    setTrail,
    toast,
    openChooser,
    hotSrc: () => hot?.src ?? null,
    closeDialogs() {
      if (!dlg.hidden) return closeDlg(), true;
      if (hot) return setHot(null), true;
      return false;
    },
    destroy() {
      cancelAnimationFrame(raf);
      clearTimeout(leaveT);
      removeEventListener("pointermove", onMove, { capture: true });
      removeEventListener("scroll", onScroll, { capture: true });
      removeEventListener("resize", onScroll);
      ro.disconnect();
      host.remove();
    },
  };
}
