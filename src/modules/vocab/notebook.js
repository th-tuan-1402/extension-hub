// Notebook page (extension page modules/vocab/notebook.html, bundled by build.mjs):
// search, filter (language / status / site / date), sort, edit status / note / tags / meaning,
// sightings (pages + sentences), delete, export CSV (Anki) / JSON, send to Anki.
import { call } from "../../core/rpc.js";
import { h } from "../../core/dom.js";
import meta from "./meta.js";
import { ITEMS, SIGHTINGS, STATUSES, STATUS_LABEL, LANG_LABEL, applyFilter, statsOf, toCsv, toJson } from "./model.js";
import { siteOf } from "./url.js";

const $ = (id) => document.getElementById(id);
const store = (m, p) => call("store", m, p);

let settings = { ...meta.defaults };
let items = [];
let sightings = new Map(); // itemId → sightings
let stats = {};
let shown = [];
const f = { q: "", langs: new Set(), statuses: new Set(), tags: new Set(), rules: new Set(), sites: new Set(), from: 0, to: 0, sort: "recent" };

function toast(text) {
  $("toast").textContent = text;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").textContent = ""), 2400);
}

async function load() {
  const s = await chrome.storage.sync.get("m:vocab");
  settings = { ...meta.defaults, ...s["m:vocab"] };
  const [its, sis] = await Promise.all([store("list", { collection: ITEMS }), store("list", { collection: SIGHTINGS })]);
  items = its;
  sightings = new Map();
  for (const x of sis) (sightings.get(x.key) ?? sightings.set(x.key, []).get(x.key)).push(x);
  for (const list of sightings.values()) list.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  stats = statsOf(sis);
  $("anki").hidden = !settings.ankiEnabled;
  render();
}

// ---------- filters ----------

function toggleSet(set, v) {
  set.has(v) ? set.delete(v) : set.add(v);
  render();
}

function drawFilters() {
  const count = (fn) => items.filter(fn).length;
  const opt = (label, set, v, n) =>
    h("button", { class: "opt", "aria-pressed": String(set.has(v)), dataset: { v }, onclick: () => toggleSet(set, v) }, label, n != null ? h("span", { class: "muted" }, ` ${n}`) : null);
  const langs = [...new Set(items.map((i) => i.lang))].sort();
  const sites = new Map();
  for (const it of items) {
    const all = new Set([siteOf(it.url ?? ""), ...(stats[it.id]?.sites ?? [])].filter(Boolean));
    for (const s of all) sites.set(s, (sites.get(s) ?? 0) + 1);
  }
  const tagN = new Map();
  for (const it of items) for (const t of it.tags ?? []) tagN.set(t, (tagN.get(t) ?? 0) + 1);
  const ruleN = new Map();
  for (const it of items) for (const r of it.rules ?? []) ruleN.set(r, (ruleN.get(r) ?? 0) + 1);
  const ruleName = (id) => (settings.rules ?? []).find((r) => r.id === id)?.name ?? `(luật đã xoá: ${id})`;
  const day = (key, end) =>
    h("input", {
      type: "date",
      "aria-label": end ? "Đến ngày" : "Từ ngày",
      value: f[key] ? new Date(f[key] - (end ? 864e5 - 1 : 0)).toISOString().slice(0, 10) : "",
      onchange: (e) => {
        const v = e.target.value ? new Date(e.target.value + "T00:00:00").getTime() : 0;
        f[key] = v && end ? v + 864e5 - 1 : v;
        render();
      },
    });
  $("filters").replaceChildren(
    h("h3", {}, "Trạng thái"),
    h("div", { class: "opts", dataset: { f: "status" } }, ...STATUSES.map((st) => opt(STATUS_LABEL[st], f.statuses, st, count((i) => i.status === st)))),
    h("h3", {}, "Ngôn ngữ"),
    h("div", { class: "opts", dataset: { f: "lang" } }, ...langs.map((l) => opt(LANG_LABEL[l] ?? l, f.langs, l, count((i) => i.lang === l)))),
    tagN.size ? h("h3", {}, "Thẻ") : null,
    tagN.size ? h("div", { class: "opts", dataset: { f: "tag" } }, ...[...tagN].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t, k]) => opt(`#${t}`, f.tags, t, k))) : null,
    ruleN.size ? h("h3", {}, "Nguồn: luật thu thập") : null,
    ruleN.size ? h("div", { class: "opts", dataset: { f: "rule" } }, ...[...ruleN].map(([r, k]) => opt(`luật ${ruleName(r)}`, f.rules, r, k))) : null,
    sites.size ? h("h3", {}, "Trang web") : null,
    sites.size
      ? h("div", { class: "opts", dataset: { f: "site" } }, ...[...sites].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([s, n]) => opt(s, f.sites, s, n)))
      : null,
    h("h3", {}, "Ngày lưu"),
    h("div", { class: "dates" }, day("from", false), day("to", true)),
    h("h3", {}, "Sắp xếp"),
    h(
      "select",
      { id: "sort", "aria-label": "Sắp xếp", onchange: (e) => ((f.sort = e.target.value), render()) },
      ...[
        ["recent", "Mới lưu trước"],
        ["oldest", "Cũ trước"],
        ["alpha", "A → Z"],
        ["seen", "Gặp nhiều nhất"],
        ["lastSeen", "Gặp gần đây"],
      ].map(([v, l]) => h("option", { value: v, selected: f.sort === v }, l)),
    ),
  );
}

