// The single lookup popup of the frame. Lives in an open shadow root so page CSS
// can't reach it. Each provider fills one <section>; empty results are removed.
import { ownedHost } from "../../../shared/src/inject.js";
import { h } from "./dom.js";

const STYLE = `
:host { all: initial; }
.pop {
  --bg: #fff; --fg: #1f1f1f; --muted: #6b6b6b; --line: #e6e3dc; --accent: #c8372d; --chip: #f4f2ed;
  position: fixed; z-index: 2147483647; width: max-content; min-width: 240px; max-width: 380px;
  max-height: 60vh; overflow: auto; box-sizing: border-box;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 8px 28px rgb(0 0 0 / .18); font: 14px/1.5 system-ui, "Segoe UI", "Noto Sans JP", sans-serif;
  text-align: left;
}
@media (prefers-color-scheme: dark) {
  .pop { --bg: #222; --fg: #ececec; --muted: #a3a3a3; --line: #3a3a3a; --accent: #ef6b5f; --chip: #2d2d2d; }
}
.head { display: flex; align-items: baseline; gap: 8px; padding: 8px 10px 6px 12px; border-bottom: 1px solid var(--line); position: sticky; top: 0; background: var(--bg); }
.word { font-size: 18px; font-weight: 600; }
.reading { color: var(--muted); }
.close { margin-left: auto; border: 0; background: none; color: var(--muted); font-size: 18px; cursor: pointer; line-height: 1; padding: 2px 4px; }
section { padding: 8px 12px; border-top: 1px solid var(--line); }
section:first-of-type { border-top: 0; }
h3 { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
.wait, .empty, .err { color: var(--muted); font-size: 13px; }
.err { color: var(--accent); }
.empty { padding: 10px 12px; }
button { font: inherit; color: inherit; }
.parts { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 10px 6px 12px; border-bottom: 1px solid var(--line); }
.chip { border: 1px solid var(--line); background: var(--chip); color: var(--fg); border-radius: 999px; padding: 1px 9px;
  font-size: 11.5px; line-height: 18px; cursor: pointer; }
.chip[aria-pressed="false"] { background: transparent; color: var(--muted); text-decoration: line-through; opacity: .75; }
.chip:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
section.all-hidden { display: none; }
`;

