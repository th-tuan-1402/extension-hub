// Floating button (assistive-touch style), top frame only. Tap → a round menu of icon buttons.
// Items: ctx.menu.add({ id, label, icon, short?, type: "toggle"|"action", get, set, run, order })
//   icon  = extension-owned SVG markup (or 1–2 characters / emoji)
//   label = full name; shown under the icon when ≤ SHORT_MAX chars (or `short` given), else as a hover tip
import { h } from "./dom.js";
import { setSettings } from "./settings.js";
import { layout, arcAngles } from "./menu-layout.js";
import { META } from "./registry.meta.js";
import { MODULE_ICONS } from "./icons.js";
import { pigSvg, PIG_CSS } from "./mascot.js";

const SHORT_MAX = 9;
const BTN = 46; // item diameter
const STYLE = `
:host { all: initial; }
.wrap { --bg: rgb(28 28 28 / .8); --fg: #fff; --ring: rgb(32 32 32 / .92); --item: rgb(255 255 255 / .12);
  --on: #e5483c; --tip: #111;
  position: fixed; z-index: 2147483646; font: 12px/1.3 system-ui, "Segoe UI", sans-serif; width: 46px; height: 46px; }
.fab { position: absolute; inset: 0; border-radius: 50%; border: 0; padding: 0; background: var(--bg); color: var(--fg);
  box-shadow: 0 4px 14px rgb(0 0 0 / .28); cursor: grab; display: grid; place-items: center; touch-action: none;
  opacity: .85; transition: opacity .15s, transform .15s; }
.fab:hover, .open .fab { opacity: 1; }
.fab:hover { transform: scale(1.08); }
.open .fab { opacity: 0; pointer-events: none; transform: scale(.6); }
.fab svg.hg { width: 40px; height: 40px; pointer-events: none; }
.fab.bare { background: none; box-shadow: none; }
.fab.bare svg.hg { width: 60px; height: 60px; filter: drop-shadow(0 3px 4px rgb(0 0 0 / .28)); }
.fab:focus-visible { outline: 2px solid #e8577c; outline-offset: 2px; }
${PIG_CSS}
.menu { position: fixed; border-radius: 50%; background: var(--ring); box-shadow: 0 14px 40px rgb(0 0 0 / .35);
  backdrop-filter: blur(6px); transform: scale(.6); opacity: 0; pointer-events: none; transition: transform .16s ease-out, opacity .16s; }
.open .menu { transform: scale(1); opacity: 1; pointer-events: auto; }
.item { position: absolute; width: ${BTN}px; display: flex; flex-direction: column; align-items: center; gap: 3px;
  transform: translate(-50%, -50%); }
.ib { width: ${BTN}px; height: ${BTN}px; border-radius: 50%; border: 0; padding: 0; cursor: pointer; display: grid; place-items: center;
  background: var(--item); color: var(--fg); font: 600 16px/1 system-ui, "Noto Sans JP", sans-serif; transition: background .12s, transform .12s; }
.ib:hover { background: rgb(255 255 255 / .22); transform: scale(1.06); }
.ib:focus-visible { outline: 2px solid #8ab4ff; outline-offset: 2px; }
.ib svg { width: 22px; height: 22px; }
.on .ib { background: var(--on); }
.lbl { color: #ddd; font-size: 10.5px; white-space: nowrap; text-align: center; pointer-events: none; }
.tip { position: absolute; bottom: calc(100% + 6px); left: 50%; transform: translateX(-50%); background: var(--tip); color: #fff;
  padding: 4px 8px; border-radius: 6px; white-space: nowrap; font-size: 12px; pointer-events: none; opacity: 0; transition: opacity .1s; }
.item:hover .tip, .ib:focus-visible + .tip { opacity: 1; }
.close { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 36px; height: 36px; border-radius: 50%;
  border: 0; background: rgb(255 255 255 / .08); color: #bbb; font-size: 18px; cursor: pointer; }
.close:hover { color: #fff; background: rgb(255 255 255 / .16); }
.grp .ib { position: relative; }
.grp .ib::after { content: ""; position: absolute; left: 50%; bottom: 5px; width: 4px; height: 4px; margin-left: -2px;
  border-radius: 50%; background: currentColor; opacity: .75; }
.grp.active .ib { background: rgb(255 255 255 / .3); box-shadow: 0 0 0 2px rgb(255 255 255 / .5); }
.sub { position: fixed; inset: 0; pointer-events: none; }
.sub[hidden] { display: none; }
.sub svg.band { position: fixed; overflow: visible; pointer-events: none; filter: drop-shadow(0 8px 18px rgb(0 0 0 / .3)); }
.sub svg.band path { fill: var(--ring); pointer-events: auto; }
.sub .item { position: fixed; pointer-events: auto; animation: pop .14s ease-out; }
@keyframes pop { from { opacity: 0; transform: translate(-50%, -50%) scale(.6); } }
`;


