// Library / dashboard page (extension page modules/highlight/library.html, bundled by build.mjs).
// Reads highlight.items + highlight.pages from the store, filters, opens pages, exports, imports.
import { call } from "../../core/rpc.js";
import { h } from "../../core/dom.js";
import meta from "./meta.js";
import { groupByPage, exportAs, fromJson, FORMATS, sortItems } from "./export.js";
import { applyFilter, facets } from "./filter.js";
import { siteOf } from "./url.js";

const ITEMS = "highlight.items";
const PAGES = "highlight.pages";
const $ = (id) => document.getElementById(id);

let settings = { ...meta.defaults };
let groups = [];
let shown = [];
const f = { q: "", colors: new Set(), tags: new Set(), sites: new Set(), from: 0, to: 0, bookmarked: false, hasNote: false, sort: "recent" };

const store = (m, p) => call("store", m, p);

function toast(text) {
  $("toast").textContent = text;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").textContent = ""), 2200);
}

async function load() {
  const s = await chrome.storage.sync.get("m:highlight");
  settings = { ...meta.defaults, ...s["m:highlight"] };
  const [items, pages] = await Promise.all([store("list", { collection: ITEMS }), store("list", { collection: PAGES })]);
  groups = groupByPage(items, pages).filter((g) => g.items.length || g.page.bookmarked || g.page.note || g.page.tags?.length);
  render();
}

// ---------- filters ----------

function toggleSet(set, v) {
  set.has(v) ? set.delete(v) : set.add(v);
  render();
}

function drawFilters() {
  const fc = facets(groups);
  const opt = (label, set, v, n) => h("button", { class: "opt", "aria-pressed": String(set.has(v)), onclick: () => toggleSet(set, v) }, label, n != null ? h("span", { class: "muted" }, ` ${n}`) : null);
  const check = (label, key) =>
    h(
      "label",
      { class: "check" },
      h("input", {
        type: "checkbox",
        checked: f[key],
        onchange: (e) => {
          f[key] = e.target.checked;
          render();
        },
      }),
      label,
    );
  const day = (key, end) =>
    h("input", {
      type: "date",
      "aria-label": end ? "Đến ngày" : "Từ ngày",
      value: f[key] ? new Date(f[key] - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10) : "",
      onchange: (e) => {
        const v = e.target.value ? new Date(`${e.target.value}T${end ? "23:59:59.999" : "00:00:00"}`).getTime() : 0;
        f[key] = v;
        render();
      },
    });
  const parts = [
    h("h3", {}, "Sắp xếp"),
    h(
      "select",
      {
        "aria-label": "Sắp xếp",
        onchange: (e) => {
          f.sort = e.target.value;
          render();
        },
      },
      ...[["recent", "Mới cập nhật"], ["oldest", "Cũ nhất"], ["title", "Tiêu đề"], ["count", "Nhiều highlight"]].map(([v, l]) => h("option", { value: v, selected: f.sort === v }, l)),
    ),
    h("h3", {}, "Hiển thị"),
    check("Chỉ trang đã lưu (bookmark)", "bookmarked"),
    check("Chỉ highlight có ghi chú", "hasNote"),
    fc.colors.length ? h("h3", {}, "Màu") : null,
    h(
      "div",
      { class: "opts" },
      ...fc.colors.map(([c, n]) => h("button", { class: "dot", style: { background: c }, title: `${c} (${n})`, "aria-label": `Màu ${c}`, "aria-pressed": String(f.colors.has(c)), onclick: () => toggleSet(f.colors, c) })),
    ),
    fc.tags.length ? h("h3", {}, "Tag") : null,
    h("div", { class: "opts" }, ...fc.tags.map(([t, n]) => opt(`#${t}`, f.tags, t, n))),
    h("h3", {}, "Trang web"),
    h("div", { class: "opts" }, ...fc.sites.slice(0, 40).map(([s, n]) => opt(s, f.sites, s, n))),
    h("h3", {}, "Thời gian"),
    h("div", { class: "dates" }, day("from", false), day("to", true)),
    h("p", {}, h("button", { class: "btn small", onclick: clearFilters }, "Bỏ lọc")),
  ];
  $("filters").replaceChildren(...parts.filter(Boolean));
}

function clearFilters() {
  Object.assign(f, { q: "", from: 0, to: 0, bookmarked: false, hasNote: false });
  f.colors.clear();
  f.tags.clear();
  f.sites.clear();
  $("q").value = "";
  render();
}

// ---------- list ----------

function highlightText(text, q) {
  if (!q) return [text];
  const out = [];
  const lower = text.toLowerCase();
  let i = 0;
  for (let j = lower.indexOf(q); j >= 0 && out.length < 40; j = lower.indexOf(q, i)) {
    out.push(text.slice(i, j), h("mark", { class: "q" }, text.slice(j, j + q.length)));
    i = j + q.length;
  }
  out.push(text.slice(i));
  return out;
}

const fmtDate = (t) => (t ? new Date(t).toLocaleDateString("vi-VN") : "");

