// In-page sidebar (top frame only, shadow DOM): this page's highlights from every frame,
// jump-to, notes, tags, colors, delete; page note, page tags, bookmark; AI summary; export.
import { h } from "../../core/dom.js";
import { createHost, TOKENS, ICON, setIcon } from "./ui.js";
import { exportAs, FORMATS, sortItems, groupByPage } from "./export.js";

const ITEMS = "highlight.items";
const PAGES = "highlight.pages";
const WIDTH = 360;

const CSS =
  TOKENS +
  `
.panel { position: fixed; top: 0; bottom: 0; width: ${WIDTH}px; max-width: 92vw; z-index: 2147483646; background: var(--bg);
  border-left: 1px solid var(--line); box-shadow: -8px 0 28px rgb(0 0 0 / .14); display: flex; flex-direction: column; }
.panel.left { border-left: 0; border-right: 1px solid var(--line); box-shadow: 8px 0 28px rgb(0 0 0 / .14); }
.panel[hidden] { display: none; }
header { display: flex; align-items: center; gap: 4px; padding: 10px 10px 8px 14px; border-bottom: 1px solid var(--line); }
header h2 { font-size: 15px; margin: 0 auto 0 0; font-weight: 600; }
header .count { color: var(--muted); font-weight: 400; margin-left: 4px; }
.scroll { overflow: auto; flex: 1; padding: 10px 12px 16px; display: flex; flex-direction: column; gap: 12px; }
.page { border: 1px solid var(--line); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.ptitle { font-weight: 600; display: flex; gap: 6px; align-items: flex-start; }
.ptitle span { flex: 1; overflow-wrap: anywhere; }
.tags { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.tags input { width: 110px; padding: 2px 6px; font-size: 12px; border-radius: 999px; }
.ai { display: flex; gap: 6px; flex-wrap: wrap; }
.summary { background: var(--chip); border-radius: 8px; padding: 8px 10px; white-space: pre-wrap; font-size: 13px; }
.summary .acts { display: flex; gap: 6px; margin-top: 6px; }
.filters { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.filters .dot { width: 16px; height: 16px; opacity: .45; }
.filters .dot.on { opacity: 1; box-shadow: 0 0 0 2px var(--bg), 0 0 0 3px var(--fg); }
.filters input { flex: 1; width: auto; min-width: 120px; padding: 4px 8px; }
.list { display: flex; flex-direction: column; gap: 8px; }
.item { border: 1px solid var(--line); border-left: 5px solid var(--c); border-radius: 8px; padding: 8px 8px 6px 10px; display: flex; flex-direction: column; gap: 6px; }
.item.orphan { border-style: dashed; border-left-style: solid; }
.text { white-space: pre-wrap; overflow-wrap: anywhere; cursor: pointer; display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden; }
.text:hover { text-decoration: underline dotted; }
.item img { max-width: 100%; border-radius: 4px; }
.note { font-size: 12.5px; background: var(--chip); border-radius: 6px; padding: 4px 8px; white-space: pre-wrap; cursor: text; }
.warn { font-size: 11.5px; color: var(--accent); }
.acts { display: flex; align-items: center; gap: 2px; }
.acts .dot { width: 14px; height: 14px; }
.acts .grow { flex: 1; }
.empty { color: var(--muted); text-align: center; padding: 20px 8px; }
footer { border-top: 1px solid var(--line); padding: 8px 12px; display: flex; gap: 6px; align-items: center; }
footer select { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 3px 6px; }
`;

