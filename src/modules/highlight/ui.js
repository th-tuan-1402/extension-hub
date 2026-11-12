// Shadow-DOM hosts for the module's in-page UI. Tag names start with "lens-hub-" and carry
// [data-lh-ui]: the furigana module skips both (never furiganates our UI), textmodel.js skips [data-lh-ui].
import { UI_ATTR } from "./textmodel.js";

export function createHost(tag, css) {
  const host = document.createElement(tag);
  host.setAttribute(UI_ATTR, "");
  host.style.cssText =
    "all:initial !important;display:block !important;position:fixed !important;top:0 !important;left:0 !important;" +
    "width:0 !important;height:0 !important;overflow:visible !important;z-index:2147483646 !important;";
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = css;
  root.append(style);
  (document.documentElement || document.body).append(host);
  return {
    host,
    root,
    attach() {
      if (!host.isConnected) (document.documentElement || document.body).append(host);
    },
    contains: (node) => !!node && (node === host || root.contains(node)),
    remove: () => host.remove(),
  };
}

/** Shared design tokens (light/dark) for toolbar + sidebar. */
export const TOKENS = `
:host { all: initial; }
* { box-sizing: border-box; }
.lh { --bg: #fff; --fg: #1f1f1f; --muted: #6b6b6b; --line: #e6e3dc; --accent: #c8372d; --chip: #f4f2ed; --hover: rgb(0 0 0 / .06);
  font: 13px/1.45 system-ui, "Segoe UI", "Noto Sans JP", sans-serif; color: var(--fg); text-align: left; }
@media (prefers-color-scheme: dark) {
  .lh { --bg: #222; --fg: #ececec; --muted: #a3a3a3; --line: #3a3a3a; --accent: #ef6b5f; --chip: #2d2d2d; --hover: rgb(255 255 255 / .08); }
}
button { font: inherit; color: inherit; }
.ib { width: 28px; height: 28px; border: 0; border-radius: 6px; background: none; cursor: pointer; display: grid; place-items: center; padding: 0; color: var(--fg); }
.ib:hover { background: var(--hover); }
.ib svg { width: 17px; height: 17px; }
.ib.on { color: var(--accent); }
.dot { width: 20px; height: 20px; border-radius: 50%; border: 2px solid rgb(0 0 0 / .12); cursor: pointer; padding: 0; flex: none; }
.dot:hover { transform: scale(1.12); }
.dot.cur { box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px var(--fg); }
textarea, input[type="text"], input[type="search"] { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 6px 8px; width: 100%; }
textarea { resize: vertical; min-height: 64px; }
.btn { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; padding: 4px 10px; cursor: pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.chip { display: inline-flex; align-items: center; gap: 4px; background: var(--chip); border-radius: 999px; padding: 1px 8px; font-size: 12px; }
.chip button { border: 0; background: none; cursor: pointer; padding: 0; color: var(--muted); }
.muted { color: var(--muted); }
`;

export const svg = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON = {
  note: svg('<path d="M4 4h16v12l-4 4H4z"/><path d="M16 20v-4h4"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  underline: svg('<path d="M7 4v7a5 5 0 0 0 10 0V4"/><path d="M5 20h14"/>'),
  star: svg('<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/>'),
  library: svg('<path d="M4 4h4v16H4zM10 4h4v16h-4z"/><path d="m16 5 4 1-3 14-4-1z"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  jump: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  sparkle: svg('<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>'),
  side: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>'),
  tag: svg('<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>'),
};

/** Set an element's content to trusted (extension-owned) SVG markup. */
export function setIcon(el, markup) {
  el.innerHTML = markup;
  return el;
}