function pageCard({ page, items }) {
  const q = f.q.trim().toLowerCase();
  const url = page.url || page.key;
  const safe = /^(https?|file|ftp):/i.test(url) ? url : null;
  const card = h(
    "article",
    { class: "page", dataset: { key: page.key } },
    h(
      "div",
      { class: "phead" },
      h("h2", {}, safe ? h("a", { href: safe, target: "_blank", rel: "noopener" }, page.title || url) : page.title || url),
      page.bookmarked ? h("span", { title: "Đã lưu" }, "★") : null,
      h("button", { class: "x", title: "Xoá trang và mọi highlight của nó", "aria-label": "Xoá trang", onclick: () => removePage(page, items) }, "🗑"),
    ),
    h(
      "div",
      { class: "pmeta" },
      h("span", {}, page.site || siteOf(url)),
      h("span", {}, `${items.length} highlight`),
      h("span", {}, fmtDate(page.createdAt)),
      ...(page.tags ?? []).map((t) => h("span", { class: "tag" }, `#${t}`)),
    ),
    page.note ? h("div", { class: "pnote" }, highlightText(page.note, q)) : null,
    page.summary?.text ? h("div", { class: "sum" }, h("b", {}, "Tóm tắt AI: "), page.summary.text) : null,
    ...sortItems(items).map((it) => {
      const el = h(
        "div",
        { class: "hl", dataset: { id: it.id } },
        h(
          "div",
          { class: "body" },
          it.kind === "image" ? h("img", { src: it.image?.src ?? "", alt: it.image?.alt ?? "", loading: "lazy" }) : h("div", { class: "text" }, highlightText(it.text ?? "", q)),
          it.note ? h("div", { class: "note" }, "✎ ", highlightText(it.note, q)) : null,
          it.tags?.length ? h("div", { class: "pmeta" }, ...it.tags.map((t) => h("span", { class: "tag" }, `#${t}`))) : null,
          h("div", { class: "date" }, fmtDate(it.createdAt)),
        ),
        h("button", { class: "x", title: "Xoá highlight", "aria-label": "Xoá highlight", onclick: () => store("remove", { collection: ITEMS, id: it.id }) }, "×"),
      );
      el.style.setProperty("--c", it.color || "#ffe066");
      return el;
    }),
  );
  return card;
}

async function removePage(page, items) {
  if (!confirm(`Xoá "${page.title || page.url}" và ${items.length} highlight?`)) return;
  const all = await store("list", { collection: ITEMS, key: page.key });
  for (const it of all) await store("remove", { collection: ITEMS, id: it.id });
  if (page.collection) await store("remove", { collection: PAGES, id: page.id });
  toast("Đã xoá");
}

function render() {
  shown = applyFilter(groups, f);
  drawFilters();
  const n = shown.reduce((a, g) => a + g.items.length, 0);
  $("count").textContent = `${shown.length} trang · ${n} highlight`;
  $("list").replaceChildren(
    ...(shown.length
      ? shown.map(pageCard)
      : [h("div", { class: "empty" }, groups.length ? "Không có kết quả cho bộ lọc này." : "Chưa có highlight nào. Bôi đen văn bản trên một trang web để bắt đầu.")]),
  );
}

// ---------- export / import ----------

function download(name, text, mime) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: `${mime};charset=utf-8` }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function doExport() {
  const fmt = $("fmt").value;
  const text = exportAs(fmt, shown, { notes: settings.exportNotes, title: "Highlight — Lens Hub" });
  const stamp = new Date().toISOString().slice(0, 10);
  download(`highlights-${stamp}.${FORMATS[fmt].ext}`, text, FORMATS[fmt].mime);
  toast(`Đã xuất ${shown.length} trang (${FORMATS[fmt].label})`);
}

async function doImport(file) {
  try {
    const records = fromJson(await file.text());
    const r = await store("merge", { records });
    toast(`Đã nhập: ${r.applied} mục mới/cập nhật, ${r.skipped} bỏ qua`);
    await load();
  } catch (e) {
    toast(`Lỗi nhập: ${e.message}`);
  }
}

// ---------- boot ----------

$("fmt").append(...Object.entries(FORMATS).map(([v, x]) => h("option", { value: v }, x.label)));
$("export").addEventListener("click", doExport);
$("import").addEventListener("change", (e) => e.target.files[0] && doImport(e.target.files[0]));
let qt = 0;
$("q").addEventListener("input", (e) => {
  clearTimeout(qt);
  qt = setTimeout(() => {
    f.q = e.target.value;
    render();
  }, 120);
});
const hashQ = new URLSearchParams(location.hash.slice(1)).get("q");
if (hashQ) $("q").value = f.q = hashQ;

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.hub === "event" && msg.type === "store:changed" && (msg.payload?.collection?.startsWith?.("highlight.") || msg.payload?.collection == null)) {
    clearTimeout(load.t);
    load.t = setTimeout(load, 150);
  }
  return false;
});

load().then(() => ($("fmt").value = settings.exportFormat in FORMATS ? settings.exportFormat : "markdown"));

// a narrow window: the filters fold away, this button opens them (the CSS only looks at it there)
$("filterBtn").addEventListener("click", (e) => e.currentTarget.setAttribute("aria-expanded", String(e.currentTarget.getAttribute("aria-expanded") !== "true")));