/** opts.hidden() → ["mod:part"], opts.setHidden(list) persists the user's choice. */
export function createPopup(opts = {}) {
  let host = null;
  let root = null;
  let box = null;
  let state = null; // { key, source, anchor, pending }
  const cssDone = new Set();
  let partsStyle = null;
  let sectionsNow = [];

  function ensure() {
    if (host?.isConnected) return;
    host = ownedHost("lens-hub-popup");
    root = host.attachShadow({ mode: "open" });
    root.append(h("style", {}, STYLE));
    partsStyle = h("style", { dataset: { parts: "" } });
    root.append(partsStyle);
    cssDone.clear();
    box = h("div", { class: "pop", role: "dialog", hidden: true });
    root.append(box);
    document.documentElement.append(host);
  }

  function place(rect) {
    const m = 8;
    const vw = innerWidth;
    const vh = innerHeight;
    const bw = box.offsetWidth;
    const bh = box.offsetHeight;
    let top = rect.bottom + 6;
    if (top + bh > vh - m && rect.top - 6 - bh > m) top = rect.top - 6 - bh;
    let left = Math.min(Math.max(m, rect.left), vw - bw - m);
    box.style.top = `${Math.max(m, top)}px`;
    box.style.left = `${Math.max(m, left)}px`;
  }

  // ---- show / hide parts of sections (chips under the header) ----
  const hiddenList = () => opts.hidden?.() ?? [];
  function applyParts(list = hiddenList()) {
    if (!partsStyle) return;
    const hidden = new Set(list);
    partsStyle.textContent = [...hidden]
      .map((k) => {
        const [mod, part] = k.split(":");
        return `section[data-mod="${CSS.escape(mod)}"] [data-part="${CSS.escape(part)}"] { display: none !important; }`;
      })
      .join("\n");
    for (const s of sectionsNow) {
      const all = s.parts.length > 0 && s.parts.every((p) => hidden.has(`${s.module}:${p.id}`));
      box?.querySelector(`section[data-key="${CSS.escape(s.key)}"]`)?.classList.toggle("all-hidden", all);
    }
    for (const c of box?.querySelectorAll(".chip") ?? []) c.setAttribute("aria-pressed", String(!hidden.has(c.dataset.part)));
  }
  function chips(sections) {
    const list = sections.flatMap((s) => s.parts.map((p) => ({ id: `${s.module}:${p.id}`, label: p.label, title: `${s.label} › ${p.label}` })));
    if (!list.length) return null;
    return h(
      "div",
      { class: "parts", role: "group", "aria-label": "Hiện / ẩn nội dung" },
      ...list.map((c) =>
        h(
          "button",
          {
            class: "chip",
            title: `${c.title} — bấm để ẩn / hiện`,
            dataset: { part: c.id },
            onclick: () => {
              const set = new Set(hiddenList());
              set.has(c.id) ? set.delete(c.id) : set.add(c.id);
              opts.setHidden?.([...set]); // persisted; refreshParts() re-applies when settings come back
              applyParts([...set]);
            },
          },
          c.label,
        ),
      ),
    );
  }
  function settle() {
    if (!state || state.pending > 0) return;
    if (!box.querySelector("section")) box.append(h("div", { class: "empty" }, "Không tìm thấy kết quả."));
    place(state.anchor);
  }

  return {
    destroy: () => host?.remove(),
    /** sections: [{ key, label, css? }] */
    open(query, anchor, sections, source) {
      ensure();
      state = { key: query.key, source, anchor, pending: sections.length };
      for (const s of sections) {
        if (s.css && !cssDone.has(s.key)) {
          root.append(h("style", { dataset: { provider: s.key } }, s.css));
          cssDone.add(s.key);
        }
      }
      box.replaceChildren(
        h(
          "div",
          { class: "head" },
          h("span", { class: "word", lang: query.lang }, query.surface ?? query.text),
          query.reading && query.reading !== (query.surface ?? query.text)
            ? h("span", { class: "reading", lang: query.lang }, query.reading)
            : null,
          h("button", { class: "close", title: "Đóng (Esc)", onclick: () => this.close() }, "×"),
        ),
        chips(sections),
        ...sections.map((s) =>
          h("section", { dataset: { key: s.key, mod: s.module ?? "" } }, h("h3", {}, s.label), h("div", { class: "wait" }, "Đang tra…")),
        ),
      );
      sectionsNow = sections.map((s) => ({ ...s, parts: s.parts ?? [] }));
      applyParts();
      box.hidden = false;
      place(anchor);
      settle();
    },
    fill(queryKey, key, node) {
      if (state?.key !== queryKey) return;
      const sec = box.querySelector(`section[data-key="${CSS.escape(key)}"]`);
      if (sec && node) sec.replaceChildren(sec.firstChild, node);
      else if (sec) {
        // no result → drop the section and its chips (chips only for content that is there)
        sec.remove();
        const mod = sectionsNow.find((s) => s.key === key)?.module;
        for (const c of box.querySelectorAll(".chip")) if (mod && c.dataset.part.startsWith(`${mod}:`)) c.remove();
        const row = box.querySelector(".parts");
        if (row && !row.children.length) row.remove();
      }
      state.pending--;
      settle();
      place(state.anchor);
    },
    refreshParts() {
      applyParts();
    },
    fail(queryKey, key, err) {
      this.fill(queryKey, key, h("div", { class: "err" }, `Lỗi: ${err?.message ?? err}`));
    },
    close() {
      if (box) box.hidden = true;
      state = null;
    },
    isOpen: () => !!state && !box.hidden,
    get key() {
      return state?.key;
    },
    get source() {
      return state?.source;
    },
    get anchor() {
      return state?.anchor;
    },
    contains: (target) => !!host && (target === host || host.contains(target)),
  };
}
