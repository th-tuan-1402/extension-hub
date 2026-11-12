// Floating action button (assistive-touch style), top frame only.
// Modules add items via ctx.menu.add({ id, label, type: "toggle"|"action", get, set, run, order }).
import { h } from "./dom.js";
import { setSettings } from "./settings.js";

const STYLE = `
:host { all: initial; }
.wrap { --bg: rgb(30 30 30 / .78); --fg: #fff; --panel: #fff; --pfg: #1f1f1f; --muted: #6b6b6b; --line: #e6e3dc; --accent: #c8372d;
  position: fixed; z-index: 2147483646; font: 14px/1.4 system-ui, "Segoe UI", sans-serif; }
@media (prefers-color-scheme: dark) { .wrap { --panel: #222; --pfg: #ececec; --muted: #a3a3a3; --line: #3a3a3a; --accent: #ef6b5f; } }
.btn { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--bg); color: var(--fg);
  box-shadow: 0 4px 14px rgb(0 0 0 / .25); cursor: grab; display: grid; place-items: center; touch-action: none;
  opacity: .55; transition: opacity .15s; padding: 0; }
.btn:hover, .open .btn { opacity: 1; }
.btn:active { cursor: grabbing; }
.btn svg { width: 22px; height: 22px; }
.panel { position: absolute; bottom: 52px; right: 0; min-width: 240px; background: var(--panel); color: var(--pfg);
  border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 10px 30px rgb(0 0 0 / .2); padding: 6px; }
.panel[hidden] { display: none; }
.below .panel { bottom: auto; top: 52px; }
.left .panel { right: auto; left: 0; }
.item { display: flex; align-items: center; gap: 10px; width: 100%; border: 0; background: none; color: inherit;
  font: inherit; text-align: left; padding: 8px 10px; border-radius: 8px; cursor: pointer; }
.item:hover { background: rgb(127 127 127 / .12); }
.item .lbl { flex: 1; }
.sw { width: 32px; height: 18px; border-radius: 999px; background: var(--line); position: relative; flex: none; }
.sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .15s; }
.on .sw { background: var(--accent); }
.on .sw::after { transform: translateX(14px); }
.sep { height: 1px; background: var(--line); margin: 4px 6px; }
`;

const ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="10" width="7" height="9" rx="1.5"/><rect x="13" y="10" width="7" height="9" rx="1.5"/><path d="M6 6h12"/></svg>`;

export function createFab(core) {
  let cfg = core;
  const items = [];
  let host = null;
  let wrap = null;
  let panel = null;

  function build() {
    host = document.createElement("lens-hub-fab");
    const root = host.attachShadow({ mode: "open" });
    const btn = h("button", { class: "btn", title: "Lens Hub", "aria-label": "Lens Hub" });
    btn.innerHTML = ICON; // static, extension-owned markup
    panel = h("div", { class: "panel", role: "menu", hidden: true });
    wrap = h("div", { class: "wrap" }, panel, btn);
    root.append(h("style", {}, STYLE), wrap);
    document.documentElement.append(host);
    position(cfg.fabPos);
    drag(btn);
    document.addEventListener("mousedown", (e) => {
      if (!panel.hidden && e.target !== host) close();
    });
  }

  function position(pos) {
    const p = pos ?? { x: 1, y: 0.7 };
    const x = Math.round(p.x * (innerWidth - 60)) + 8;
    const y = Math.round(p.y * (innerHeight - 60)) + 8;
    Object.assign(wrap.style, { left: `${Math.min(x, innerWidth - 52)}px`, top: `${Math.min(y, innerHeight - 52)}px` });
    wrap.classList.toggle("left", x < innerWidth / 2);
    wrap.classList.toggle("below", y < 300);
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
      wrap.style.left = `${Math.min(Math.max(0, start.left + dx), innerWidth - 48)}px`;
      wrap.style.top = `${Math.min(Math.max(0, start.top + dy), innerHeight - 48)}px`;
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
      } else toggle();
      start = null;
    });
  }

  async function render() {
    const sorted = [...items].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
    const rows = [];
    let lastModule = null;
    for (const it of sorted) {
      if (lastModule && it.module !== lastModule) rows.push(h("div", { class: "sep" }));
      lastModule = it.module;
      if (it.type === "toggle") {
        let on = false;
        try {
          on = !!(await it.get?.());
        } catch {}
        const row = h(
          "button",
          {
            class: `item${on ? " on" : ""}`,
            role: "menuitemcheckbox",
            "aria-checked": String(on),
            dataset: { id: `${it.module}:${it.id}` },
            onclick: async () => {
              on = !on;
              row.classList.toggle("on", on);
              row.setAttribute("aria-checked", String(on));
              await it.set?.(on);
            },
          },
          h("span", { class: "lbl" }, it.label),
          h("span", { class: "sw" }),
        );
        rows.push(row);
      } else {
        rows.push(
          h(
            "button",
            {
              class: "item",
              role: "menuitem",
              dataset: { id: `${it.module}:${it.id}` },
              onclick: async () => {
                close();
                await it.run?.();
              },
            },
            h("span", { class: "lbl" }, it.label),
          ),
        );
      }
    }
    panel.replaceChildren(...rows);
  }

  async function open() {
    if (!host) build();
    host.hidden = false;
    await render();
    panel.hidden = false;
    wrap.classList.add("open");
  }
  function close() {
    if (!panel) return;
    panel.hidden = true;
    wrap.classList.remove("open");
    if (!cfg.showFab) host.hidden = true;
  }
  const toggle = () => (panel.hidden ? open() : close());

  if (cfg.showFab) build();

  return {
    add(item) {
      items.push(item);
    },
    open,
    update(s) {
      cfg = s;
      if (cfg.showFab && !host) build();
      if (host) host.hidden = !cfg.showFab && panel.hidden;
      if (host && s.fabPos) position(s.fabPos);
    },
  };
}
