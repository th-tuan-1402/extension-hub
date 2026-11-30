// Top-frame panel (shadow DOM) with two tabs:
//  - "Trên trang": notebook words found on this page in every frame — counts, status, jump-to
//    (cycles through the occurrences);
//  - "Từ mới": words suggested by an auto-collection rule for this page — checkboxes, language
//    filter, "Thêm đã chọn" (rule tags + status), "Bỏ qua" (never suggested again), "Quét lại".
import { ownedHost } from "../../../../shared/src/inject.js";
import { h } from "../../core/dom.js";
import { STATUSES, STATUS_LABEL, LANG_LABEL } from "./model.js";

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.p { --bg: #fff; --fg: #1f1f1f; --muted: #6b6b6b; --line: #e6e3dc; --accent: #c8372d; --chip: #f4f2ed; --hover: rgb(0 0 0 / .06);
  position: fixed; top: 12px; right: 12px; bottom: 12px; width: 350px; max-width: calc(100vw - 24px); z-index: 2147483646;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 10px 34px rgb(0 0 0 / .2);
  display: flex; flex-direction: column; font: 13px/1.45 system-ui, "Segoe UI", "Noto Sans JP", sans-serif; text-align: left; }
@media (prefers-color-scheme: dark) {
  .p { --bg: #222; --fg: #ececec; --muted: #a3a3a3; --line: #3a3a3a; --accent: #ef6b5f; --chip: #2d2d2d; --hover: rgb(255 255 255 / .08); }
}
.p[hidden] { display: none; }
header { display: flex; align-items: center; gap: 6px; padding: 8px 10px 0 12px; }
.tabs { display: flex; gap: 2px; margin-right: auto; }
.tab { border: 0; background: none; border-bottom: 2px solid transparent; padding: 6px 8px; font-weight: 600; color: var(--muted); }
.tab[aria-selected="true"] { color: var(--fg); border-bottom-color: var(--accent); }
.count { font-weight: 400; margin-left: 3px; }
button { font: inherit; color: inherit; cursor: pointer; }
.ib { border: 0; background: none; border-radius: 6px; padding: 2px 8px; font-size: 18px; line-height: 1; color: var(--muted); }
.ib:hover { background: var(--hover); }
.link, .btn { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; padding: 2px 10px; font-size: 12px; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn:disabled { opacity: .5; cursor: default; }
.bar { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; padding: 8px 10px; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
.bar .grow { flex: 1; }
.chip { border: 1px solid var(--line); background: none; border-radius: 999px; padding: 0 8px; font-size: 11.5px; line-height: 19px; }
.chip[aria-pressed="true"] { background: var(--fg); color: var(--bg); border-color: var(--fg); }
.list { overflow: auto; flex: 1; padding: 8px 10px 14px; display: flex; flex-direction: column; gap: 8px; }
.row { border: 1px solid var(--line); border-left: 4px solid var(--c, #e0453a); border-radius: 8px; padding: 7px 8px 6px 10px; display: flex; flex-direction: column; gap: 4px; }
.cand { border: 1px solid var(--line); border-radius: 8px; padding: 6px 8px; display: grid; grid-template-columns: auto 1fr; gap: 2px 8px; align-items: baseline; cursor: pointer; }
.cand input { margin: 0; }
.cand .s { grid-column: 2; color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.w { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.t { font-size: 16px; font-weight: 600; }
.r, .lg { color: var(--muted); }
.lg { font-size: 11px; border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; }
.m { font-size: 12.5px; }
.acts { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.st { border: 1px solid var(--line); background: none; border-radius: 999px; padding: 0 8px; font-size: 11.5px; line-height: 19px; }
.st[aria-pressed="true"] { background: var(--fg); color: var(--bg); border-color: var(--fg); }
.n { color: var(--muted); margin-left: auto; font-size: 12px; }
.go { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; padding: 0 8px; font-size: 12px; line-height: 20px; }
.empty { color: var(--muted); text-align: center; padding: 24px 8px; }
`;

/**
 * o = { ctx, colors(), setStatus(id, status), jump(id, n),
 *       candidates() → rows, addCandidates(ids), ignoreCandidates(ids), rescan() }
 */
export function createPanel(o) {
  let host = null;
  let box, list, bar, countEl, newCountEl;
  let open = false;
  let tab = "page";
  const turn = new Map(); // id → next occurrence to jump to
  let cands = [];
  const picked = new Set();
  const langFilter = new Set();

  function build() {
    host = ownedHost("lens-hub-vocab-panel");
    host.setAttribute("data-lh-ui", "");
    host.style.cssText = "all:initial !important;position:fixed !important;top:0 !important;left:0 !important;width:0 !important;height:0 !important;z-index:2147483646 !important;";
    const root = host.attachShadow({ mode: "open" });
    countEl = h("span", { class: "count" });
    newCountEl = h("span", { class: "count" });
    list = h("div", { class: "list" });
    bar = h("div", { class: "bar", hidden: true });
    const tabBtn = (id, label, count) => h("button", { class: "tab", role: "tab", dataset: { tab: id }, onclick: () => show(id) }, label, count);
    box = h(
      "div",
      { class: "p", hidden: true, role: "complementary", "aria-label": "Sổ từ trên trang này" },
      h(
        "header",
        {},
        h("div", { class: "tabs", role: "tablist" }, tabBtn("page", "Trên trang", countEl), tabBtn("new", "Từ mới", newCountEl)),
        h("button", { class: "link", title: "Mở sổ từ", dataset: { act: "notebook" }, onclick: () => o.ctx.call("openNotebook") }, "Sổ từ"),
        h("button", { class: "ib", title: "Đóng (Esc)", "aria-label": "Đóng", dataset: { act: "close" }, onclick: () => toggle(false) }, "×"),
      ),
      bar,
      list,
    );
    root.append(h("style", {}, CSS), box);
    box.addEventListener("keydown", (e) => e.key === "Escape" && toggle(false));
  }

  function attach() {
    if (!host) build();
    if (!host.isConnected) (document.documentElement || document.body).append(host);
  }

  // ---------- tab "Trên trang" ----------

  function renderPage(rows) {
    const colors = o.colors();
    rows.sort((a, b) => b.count - a.count || a.item.text.localeCompare(b.item.text));
    countEl.textContent = `(${rows.length})`;
    if (!rows.length) {
      list.replaceChildren(h("div", { class: "empty" }, "Chưa thấy từ nào trong sổ trên trang này."));
      return;
    }
    list.replaceChildren(
      ...rows.map(({ item, count }) =>
        h(
          "div",
          { class: "row", dataset: { id: item.id, status: item.status }, style: `--c:${colors[item.status] ?? "#e0453a"}` },
          h(
            "div",
            { class: "w" },
            h("span", { class: "t", lang: item.lang }, item.text),
            item.reading || item.ipa ? h("span", { class: "r" }, item.reading || item.ipa) : null,
            item.hanviet ? h("span", { class: "r" }, item.hanviet.toUpperCase()) : null,
          ),
          item.meaning ? h("div", { class: "m" }, item.meaning) : null,
          h(
            "div",
            { class: "acts" },
            ...STATUSES.map((st) =>
              h("button", { class: "st", "aria-pressed": String(item.status === st), dataset: { st }, onclick: () => o.setStatus(item.id, st).then(refresh) }, STATUS_LABEL[st]),
            ),
            h("span", { class: "n", title: "Số lần xuất hiện trên trang" }, `×${count}`),
            h(
              "button",
              {
                class: "go",
                title: "Cuộn tới chỗ xuất hiện (bấm tiếp để sang chỗ sau)",
                dataset: { act: "jump" },
                onclick: () => {
                  const n = turn.get(item.id) ?? 0;
                  turn.set(item.id, n + 1);
                  o.jump(item.id, n);
                },
              },
              "Đến",
            ),
          ),
        ),
      ),
    );
  }

  // ---------- tab "Từ mới" ----------

  const visible = () => cands.filter((c) => !langFilter.size || langFilter.has(c.lang));

  function renderNew() {
    newCountEl.textContent = `(${cands.length})`;
    const langs = [...new Set(cands.map((c) => c.lang))];
    for (const l of [...langFilter]) if (!langs.includes(l)) langFilter.delete(l);
    for (const id of [...picked]) if (!cands.some((c) => c.id === id)) picked.delete(id);
    const vis = visible();
    const sel = vis.filter((c) => picked.has(c.id)).map((c) => c.id);
    const act = async (btn, fn) => {
      btn.disabled = true;
      try {
        await fn();
      } finally {
        await refresh();
      }
    };
    bar.replaceChildren(
      ...langs.map((l) =>
        h("button", { class: "chip", "aria-pressed": String(langFilter.has(l)), dataset: { lang: l }, onclick: () => (langFilter.has(l) ? langFilter.delete(l) : langFilter.add(l), renderNew()) }, LANG_LABEL[l] ?? l),
      ),
      h("span", { class: "grow" }),
      h(
        "button",
        {
          class: "btn",
          dataset: { act: "all" },
          disabled: !vis.length,
          onclick: () => {
            const all = vis.every((c) => picked.has(c.id));
            for (const c of vis) all ? picked.delete(c.id) : picked.add(c.id);
            renderNew();
          },
        },
        vis.length && vis.every((c) => picked.has(c.id)) ? "Bỏ chọn" : "Chọn hết",
      ),
      h("button", { class: "btn primary", dataset: { act: "add" }, disabled: !sel.length, title: "Thêm vào sổ từ với thẻ / trạng thái của luật", onclick: (e) => act(e.currentTarget, () => o.addCandidates(sel)) }, `Thêm đã chọn${sel.length ? ` (${sel.length})` : ""}`),
      h("button", { class: "btn", dataset: { act: "ignore" }, disabled: !sel.length, title: "Không gợi ý lại những từ này", onclick: (e) => act(e.currentTarget, () => o.ignoreCandidates(sel)) }, "Bỏ qua"),
      h("button", { class: "btn", dataset: { act: "rescan" }, title: "Quét lại trang", onclick: (e) => act(e.currentTarget, () => o.rescan()) }, "Quét lại"),
    );
    if (!vis.length) {
      list.replaceChildren(h("div", { class: "empty" }, cands.length ? "Không có từ nào của ngôn ngữ đã chọn." : "Không có từ mới — trang này không khớp luật thu thập nào, hoặc mọi từ đã có trong sổ / đã bỏ qua."));
      return;
    }
    list.replaceChildren(
      ...vis.map((c) =>
        h(
          "label",
          { class: "cand", dataset: { id: c.id, item: c.item, lang: c.lang } },
          h("input", {
            type: "checkbox",
            checked: picked.has(c.id),
            onchange: (e) => {
              e.target.checked ? picked.add(c.id) : picked.delete(c.id);
              renderNew();
            },
          }),
          h(
            "span",
            { class: "w" },
            h("span", { class: "t", lang: c.lang }, c.text),
            c.reading ? h("span", { class: "r" }, c.reading) : null,
            h("span", { class: "lg" }, LANG_LABEL[c.lang] ?? c.lang),
            c.count > 1 ? h("span", { class: "r" }, `×${c.count}`) : null,
          ),
          c.sentence ? h("span", { class: "s", title: c.sentence }, c.sentence) : null,
        ),
      ),
    );
  }

  // ---------- shared ----------

  async function refresh() {
    if (!open) return;
    try {
      const [rows, cs] = await Promise.all([o.ctx.call("tabHits"), o.candidates().catch(() => [])]);
      cands = cs ?? [];
      newCountEl.textContent = `(${cands.length})`;
      countEl.textContent = `(${rows.length})`;
      if (tab === "page") renderPage(rows);
      else renderNew();
    } catch (e) {
      list.replaceChildren(h("div", { class: "empty" }, `Lỗi: ${e?.message ?? e}`));
    }
  }

  function show(id) {
    tab = id === "new" ? "new" : "page";
    for (const b of box.querySelectorAll(".tab")) b.setAttribute("aria-selected", String(b.dataset.tab === tab));
    bar.hidden = tab !== "new";
    refresh();
  }

  let refreshTimer = 0;
  function toggle(force, which) {
    open = force ?? !open;
    attach();
    box.hidden = !open;
    if (open) show(which ?? tab);
    return open;
  }

  return {
    toggle,
    refresh() {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refresh, 150);
    },
    isOpen: () => open,
    contains: (n) => !!host && (n === host || host.shadowRoot.contains(n)),
    destroy() {
      open = false;
      host?.remove();
      host = null;
    },
  };
}