/** Icon: SVG markup (extension-owned) or plain text. */
function iconNode(icon, label) {
  const span = document.createElement("span");
  span.style.display = "grid";
  if (typeof icon === "string" && icon.trim().startsWith("<svg")) span.innerHTML = icon;
  else span.textContent = icon || label.slice(0, 1);
  return span;
}

export function createFab(core, isEnabled = () => true) {
  let cfg = core;
  const items = [];
  let host = null;
  let wrap = null;
  let menu = null;
  let sub = null; // group arc layer
  let isOpen = false;
  let openGroup = null; // module whose arc is showing
  let geom = null; // { cx, cy, r } of the open ring (viewport coords)
  let groups = {};
  let fabBtn = null;

  /** core.fabStyle: "bare" = the pig alone (drop shadow) · "dark" = the pig in the dark round button. */
  function styleFab() {
    fabBtn?.classList.toggle("bare", cfg.fabStyle !== "dark");
  }

  function build() {
    host = document.createElement("lens-hub-fab");
    const root = host.attachShadow({ mode: "open" });
    const fab = h("button", { class: "fab", title: "Lens Hub", "aria-label": "Lens Hub", "aria-haspopup": "menu" });
    fab.innerHTML = pigSvg("fab"); // ids are scoped to this shadow root
    const pig = fab.firstElementChild;
    for (const [ev, on] of [["pointerenter", true], ["pointerleave", false], ["focus", true], ["blur", false]]) fab.addEventListener(ev, () => pig.classList.toggle("excited", on));
    fabBtn = fab;
    styleFab();
    menu = h("div", { class: "menu", role: "menu" });
    sub = h("div", { class: "sub", role: "menu", hidden: true });
    wrap = h("div", { class: "wrap" }, menu, sub, fab);
    root.append(h("style", {}, STYLE), wrap);
    document.documentElement.append(host);
    position(cfg.fabPos);
    drag(fab);
    document.addEventListener("mousedown", (e) => {
      if (isOpen && e.target !== host) close();
    });
    document.addEventListener("keydown", (e) => {
      if (!isOpen || e.key !== "Escape") return;
      openGroup ? closeGroup() : close();
    });
  }

  function position(pos) {
    const p = pos ?? { x: 1, y: 0.7 };
    const x = Math.round(p.x * (innerWidth - 60)) + 8;
    const y = Math.round(p.y * (innerHeight - 60)) + 8;
    Object.assign(wrap.style, { left: `${Math.min(x, innerWidth - 54)}px`, top: `${Math.min(y, innerHeight - 54)}px` });
  }

  function drag(btn) {
    let start = null;
    btn.addEventListener("pointerdown", (e) => {
      start = { x: e.clientX, y: e.clientY, left: wrap.offsetLeft, top: wrap.offsetTop, moved: false };
      btn.setPointerCapture(e.pointerId);
    });
    btn.addEventListener("pointermove", (e) => {
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) < 5) return;
      start.moved = true;
      if (isOpen) close();
      wrap.style.left = `${Math.min(Math.max(0, start.left + dx), innerWidth - 50)}px`;
      wrap.style.top = `${Math.min(Math.max(0, start.top + dy), innerHeight - 50)}px`;
    });
    btn.addEventListener("pointerup", () => {
      if (!start) return;
      if (start.moved) {
        const pos = {
          x: Math.min(1, Math.max(0, (wrap.offsetLeft - 8) / (innerWidth - 60))),
          y: Math.min(1, Math.max(0, (wrap.offsetTop - 8) / (innerHeight - 60))),
        };
        position(pos);
        setSettings("core", { fabPos: pos });
      } else isOpen ? close() : open();
      start = null;
    });
  }

  function itemNode(it, x, y) {
    const isToggle = it.type === "toggle";
    const short = it.short ?? (it.label.length <= SHORT_MAX ? it.label : null);
    const node = h("div", { class: "item", style: { left: `${x}px`, top: `${y}px` }, dataset: { id: `${it.module}:${it.id}` } });
    const btn = h("button", {
      class: "ib",
      role: isToggle ? "menuitemcheckbox" : "menuitem",
      "aria-label": it.label,
    });
    btn.append(iconNode(it.icon, it.label));
    const setOn = (on) => {
      node.classList.toggle("on", on);
      btn.setAttribute("aria-checked", String(on));
    };
    if (isToggle) {
      let on = false;
      Promise.resolve()
        .then(() => it.get?.())
        .then((v) => setOn((on = !!v)))
        .catch(() => {});
      btn.addEventListener("click", async () => {
        on = !on;
        setOn(on);
        await it.set?.(on);
      });
    } else {
      btn.addEventListener("click", async () => {
        close();
        await it.run?.();
      });
    }
    node.append(btn);
    // Long labels → hover tip; short ones are written under the icon.
    if (short) node.append(h("span", { class: "lbl" }, short));
    if (!short || short !== it.label) node.append(h("span", { class: "tip", role: "tooltip" }, it.label));
    return node;
  }

  function groupNode(g, x, y) {
    const short = g.label.length <= SHORT_MAX ? g.label : null;
    const node = h("div", { class: "item grp", style: { left: `${x}px`, top: `${y}px` }, dataset: { id: g.id, group: g.group } });
    const btn = h("button", { class: "ib", "aria-haspopup": "menu", "aria-expanded": "false", "aria-label": `${g.label} (nhóm)` });
    btn.append(iconNode(g.icon, g.label));
    btn.addEventListener("click", () => (openGroup === g.group ? closeGroup() : showGroup(g.group)));
    node.append(btn);
    if (short) node.append(h("span", { class: "lbl" }, short));
    node.append(h("span", { class: "tip", role: "tooltip" }, `${g.label} — ${groups[g.group].length} mục`));
    return node;
  }

  /**
   * Direction of a group arc: straight up if every item fits on screen, else rotate step by step
   * toward the screen centre (both ways) until it fits; last resort: face the centre.
   */
  function arcDirection(cx, cy, rMid, n) {
    const m = BTN / 2 + 14;
    const fits = (dir) =>
      arcAngles(n, rMid, dir, BTN + 20).every((a) => {
        const x = cx + rMid * Math.cos(a);
        const y = cy + rMid * Math.sin(a);
        return x > m && x < innerWidth - m && y > m && y < innerHeight - m;
      });
    const up = -Math.PI / 2;
    for (let k = 0; k <= 12; k++) {
      for (const d of k ? [up + (k * Math.PI) / 12, up - (k * Math.PI) / 12] : [up]) if (fits(d)) return d;
    }
    return Math.atan2(innerHeight / 2 - cy, innerWidth / 2 - cx);
  }

  /** The module's arc: a band just outside the ring (see arcDirection). */
  function showGroup(mod) {
    const list = groups[mod] ?? [];
    if (!list.length || !geom) return;
    openGroup = mod;
    for (const n of menu.querySelectorAll(".grp")) {
      const on = n.dataset.group === mod;
      n.classList.toggle("active", on);
      n.querySelector(".ib").setAttribute("aria-expanded", String(on));
    }
    const { cx, cy, r } = geom;
    const rIn = r + 6;
    const rMid = rIn + 36;
    const rOut = rIn + 72;
    const angles = arcAngles(list.length, rMid, arcDirection(cx, cy, rMid, list.length), BTN + 20);
    const pad = (BTN / 2 + 10) / rMid;
    const a0 = angles[0] - pad;
    const a1 = angles.at(-1) + pad;
    const pt = (rad, a) => `${(rad * Math.cos(a)).toFixed(1)} ${(rad * Math.sin(a)).toFixed(1)}`;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("class", "band");
    svg.setAttribute("width", "1");
    svg.setAttribute("height", "1");
    Object.assign(svg.style, { left: `${cx}px`, top: `${cy}px` });
    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", `M ${pt(rOut, a0)} A ${rOut} ${rOut} 0 ${large} 1 ${pt(rOut, a1)} L ${pt(rIn, a1)} A ${rIn} ${rIn} 0 ${large} 0 ${pt(rIn, a0)} Z`);
    svg.append(path);
    const nodes = list.map((it, i) => itemNode(it, cx + rMid * Math.cos(angles[i]), cy + rMid * Math.sin(angles[i]) - 6));
    sub.replaceChildren(svg, ...nodes);
    sub.dataset.group = mod;
    sub.hidden = false;
  }

  function closeGroup() {
    openGroup = null;
    if (sub) {
      sub.hidden = true;
      sub.replaceChildren();
      delete sub.dataset.group;
    }
    for (const n of menu?.querySelectorAll(".grp") ?? []) {
      n.classList.remove("active");
      n.querySelector(".ib").setAttribute("aria-expanded", "false");
    }
  }

  function render() {
    const enabledItems = items.filter((it) => isEnabled(it.module));
    const modules = Object.fromEntries(
      Object.values(META).map((m) => [m.id, { title: m.title, icon: m.icon ?? MODULE_ICONS[m.id] }]),
    );
    const res = layout(enabledItems, cfg.menu ?? {}, modules);
    groups = res.groups;
    const list = res.ring;
    const n = Math.max(list.length, 1);
    const R = Math.max(74, Math.ceil((n * (BTN + 22)) / (2 * Math.PI))); // ring radius fits all items
    const D = 2 * R + BTN + 34; // menu diameter (room for labels)
    const c = D / 2;
    // centre the ring on the button, kept inside the viewport
    const bx = wrap.offsetLeft + 23;
    const by = wrap.offsetTop + 23;
    const left = Math.min(Math.max(8, bx - c), innerWidth - D - 8);
    const top = Math.min(Math.max(8, by - c), innerHeight - D - 8);
    Object.assign(menu.style, { width: `${D}px`, height: `${D}px`, left: `${left}px`, top: `${top}px` });
    geom = { cx: left + c, cy: top + c, r: c };
    const nodes = list.map((it, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n; // start at 12 o'clock, clockwise
      const x = c + R * Math.cos(a);
      const y = c + R * Math.sin(a) - 6;
      return it.group ? groupNode(it, x, y) : itemNode(it, x, y);
    });
    menu.replaceChildren(h("button", { class: "close", "aria-label": "Đóng", onclick: close }, "×"), ...nodes);
  }

  function open() {
    if (!host) build();
    host.hidden = false;
    closeGroup();
    render();
    isOpen = true;
    wrap.classList.add("open");
  }
  function close() {
    if (!wrap) return;
    closeGroup();
    isOpen = false;
    wrap.classList.remove("open");
    if (!cfg.showFab) host.hidden = true;
  }

  if (cfg.showFab) build();

  return {
    add(item) {
      items.push(item);
    },
    removeModule(module) {
      for (let i = items.length - 1; i >= 0; i--) if (items[i].module === module) items.splice(i, 1);
    },
    open,
    /** Items as registered (for the options page's "Menu nổi" card). */
    catalog: () =>
      items.map(({ module, id, label, short, icon, type, order }) => ({ module, id, label, short, icon, type, order })),
    update(s) {
      const relayout = JSON.stringify(s.menu ?? {}) !== JSON.stringify(cfg.menu ?? {});
      cfg = s;
      if (relayout && isOpen) {
        closeGroup();
        render();
      }
      if (cfg.showFab && !host) build();
      styleFab();
      if (host) host.hidden = !cfg.showFab && !isOpen;
      if (host && s.fabPos) position(s.fabPos);
    },
  };
}