// ---------- list ----------

/** Only web / file links are clickable (records can come from sync / import). */
const safeUrl = (u) => (/^(https?|file):/i.test(u ?? "") ? u : null);
const fmtDate = (t) => (t ? new Date(t).toLocaleDateString("vi-VN") : "");

async function update(id, patch) {
  try {
    const r = await call("vocab", "update", { id, patch });
    const i = items.findIndex((x) => x.id === id);
    if (i >= 0) items[i] = r;
    toast("Đã lưu");
  } catch (e) {
    toast(`Lỗi: ${e?.message ?? e}`);
  }
}

function itemNode(it) {
  const st = stats[it.id];
  const sis = sightings.get(it.id) ?? [];
  const field = (label, key, multi) =>
    [
      h("label", {}, label),
      multi
        ? h("textarea", { dataset: { field: key }, onchange: (e) => update(it.id, { [key]: e.target.value }) }, it[key] ?? "")
        : h("input", { type: "text", value: key === "tags" ? (it.tags ?? []).join(", ") : it[key] ?? "", dataset: { field: key }, onchange: (e) => update(it.id, { [key]: e.target.value }).then(() => key === "tags" && render()) }),
    ];
  return h(
    "article",
    { class: "item", dataset: { id: it.id, status: it.status }, style: `--c:${settings.colors?.[it.status] ?? "#ccc"}` },
    h(
      "div",
      { class: "head" },
      h("span", { class: "word", lang: it.lang }, it.text),
      it.reading || it.ipa ? h("span", { class: "reading" }, it.reading || it.ipa) : null,
      it.hanviet ? h("span", { class: "hv" }, it.hanviet.toUpperCase()) : null,
      h("span", { class: "lang" }, LANG_LABEL[it.lang] ?? it.lang),
      it.kind === "phrase" ? h("span", { class: "lang" }, "cụm từ") : null,
      h(
        "div",
        { class: "row-acts" },
        h(
          "select",
          { "aria-label": "Trạng thái", dataset: { field: "status" }, onchange: (e) => update(it.id, { status: e.target.value }).then(render) },
          ...STATUSES.map((s) => h("option", { value: s, selected: it.status === s }, STATUS_LABEL[s])),
        ),
        h(
          "button",
          {
            class: "x",
            title: "Xoá khỏi sổ từ",
            dataset: { act: "delete" },
            onclick: async () => {
              if (!confirm(`Xoá “${it.text}” khỏi sổ từ?`)) return;
              await call("vocab", "remove", { id: it.id });
              items = items.filter((x) => x.id !== it.id);
              render();
            },
          },
          "×",
        ),
      ),
    ),
    it.meaning ? h("div", { class: "meaning" }, it.meaning) : null,
    h(
      "div",
      { class: "meta" },
      h("span", {}, `Lưu ${fmtDate(it.firstSeen ?? it.createdAt)}`),
      st ? h("span", {}, `gặp ${st.seenCount} lần · ${st.pages} trang · gần nhất ${fmtDate(st.lastSeen)}`) : null,
      (it.tags ?? []).length ? h("span", {}, (it.tags ?? []).map((t) => `#${t}`).join(" ")) : null,
      it.forms?.length ? h("span", {}, `dạng: ${it.forms.join(", ")}`) : null,
    ),
    h(
      "details",
      { class: "more" },
      h("summary", {}, `Sửa · nơi gặp (${sis.length})`),
      h("div", { class: "edit" }, ...field("Nghĩa", "meaning"), ...field("Cách đọc", it.lang === "en" ? "ipa" : "reading"), ...field("Tag", "tags"), ...field("Ghi chú", "note", true)),
      ...sis.map((s) =>
        h(
          "div",
          { class: "sight" },
          s.sentence ? h("div", { class: "sent" }, s.sentence) : null,
          h(
            "div",
            { class: "src" },
            h("a", { href: safeUrl(s.url), target: "_blank", rel: "noopener" }, s.title || s.url),
            ` · ${s.site ?? ""} · ${fmtDate(s.at)}${s.count > 1 ? ` · ${s.count} lần` : ""}`,
          ),
        ),
      ),
      !sis.length && it.sentence
        ? h("div", { class: "sight" }, h("div", { class: "sent" }, it.sentence), it.url ? h("div", { class: "src" }, h("a", { href: safeUrl(it.url), target: "_blank", rel: "noopener" }, it.url)) : null)
        : null,
    ),
  );
}