export function createSidebar(o) {
  // o: { ctx, store, settings(), where(), savePage, toggleBookmark, jump(rec), update(id, patch), remove(id), copyText, pageText(),
  //      extra?() → [{ act, icon, label }], onExtra?(x, rec) }
  let ui = null;
  let panel, body, countEl, fmtSel;
  let open = false;
  let page = null;
  let items = [];
  let status = { anchored: [], orphans: [] };
  let filter = { colors: new Set(), q: "" };
  let editingNote = null; // id whose note editor is open (don't re-render it away)
  let aiState = { configured: false, busy: "", error: "" };
  let prevMargin = null;

  function build() {
    ui = createHost("lens-hub-hl-sidebar", CSS);
    countEl = h("span", { class: "count" });
    const iconBtn = (icon, label, fn, act) => setIcon(h("button", { class: "ib", title: label, "aria-label": label, onclick: fn, dataset: { act } }), icon);
    body = h("div", { class: "scroll" });
    fmtSel = h(
      "select",
      { "aria-label": "Định dạng xuất" },
      ...Object.entries(FORMATS).map(([v, f]) => h("option", { value: v, selected: v === o.settings().exportFormat }, f.label)),
    );
    panel = h(
      "div",
      { class: "lh panel", hidden: true, role: "complementary", "aria-label": "Highlight của trang" },
      h("header", {}, h("h2", {}, "Highlight", countEl), iconBtn(ICON.library, "Mở thư viện", () => o.ctx.call("openLibrary"), "library"), iconBtn(ICON.close, "Đóng (Alt+W)", () => toggle(false), "close")),
      body,
      h(
        "footer",
        {},
        fmtSel,
        setIcon(h("button", { class: "ib", title: "Tải file", "aria-label": "Tải file", onclick: () => doExport("download"), dataset: { act: "download" } }), ICON.download),
        setIcon(h("button", { class: "ib", title: "Sao chép", "aria-label": "Sao chép", onclick: () => doExport("copy"), dataset: { act: "copy-export" } }), ICON.copy),
        h("span", { class: "muted", style: { marginLeft: "auto", fontSize: "11px" } }, "Alt+W đóng/mở"),
      ),
    );
    // keys typed in our inputs must not reach page shortcuts
    for (const t of ["keydown", "keyup", "keypress"]) panel.addEventListener(t, (e) => e.stopPropagation());
    ui.root.append(panel);
  }

  function side() {
    const left = o.settings().sidebarSide === "left";
    panel.classList.toggle("left", left);
    panel.style.left = left ? "0" : "auto";
    panel.style.right = left ? "auto" : "0";
    const html = document.documentElement;
    if (open && o.settings().sidebarMode === "push") {
      if (prevMargin == null) prevMargin = { l: html.style.marginLeft, r: html.style.marginRight };
      html.style.marginLeft = left ? `${WIDTH}px` : prevMargin.l;
      html.style.marginRight = left ? prevMargin.r : `${WIDTH}px`;
    } else if (prevMargin) {
      html.style.marginLeft = prevMargin.l;
      html.style.marginRight = prevMargin.r;
      prevMargin = null;
    }
  }

  async function toggle(want) {
    if (!ui) build();
    ui.attach();
    open = want ?? !open;
    panel.hidden = !open;
    side();
    if (open) {
      o.ctx.call("aiStatus").then((s) => {
        aiState.configured = !!s?.configured;
        draw();
      }, () => {});
      await refresh();
    }
    return open;
  }

  async function refresh() {
    if (!open) return;
    const w = o.where();
    const [list, pg, st] = await Promise.all([
      o.store("list", { collection: ITEMS, key: w.key }),
      o.store("get", { collection: PAGES, id: w.key }),
      o.ctx.call("tabState").catch(() => null),
    ]);
    items = sortItems(list);
    page = pg;
    if (st) status = st;
    draw();
  }

  async function refreshStatus() {
    if (!open) return;
    const st = await o.ctx.call("tabState").catch(() => null);
    if (st) status = st;
    draw();
  }

  // ---------- drawing ----------

  function tagEditor(tags, onChange) {
    const input = h("input", {
      type: "text",
      placeholder: "+ tag",
      "aria-label": "Thêm tag",
      onkeydown: (e) => {
        if (e.key !== "Enter") return;
        const v = input.value.trim().replace(/^#/, "");
        if (v && !tags.includes(v)) onChange([...tags, v]);
        input.value = "";
      },
    });
    return h(
      "div",
      { class: "tags" },
      ...tags.map((t) => h("span", { class: "chip" }, `#${t}`, h("button", { "aria-label": `Bỏ tag ${t}`, onclick: () => onChange(tags.filter((x) => x !== t)) }, "×"))),
      input,
    );
  }

  function pageCard() {
    const w = o.where();
    const p = page ?? { bookmarked: false, tags: [], note: "" };
    const star = setIcon(
      h("button", {
        class: `ib${p.bookmarked ? " on" : ""}`,
        title: p.bookmarked ? "Bỏ lưu trang" : "Lưu trang (bookmark)",
        "aria-label": "Bookmark",
        "aria-pressed": String(!!p.bookmarked),
        dataset: { act: "bookmark" },
        onclick: async () => {
          await o.toggleBookmark();
          await refresh();
        },
      }),
      ICON.star,
    );
    if (p.bookmarked) star.querySelector("svg").setAttribute("fill", "currentColor");
    let noteTimer = 0;
    const note = h("textarea", {
      placeholder: "Ghi chú cho cả trang…",
      "aria-label": "Ghi chú trang",
      dataset: { field: "page-note" },
      oninput: () => {
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => o.savePage({ note: note.value }), 600);
      },
      onblur: () => {
        clearTimeout(noteTimer);
        if ((page?.note ?? "") !== note.value) o.savePage({ note: note.value });
      },
    });
    note.value = p.note ?? "";
    const aiRow = aiState.configured
      ? h(
          "div",
          { class: "ai" },
          aiButton("page", "Tóm tắt trang"),
          aiButton("highlights", "Tóm tắt highlight", !items.some((i) => i.kind !== "image")),
          aiState.busy ? h("span", { class: "muted" }, "Đang tóm tắt…") : null,
        )
      : null;
    const sum = p.summary?.text
      ? h(
          "div",
          { class: "summary", dataset: { field: "summary" } },
          h("b", {}, p.summary.kind === "highlights" ? "Tóm tắt highlight" : "Tóm tắt trang"),
          "\n",
          p.summary.text,
          h(
            "div",
            { class: "acts" },
            h("button", { class: "btn", onclick: () => o.copyText(p.summary.text) }, "Sao chép"),
            h("button", { class: "btn", onclick: () => o.savePage({ summary: null }) }, "Xoá"),
          ),
        )
      : null;
    return h(
      "div",
      { class: "page" },
      h("div", { class: "ptitle" }, h("span", {}, page?.title || document.title || w.url), star),
      tagEditor(p.tags ?? [], (tags) => o.savePage({ tags })),
      note,
      aiRow,
      aiState.error ? h("div", { class: "warn" }, aiState.error) : null,
      sum,
    );
  }

  function aiButton(kind, label, disabled = false) {
    return h(
      "button",
      {
        class: "btn",
        disabled: disabled || !!aiState.busy,
        dataset: { act: `ai-${kind}` },
        onclick: () => summarize(kind),
      },
      setIcon(h("span", { style: { display: "inline-grid", width: "13px", verticalAlign: "-2px", marginRight: "4px" } }, ""), ICON.sparkle),
      label,
    );
  }

  async function summarize(kind) {
    aiState.busy = kind;
    aiState.error = "";
    draw();
    try {
      const w = o.where();
      const res = await o.ctx.call("summarize", {
        kind,
        title: page?.title || document.title,
        url: w.url,
        text: kind === "page" ? o.pageText() : "",
        highlights: kind === "highlights" ? items.filter((i) => i.kind !== "image").map((i) => ({ text: i.text, note: i.note })) : [],
      });
      await o.savePage({ summary: { kind, text: res.text, model: res.model, at: Date.now() } });
    } catch (e) {
      aiState.error = `AI lỗi: ${e.message}`;
    } finally {
      aiState.busy = "";
      await refresh();
    }
  }

  function colorDots(current, onPick) {
    return o.settings().colors.map((c) => h("button", { class: `dot${c === current ? " cur" : ""}`, style: { background: c }, title: c, "aria-label": `Màu ${c}`, onclick: () => onPick(c) }));
  }

  function itemCard(it) {
    const orphan = status.orphans?.includes(it.id) && !status.anchored?.includes(it.id);
    const content =
      it.kind === "image"
        ? h("img", { src: it.image?.src ?? "", alt: it.image?.alt ?? "", loading: "lazy" })
        : h("div", { class: "text", title: "Đến highlight trên trang", onclick: () => o.jump(it) }, it.text);
    let noteEl;
    if (editingNote === it.id) {
      noteEl = h("textarea", { placeholder: "Ghi chú…", "aria-label": "Ghi chú highlight", dataset: { field: "note" } });
      noteEl.value = it.note ?? "";
      const save = async () => {
        editingNote = null;
        if ((it.note ?? "") !== noteEl.value.trim()) await o.update(it.id, { note: noteEl.value.trim() });
        draw();
      };
      noteEl.addEventListener("blur", save);
      noteEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) noteEl.blur();
        if (e.key === "Escape") {
          editingNote = null;
          draw();
        }
      });
      setTimeout(() => noteEl.focus(), 0);
    } else if (it.note) {
      noteEl = h("div", { class: "note", title: "Sửa ghi chú", onclick: () => ((editingNote = it.id), draw()) }, it.note);
    }
    const btn = (icon, label, fn, act) => setIcon(h("button", { class: "ib", title: label, "aria-label": label, onclick: fn, dataset: { act } }), icon);
    const card = h(
      "div",
      { class: `item${orphan ? " orphan" : ""}`, dataset: { id: it.id } },
      content,
      orphan ? h("div", { class: "warn" }, "Không tìm thấy trên trang (nội dung đã đổi?)") : null,
      noteEl,
      it.tags?.length || editingNote === `tags:${it.id}` ? tagEditor(it.tags ?? [], (tags) => o.update(it.id, { tags })) : null,
      h(
        "div",
        { class: "acts" },
        ...colorDots(it.color, (c) => o.update(it.id, { color: c })),
        h("span", { class: "grow" }),
        btn(ICON.jump, "Đến vị trí", () => o.jump(it), "jump"),
        btn(ICON.note, "Ghi chú", () => ((editingNote = it.id), draw()), "note"),
        btn(ICON.tag, "Tag", () => ((editingNote = `tags:${it.id}`), draw()), "tag"),
        btn(ICON.copy, "Sao chép", () => o.copyText(it.kind === "image" ? it.image?.src ?? "" : it.text), "copy"),
        ...(o.extra?.() ?? []).map((x) => btn(x.icon, x.label, () => o.onExtra(x, it), x.act)),
        btn(ICON.trash, "Xoá", async () => {
          await o.remove(it.id);
          await refresh();
        }, "delete"),
      ),
    );
    card.style.setProperty("--c", it.color || "#ffe066");
    return card;
  }

  function visibleItems() {
    const q = filter.q.trim().toLowerCase();
    return items.filter(
      (it) =>
        (!filter.colors.size || filter.colors.has(it.color)) &&
        (!q || `${it.text} ${it.note ?? ""} ${(it.tags ?? []).join(" ")}`.toLowerCase().includes(q)),
    );
  }

  function draw() {
    if (!panel || !open) return;
    const active = ui.root.activeElement;
    countEl.textContent = `(${items.length})`;
    if (active && body.contains(active) && active.matches("textarea[data-field='note']")) return; // typing a note
    // don't steal focus from an input being typed in (page note, filters, tag input)
    if (active && active.matches("textarea[data-field='page-note'], input") && body.contains(active)) {
      countEl.textContent = `(${items.length})`;
      return drawList();
    }
    countEl.textContent = `(${items.length})`;
    const search = h("input", {
      type: "search",
      placeholder: "Tìm trong highlight…",
      value: filter.q,
      "aria-label": "Tìm",
      oninput: (e) => {
        filter.q = e.target.value;
        drawList();
      },
    });
    const colors = [...new Set(items.map((i) => i.color))];
    const dots = colors.map((c) =>
      h("button", {
        class: `dot${filter.colors.has(c) ? " on" : ""}`,
        style: { background: c },
        title: `Lọc màu ${c}`,
        "aria-label": `Lọc màu ${c}`,
        "aria-pressed": String(filter.colors.has(c)),
        onclick: () => {
          filter.colors.has(c) ? filter.colors.delete(c) : filter.colors.add(c);
          draw();
        },
      }),
    );
    body.replaceChildren(pageCard(), h("div", { class: "filters" }, ...dots, search), h("div", { class: "list" }));
    drawList();
  }

  function drawList() {
    const list = body.querySelector(".list");
    if (!list) return;
    const vis = visibleItems();
    list.replaceChildren(
      ...(vis.length
        ? vis.map(itemCard)
        : [h("div", { class: "empty" }, items.length ? "Không có highlight khớp bộ lọc." : "Chưa có highlight. Bôi đen văn bản để tô (Alt+A tô nhanh, Alt+S chọn màu).")]),
    );
  }

  async function doExport(how) {
    const fmt = fmtSel.value;
    const w = o.where();
    const groups = groupByPage(visibleItems(), page ? [page] : [{ key: w.key, url: w.url, title: document.title }]);
    const text = exportAs(fmt, groups, { notes: o.settings().exportNotes, title: page?.title || document.title });
    if (how === "copy") return o.copyText(text);
    const f = FORMATS[fmt];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: `${f.mime};charset=utf-8` }));
    a.download = `${(page?.title || document.title || "highlight").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80).trim() || "highlight"}.${f.ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  return {
    toggle,
    refresh: () => refresh().catch(() => {}),
    refreshStatus: () => refreshStatus().catch(() => {}),
    contains: (n) => !!ui && ui.contains(n),
    get isOpen() {
      return open;
    },
    destroy() {
      if (open) {
        open = false;
        side();
      }
      ui?.remove();
      ui = null;
    },
  };
}
