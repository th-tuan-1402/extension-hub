// "Từ trên trang này" — top-frame panel (shadow DOM): notebook words found on this page in every
// frame, with counts, status, jump-to (cycles through the occurrences) and a link to the notebook.
import { h } from "../../core/dom.js";
import { STATUSES, STATUS_LABEL } from "./model.js";

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.p { --bg: #fff; --fg: #1f1f1f; --muted: #6b6b6b; --line: #e6e3dc; --accent: #c8372d; --chip: #f4f2ed; --hover: rgb(0 0 0 / .06);
  position: fixed; top: 12px; right: 12px; bottom: 12px; width: 340px; max-width: calc(100vw - 24px); z-index: 2147483646;
  background: var(--bg); color: var(--fg); border: 1px solid var(--line); border-radius: 12px; box-shadow: 0 10px 34px rgb(0 0 0 / .2);
  display: flex; flex-direction: column; font: 13px/1.45 system-ui, "Segoe UI", "Noto Sans JP", sans-serif; text-align: left; }
@media (prefers-color-scheme: dark) {
  .p { --bg: #222; --fg: #ececec; --muted: #a3a3a3; --line: #3a3a3a; --accent: #ef6b5f; --chip: #2d2d2d; --hover: rgb(255 255 255 / .08); }
}
.p[hidden] { display: none; }
header { display: flex; align-items: center; gap: 6px; padding: 10px 10px 8px 14px; border-bottom: 1px solid var(--line); }
header h2 { margin: 0 auto 0 0; font-size: 15px; font-weight: 600; }
.count { color: var(--muted); font-weight: 400; margin-left: 4px; }
button { font: inherit; color: inherit; cursor: pointer; }
.ib { border: 0; background: none; border-radius: 6px; padding: 2px 8px; font-size: 18px; line-height: 1; color: var(--muted); }
.ib:hover { background: var(--hover); }
.link { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; padding: 2px 10px; font-size: 12px; }
.list { overflow: auto; flex: 1; padding: 8px 10px 14px; display: flex; flex-direction: column; gap: 8px; }
.row { border: 1px solid var(--line); border-left: 4px solid var(--c, #e0453a); border-radius: 8px; padding: 7px 8px 6px 10px; display: flex; flex-direction: column; gap: 4px; }
.w { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.t { font-size: 16px; font-weight: 600; }
.r { color: var(--muted); }
.m { font-size: 12.5px; }
.acts { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.st { border: 1px solid var(--line); background: none; border-radius: 999px; padding: 0 8px; font-size: 11.5px; line-height: 19px; }
.st[aria-pressed="true"] { background: var(--fg); color: var(--bg); border-color: var(--fg); }
.n { color: var(--muted); margin-left: auto; font-size: 12px; }
.go { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; padding: 0 8px; font-size: 12px; line-height: 20px; }
.empty { color: var(--muted); text-align: center; padding: 24px 8px; }
`;

/** o = { ctx, colors(), setStatus(id, status), jump(id, n) } */
export function createPanel(o) {
  let host = null;
  let box, list, countEl;
  let open = false;
  const turn = new Map(); // id → next occurrence to jump to

  function build() {
    host = document.createElement("lens-hub-vocab-panel");
    host.setAttribute("data-lh-ui", "");
    host.style.cssText = "all:initial !important;position:fixed !important;top:0 !important;left:0 !important;width:0 !important;height:0 !important;z-index:2147483646 !important;";
    const root = host.attachShadow({ mode: "open" });
    countEl = h("span", { class: "count" });
    list = h("div", { class: "list" });
    box = h(
      "div",
      { class: "p", hidden: true, role: "complementary", "aria-label": "Từ trên trang này" },
      h(
        "header",
        {},
        h("h2", {}, "Từ trên trang này", countEl),
        h("button", { class: "link", title: "Mở sổ từ", dataset: { act: "notebook" }, onclick: () => o.ctx.call("openNotebook") }, "Sổ từ"),
        h("button", { class: "ib", title: "Đóng (Esc)", "aria-label": "Đóng", dataset: { act: "close" }, onclick: () => toggle(false) }, "×"),
      ),
      list,
    );
    root.append(h("style", {}, CSS), box);
    box.addEventListener("keydown", (e) => e.key === "Escape" && toggle(false));
  }

  function attach() {
    if (!host) build();
    if (!host.isConnected) (document.documentElement || document.body).append(host);
  }

  function render(rows) {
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

  async function refresh() {
    if (!open) return;
    try {
      render(await o.ctx.call("tabHits"));
    } catch (e) {
      list.replaceChildren(h("div", { class: "empty" }, `Lỗi: ${e?.message ?? e}`));
    }
  }

  let refreshTimer = 0;
  function toggle(force) {
    open = force ?? !open;
    attach();
    box.hidden = !open;
    if (open) refresh();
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