function render() {
  f.q = $("q").value;
  shown = applyFilter(items, f, stats);
  drawFilters();
  $("count").textContent = `${shown.length} / ${items.length} từ`;
  $("list").replaceChildren(...(shown.length ? shown.map(itemNode) : [h("div", { class: "empty" }, items.length ? "Không có từ nào khớp bộ lọc." : "Sổ từ trống — tra một từ rồi bấm “＋ Lưu” trong popup.")]));
}

// ---------- export / Anki ----------

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const stamp = () => new Date().toISOString().slice(0, 10);
const sightingsOf = (id) => sightings.get(id) ?? [];

$("csv").addEventListener("click", () => {
  download(`so-tu-${stamp()}.csv`, toCsv(shown, sightingsOf), "text/csv;charset=utf-8");
  toast(`Đã xuất ${shown.length} từ (CSV)`);
});
$("json").addEventListener("click", () => {
  download(`so-tu-${stamp()}.json`, toJson(shown, sightingsOf), "application/json");
  toast(`Đã xuất ${shown.length} từ (JSON)`);
});
$("anki").addEventListener("click", async () => {
  toast("Đang gửi sang Anki…");
  try {
    const r = await call("vocab", "ankiSend", { ids: shown.map((i) => i.id) });
    toast(`Anki: thêm ${r.added} thẻ${r.skipped ? `, bỏ qua ${r.skipped} (đã có / lỗi)` : ""}`);
  } catch (e) {
    toast(`Lỗi: ${e?.message ?? e}`);
  }
});

let qTimer = 0;
$("q").addEventListener("input", () => {
  clearTimeout(qTimer);
  qTimer = setTimeout(render, 150);
});

const hashQ = new URLSearchParams(location.hash.slice(1)).get("q");
if (hashQ) $("q").value = hashQ;

// live updates (other tabs / devices)
let reloadTimer = 0;
chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.hub === "event" && msg.type === "store:changed" && [ITEMS, SIGHTINGS, null, undefined].includes(msg.payload?.collection)) {
    if (document.activeElement?.matches?.("input[type=text],textarea")) return; // don't wipe an edit in progress
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => load().catch(() => {}), 300);
  }
  return false;
});

load().catch((e) => toast(`Lỗi: ${e?.message ?? e}`));
