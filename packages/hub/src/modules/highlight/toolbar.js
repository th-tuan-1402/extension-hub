// Selection / highlight toolbar (one per frame). Sits ABOVE the selection — the core lookup
// popup opens below it — and moves out of the popup's way if they would still overlap.
import { h } from "../../core/dom.js";
import { createHost, TOKENS, ICON, setIcon } from "./ui.js";

const CSS =
  TOKENS +
  `
.bar { position: fixed; z-index: 2147483647; background: var(--bg); border: 1px solid var(--line); border-radius: 10px;
  box-shadow: 0 6px 22px rgb(0 0 0 / .2); padding: 5px 6px; display: flex; flex-direction: column; gap: 6px; max-width: 340px; }
.bar[hidden] { display: none; }
.row { display: flex; align-items: center; gap: 5px; }
.sep { width: 1px; align-self: stretch; background: var(--line); margin: 2px 2px; }
.note { display: flex; flex-direction: column; gap: 6px; width: 300px; max-width: calc(100vw - 32px); }
.note[hidden] { display: none; }
.note .acts { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
.note .acts .muted { margin-right: auto; font-size: 11px; }
`;

export function createToolbar(opts) {
  // opts: { colors(), current() → {color, style}, onPick(color, style), onNote(), onCopy(), onDelete(), onSaveNote(text),
  //         extra?() → [{ act, icon, label }], onExtra?(x) }
  let ui = null;
  let bar, row, notePane, noteInput;
  let mode = null; // "new" | "edit"
  let anchorRect = null;
  let editing = null; // { color, style, note }
  let timers = [];

  function build() {
    ui = createHost("lens-hub-hl-toolbar", CSS);
    row = h("div", { class: "row" });
    noteInput = h("textarea", { placeholder: "Ghi chú…", "aria-label": "Ghi chú cho highlight" });
    noteInput.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) saveNote();
      if (e.key === "Escape") hide();
    });
    notePane = h(
      "div",
      { class: "note", hidden: true },
      noteInput,
      h("div", { class: "acts" }, h("span", { class: "muted" }, "Ctrl+Enter để lưu"), h("button", { class: "btn", onclick: hide }, "Huỷ"), h("button", { class: "btn primary", onclick: saveNote }, "Lưu")),
    );
    bar = h("div", { class: "lh bar", hidden: true, role: "toolbar", "aria-label": "Highlight" }, row, notePane);
    // keep the page selection while clicking our buttons
    bar.addEventListener("mousedown", (e) => {
      if (e.target !== noteInput) e.preventDefault();
    });
    ui.root.append(bar);
  }

  function saveNote() {
    opts.onSaveNote(noteInput.value);
    hide();
  }

  function draw() {
    const cur = editing ?? opts.current();
    const style = cur.style ?? "highlight";
    const dots = opts.colors().map((c) =>
      h("button", {
        class: `dot${mode === "edit" && c === cur.color ? " cur" : ""}`,
        style: { background: c },
        title: c,
        "aria-label": `Màu ${c}`,
        dataset: { color: c },
        onclick: () => opts.onPick(c, style),
      }),
    );
    const btn = (icon, label, fn, extra = {}) => setIcon(h("button", { class: "ib", title: label, "aria-label": label, onclick: fn, ...extra }), icon);
    const under = btn(ICON.underline, "Gạch chân thay vì tô nền", () => opts.onPick(cur.color ?? opts.colors()[0], style === "underline" ? "highlight" : "underline"), {
      class: `ib${style === "underline" ? " on" : ""}`,
      dataset: { act: "underline" },
    });
    row.replaceChildren(
      ...dots,
      h("span", { class: "sep" }),
      under,
      btn(ICON.note, mode === "edit" ? "Ghi chú" : "Highlight + ghi chú", () => opts.onNote(), { dataset: { act: "note" } }),
      btn(ICON.copy, "Sao chép", () => opts.onCopy(), { dataset: { act: "copy" } }),
      // buttons other modules hang here (board: hold a string, pin to the board) — see docs/MODULES.md › Highlight events
      ...(opts.extra?.() ?? []).map((x) => btn(x.icon, x.label, () => opts.onExtra(x), { dataset: { act: x.act } })),
      ...(mode === "edit" ? [btn(ICON.trash, "Xoá highlight", () => opts.onDelete(), { dataset: { act: "delete" } })] : []),
    );
  }

  function overlap(a, b) {
    return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
  }

  function lookupPopupRect() {
    const box = document.querySelector("lens-hub-popup")?.shadowRoot?.querySelector(".pop");
    if (!box || box.hidden) return null;
    const r = box.getBoundingClientRect();
    return r.width && r.height ? r : null;
  }

  function place(prefer = "above") {
    if (!anchorRect || bar.hidden) return;
    const m = 8;
    const bw = bar.offsetWidth;
    const bh = bar.offsetHeight;
    const r = anchorRect;
    const left = Math.min(Math.max(m, r.left + r.width / 2 - bw / 2), innerWidth - bw - m);
    const above = r.top - bh - 8;
    const below = r.bottom + 8;
    let top = prefer === "above" ? (above >= m ? above : below) : below + bh <= innerHeight - m ? below : above;
    const pop = lookupPopupRect();
    const at = (t, l = left) => ({ left: l, top: t, right: l + bw, bottom: t + bh });
    if (pop && overlap(at(top), pop)) {
      const alt = top === above ? below : above;
      if (alt >= m && alt + bh <= innerHeight - m && !overlap(at(alt), pop)) top = alt;
      else if (pop.top - bh - 8 >= m) top = pop.top - bh - 8;
      else top = Math.min(innerHeight - bh - m, pop.bottom + 8);
    }
    bar.style.top = `${Math.max(m, top)}px`;
    bar.style.left = `${left}px`;
  }

  function show(nextMode, rect, current = null) {
    if (!ui) build();
    ui.attach();
    mode = nextMode;
    editing = current;
    anchorRect = rect;
    notePane.hidden = true;
    draw();
    bar.hidden = false;
    place();
    // the lookup popup fills in asynchronously: re-check for overlap as it grows
    timers.forEach(clearTimeout);
    timers = [80, 400, 1200].map((ms) => setTimeout(() => place(), ms));
  }

  function openNote(text, rect) {
    if (!ui) build();
    if (rect) anchorRect = rect;
    bar.hidden = false;
    notePane.hidden = false;
    noteInput.value = text ?? "";
    place();
    noteInput.focus();
  }

  function hide() {
    if (!bar) return;
    bar.hidden = true;
    notePane.hidden = true;
    mode = null;
    editing = null;
    timers.forEach(clearTimeout);
  }

  return {
    showNew: (rect) => show("new", rect),
    showEdit: (rect, rec) => show("edit", rect, rec),
    openNote,
    hide,
    get mode() {
      return bar && !bar.hidden ? mode : null;
    },
    get noteOpen() {
      return !!bar && !bar.hidden && !notePane.hidden;
    },
    contains: (node) => !!ui && ui.contains(node),
    refresh: () => bar && !bar.hidden && draw(),
    destroy: () => ui?.remove(),
  };
}
