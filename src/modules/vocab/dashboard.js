// Notebook "Thống kê" view: stat tiles + small HTML charts (no chart library — MV3 pages can't load CDN
// scripts and the shapes are simple). Numbers come from dash.js; the notebook's filters apply.
//   - one hue for magnitude (--bar), status colours = the user's marking colours, always with text labels
//   - every mark has a hover tooltip ([data-tip]); bars of languages / sites / tags filter the list on click
import { h } from "../../core/dom.js";
import { STATUSES, STATUS_LABEL, LANG_LABEL } from "./model.js";

const fmtN = (n) => n.toLocaleString("vi-VN");
const fmtDay = (t) => new Date(t).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" });
const LEVELS = ["Chưa nhớ", "Mới học", "Nhớ tạm", "Ghi nhớ", "Thành thạo"];
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function tile(label, value, sub, key) {
  return h("div", { class: "tile", dataset: { kpi: key } }, h("div", { class: "t-label" }, label), h("div", { class: "t-value" }, value), sub ? h("div", { class: "t-sub" }, sub) : null);
}

function card(title, note, ...body) {
  return h("section", { class: "dcard" }, h("h2", {}, title), note ? h("p", { class: "dnote" }, note) : null, ...body);
}

/** Vertical columns over time: [{ label, n, tip }] — one series, value labels on the max and the last column. */
function columns(rows, { key, empty }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.some((r) => r.n)) return h("p", { class: "dempty" }, empty);
  const last = rows.length - 1;
  const peak = rows.findIndex((r) => r.n === max);
  return h(
    "div",
    { class: "cols", dataset: { chart: key }, role: "img", "aria-label": rows.map((r) => `${r.label}: ${r.n}`).join("; ") },
    ...rows.map((r, i) =>
      h(
        "div",
        { class: "col", dataset: { tip: r.tip } },
        h("span", { class: "cval" }, r.n && (i === last || i === peak) ? fmtN(r.n) : ""),
        h("div", { class: "cbar", style: `height:${(r.n / max) * 100}%` }),
        h("span", { class: "clab" }, i % Math.ceil(rows.length / 6) === 0 || i === last ? r.label : ""),
      ),
    ),
  );
}

/** Horizontal bars with labels and values: [[key, n]] → rows; click → onPick(key). */
function bars(rows, { key, label = (k) => k, onPick, total, empty }) {
  if (!rows.length) return h("p", { class: "dempty" }, empty);
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return h(
    "div",
    { class: "hbars", dataset: { chart: key } },
    ...rows.map(([k, n]) =>
      h(
        onPick ? "button" : "div",
        { class: "hrow", type: onPick ? "button" : undefined, dataset: { v: k, tip: `${label(k)}: ${fmtN(n)} từ${total ? ` (${pct(n, total)} %)` : ""}${onPick ? " — bấm để lọc danh sách" : ""}` }, onclick: onPick ? () => onPick(k) : undefined },
        h("span", { class: "hlab" }, label(k)),
        h("span", { class: "htrack" }, h("span", { class: "hbar", style: `width:${(n / max) * 100}%` })),
        h("span", { class: "hval" }, fmtN(n)),
      ),
    ),
  );
}

/** One 100 % bar split by status (user colours) + a legend with counts — identity never by colour alone. */
function statusBar(by, total, colors, onPick) {
  if (!total) return h("p", { class: "dempty" }, "Chưa có từ.");
  return h(
    "div",
    { dataset: { chart: "status" } },
    h(
      "div",
      { class: "seg" },
      ...STATUSES.filter((s) => by[s]).map((s) =>
        h("button", { type: "button", class: "segp", style: `flex:${by[s]};background:${colors[s]}`, dataset: { v: s, tip: `${STATUS_LABEL[s]}: ${fmtN(by[s])} từ (${pct(by[s], total)} %) — bấm để lọc` }, onclick: () => onPick(s), "aria-label": `${STATUS_LABEL[s]} ${by[s]}` }),
      ),
    ),
    h(
      "div",
      { class: "legend" },
      ...STATUSES.map((s) => h("span", { class: "lg" }, h("i", { style: `background:${colors[s]}` }), `${STATUS_LABEL[s]} `, h("b", {}, fmtN(by[s])), h("span", { class: "muted" }, ` · ${pct(by[s], total)} %`))),
    ),
  );
}

/**
 * d = dashData(…); opts = { colors, filtered (bool), onFilter(kind, value), onOpenWord(text) }
 */
export function renderDashboard(root, d, { colors = {}, filtered = false, onFilter = () => {}, onOpenWord = () => {}, review = null, onReview = () => {} } = {}) {
  const delta = d.added7 - d.addedPrev7;
  const learnPct = pct(d.byStatus.known, d.total);
  const weekly = d.weekly.map((w) => ({
    label: fmtDay(w.start),
    n: w.n,
    tip: `Tuần từ ${fmtDay(w.start)}: ${fmtN(w.n)} từ — ${STATUSES.map((s) => `${STATUS_LABEL[s]} ${w.byStatus[s]}`).join(", ")}`,
  }));
  const daily = d.daily.map((x) => ({ label: fmtDay(x.start), n: x.n, tip: `${fmtDay(x.start)}: gặp lại ${fmtN(x.n)} lần` }));

  const tip = h("div", { class: "dtip", role: "tooltip", hidden: true });
  const view = h(
    "div",
    { class: "dash" },
    filtered ? h("p", { class: "dnote" }, "Số liệu theo bộ lọc đang chọn ở cột trái.") : null,
    h(
      "div",
      { class: "tiles" },
      tile("Tổng số từ", fmtN(d.total), null, "total"),
      tile("Lưu 7 ngày qua", fmtN(d.added7), `${delta >= 0 ? "▲" : "▼"} ${fmtN(Math.abs(delta))} so với 7 ngày trước`, "added7"),
      tile("Đang học", fmtN(d.byStatus.learning), `Mới: ${fmtN(d.byStatus.new)}`, "learning"),
      tile("Đã thuộc", `${learnPct} %`, `${fmtN(d.byStatus.known)} / ${fmtN(d.total)} từ`, "known"),
      tile("Gặp lại 30 ngày", fmtN(d.seen30), "lượt trang có từ trong sổ", "seen30"),
      review ? tile("Đến hạn ôn", fmtN(review.due), `Ngày mai: ${fmtN(review.dueTomorrow)} · chuỗi ${fmtN(review.streak)} ngày`, "due") : null,
    ),
    h(
      "div",
      { class: "dgrid" },
      card("Từ lưu theo tuần", "12 tuần gần nhất · trạng thái hiện tại trong chú thích khi rê chuột", columns(weekly, { key: "weekly", empty: "Chưa lưu từ nào trong 12 tuần qua." })),
      card("Trạng thái", null, statusBar(d.byStatus, d.total, colors, (s) => onFilter("status", s))),
      review
        ? card(
            "Cấp ghi nhớ",
            "Theo lịch ôn FSRS (độ bền trí nhớ) · cấp 1 gồm cả từ chưa ôn lần nào",
            bars(review.levels.map((n, i) => [String(i + 1), n]), { key: "levels", label: (k) => `${k}. ${LEVELS[k - 1]}`, total: d.total, empty: "—" }),
            h("button", { type: "button", class: "btn small", dataset: { act: "open-review" }, onclick: onReview }, review.due ? `Ôn ${fmtN(review.due)} từ đến hạn` : "Mở trang ôn tập"),
          )
        : null,
      review
        ? card(
            "Lượt ôn mỗi ngày",
            review.accuracy == null ? "30 ngày gần nhất" : `30 ngày gần nhất · nhớ đúng ${Math.round(review.accuracy * 100)} %`,
            columns(
              review.daily.map((x) => ({ label: fmtDay(x.day), n: x.n, tip: `${fmtDay(x.day)}: ${fmtN(x.n)} lượt ôn, nhớ ${fmtN(x.ok)}` })),
              { key: "reviews", empty: "Chưa ôn lượt nào trong 30 ngày qua." },
            ),
          )
        : null,
      card("Gặp lại trên trang", "Số lượt gặp từ trong sổ mỗi ngày, 30 ngày gần nhất", columns(daily, { key: "daily", empty: "Chưa ghi nơi gặp nào trong 30 ngày qua." })),
      card("Ngôn ngữ", null, bars(d.langs, { key: "langs", label: (l) => LANG_LABEL[l] ?? l, total: d.total, onPick: (l) => onFilter("lang", l), empty: "—" })),
      card("Trang web", "Số từ lưu hoặc gặp ở mỗi trang web", bars(d.sites, { key: "sites", onPick: (s) => onFilter("site", s), empty: "Chưa có nguồn." })),
      card("Thẻ", null, bars(d.tags, { key: "tags", label: (t) => `#${t}`, total: d.total, onPick: (t) => onFilter("tag", t), empty: "Chưa gắn thẻ nào." })),
      card(
        "Gặp nhiều nhất",
        "Bấm một từ để mở trong danh sách",
        d.topSeen.length
          ? h(
              "ol",
              { class: "topw", dataset: { chart: "topSeen" } },
              ...d.topSeen.map((w) =>
                h(
                  "li",
                  {},
                  h("button", { type: "button", class: "lnk", lang: w.lang, onclick: () => onOpenWord(w.text) }, w.text),
                  h("span", { class: "muted" }, ` ${LANG_LABEL[w.lang] ?? w.lang} · `),
                  h("span", { class: "dot", style: `background:${colors[w.status]}` }),
                  h("span", { class: "muted" }, STATUS_LABEL[w.status] ?? w.status),
                  h("b", { class: "cnt" }, `${fmtN(w.seen)} lần`),
                ),
              ),
            )
          : h("p", { class: "dempty" }, "Chưa ghi nơi gặp nào."),
      ),
    ),
    tip,
  );

  // one tooltip for every [data-tip] mark (pointer + keyboard focus)
  const show = (el, x, y) => {
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = `${Math.min(innerWidth - r.width - 8, Math.max(8, x + 12))}px`;
    tip.style.top = `${Math.max(8, y - r.height - 10)}px`;
  };
  view.addEventListener("pointermove", (e) => {
    const el = e.target.closest?.("[data-tip]");
    if (el && view.contains(el)) show(el, e.clientX, e.clientY);
    else tip.hidden = true;
  });
  view.addEventListener("pointerleave", () => (tip.hidden = true));
  view.addEventListener("focusin", (e) => {
    const el = e.target.closest?.("[data-tip]");
    if (!el) return;
    const r = el.getBoundingClientRect();
    show(el, r.left, r.top);
  });
  view.addEventListener("focusout", () => (tip.hidden = true));
  root.replaceChildren(view);
}
