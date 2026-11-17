// Options page "Ảnh → link": providers in the order they are tried (drag to reorder, or ↑ ↓), each with
// its switch, settings and a "Kiểm tra" button; what goes to the clipboard; recent uploads.
import { PROVIDERS, orderOf } from "./providers.js";

const CSS = `
.il-list { display: grid; gap: 8px; margin-top: 6px; }
.il-p { border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; background: var(--bg); }
.il-p.dragging { opacity: .45; }
.il-p.drop-before { box-shadow: 0 -3px 0 var(--accent); }
.il-p.drop-after { box-shadow: 0 3px 0 var(--accent); }
.il-head { display: flex; align-items: center; gap: 8px; }
.il-grip { cursor: grab; color: var(--muted); font-size: 18px; line-height: 1; padding: 0 2px; user-select: none; }
.il-n { min-width: 22px; height: 22px; border-radius: 50%; background: var(--chip); display: grid; place-items: center; font-size: 12px; }
.il-name { font-weight: 600; }
.il-state { font-size: 12px; padding: 1px 8px; border-radius: 10px; background: var(--chip); }
.il-state.ok { color: #15803d; }
.il-state.warn { color: #b45309; }
.il-sp { flex: 1; }
.il-p .hint { margin: 4px 0 0 52px; }
.il-cfg { display: grid; grid-template-columns: max-content 1fr; gap: 6px 12px; align-items: center; margin: 8px 0 2px 52px; font-size: 13px; }
.il-cfg input[type=text], .il-cfg input[type=password], .il-cfg input[type=url] { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: inherit; font: inherit; }
.il-adv { margin: 4px 0 0 52px; font-size: 13px; }
.il-adv summary { cursor: pointer; color: var(--muted); }
.il-adv .il-cfg { margin-left: 0; }
.il-out { margin-left: 52px; font-size: 12px; word-break: break-all; }
.il-out.err { color: var(--accent); }
.il-hist { width: 100%; border-collapse: collapse; font-size: 13px; }
.il-hist td { padding: 4px 6px; border-top: 1px solid var(--line); vertical-align: middle; }
.il-hist td.u { word-break: break-all; }
.il-hist img { width: 40px; height: 40px; object-fit: cover; border-radius: 4px; display: block; }
`;

const EXPIRE = [
  [0, "Không tự xoá"],
  [3600, "1 giờ"],
  [86400, "1 ngày"],
  [7 * 86400, "7 ngày"],
  [30 * 86400, "30 ngày"],
  [180 * 86400, "180 ngày"],
];

export default {
  title: "Ảnh → link",
  group: "page",
  order: 40,
  enableHint: "Kéo ảnh (file, ảnh chụp màn hình, ảnh trên trang web) thả vào chú heo → link nằm sẵn trong clipboard. Không cần cài đặt gì thêm.",
  async render(el, api) {
    const { h, ui } = api;
    el.append(h("style", {}, CSS));
    let s = await api.getSettings();
    let st = await api.call("status").catch(() => ({}));
    const save = async (patch) => {
      await api.save(patch);
      s = { ...s, ...patch };
      st = await api.call("status").catch(() => st);
      drawList();
    };

    // ---------- providers ----------
    const list = h("div", { class: "il-list", dataset: { il: "providers" } });
    let dragId = null;

    function move(id, to) {
      const order = orderOf(s).filter((x) => x !== id);
      order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
      return save({ order });
    }

    function secretInput(key, has, placeholder) {
      return h("input", {
        type: "password",
        autocomplete: "off",
        placeholder: has ? "đã lưu — nhập để thay" : placeholder,
        dataset: { il: key },
        onchange: async (e) => {
          await api.setSecret({ [key]: e.target.value.trim() });
          e.target.value = "";
          st = await api.call("status").catch(() => st);
          drawList();
        },
      });
    }

    function config(id) {
      if (id === "catbox")
        return h(
          "div",
          { class: "il-cfg" },
          h("label", {}, "Lưu ảnh"),
          ui.select(s.catboxMode, [["catbox", "Vĩnh viễn (catbox.moe)"], ["litterbox", "Tạm thời, tự xoá (litterbox)"]], (v) => save({ catboxMode: v })),
          s.catboxMode === "litterbox" ? h("label", {}, "Tự xoá sau") : null,
          s.catboxMode === "litterbox" ? ui.select(s.litterTime, [["1h", "1 giờ"], ["12h", "12 giờ"], ["24h", "24 giờ"], ["72h", "72 giờ"]], (v) => save({ litterTime: v })) : null,
          h("label", { title: "Tài khoản catbox.moe (tuỳ chọn): ảnh vào tài khoản, xoá được trên web catbox" }, "Userhash"),
          secretInput("catboxHash", st.hasCatboxHash, "tuỳ chọn — để xoá ảnh sau này"),
        );
      if (id === "imgbb")
        return h(
          "div",
          { class: "il-cfg" },
          h("label", {}, "API key"),
          h("span", {}, secretInput("imgbbKey", st.hasImgbbKey, "dán key từ api.imgbb.com"), " ", h("a", { href: "https://api.imgbb.com/", target: "_blank", rel: "noopener" }, "Lấy key")),
          h("label", {}, "Tự xoá sau"),
          ui.select(String(s.imgbbExpire ?? 0), EXPIRE.map(([v, l]) => [String(v), l]), (v) => save({ imgbbExpire: Number(v) })),
        );
      return h(
        "div",
        { class: "il-cfg" },
        h("label", {}, "Đổi sang WebP khi lớn hơn"),
        h("span", {}, h("input", { type: "number", min: 0, step: 50, value: s.dataMaxKB, style: { width: "90px" }, onchange: (e) => save({ dataMaxKB: Math.max(0, Number(e.target.value) || 0) }) }), " KB"),
      );
    }

    /** Endpoints (rule: every remote endpoint is configurable) — folded away, the defaults just work. */
    function advanced(id) {
      const rows =
        id === "catbox"
          ? [["Địa chỉ API", "catboxUrl"], ["API litterbox", "litterboxUrl"]]
          : id === "imgbb"
            ? [["Địa chỉ API", "imgbbUrl"]]
            : [];
      if (!rows.length) return null;
      return h(
        "details",
        { class: "il-adv" },
        h("summary", {}, "Nâng cao"),
        h("div", { class: "il-cfg" }, ...rows.flatMap(([label, key]) => [h("label", {}, label), ui.text(s[key], (v) => save({ [key]: v.trim() }), { type: "url" })])),
      );
    }

    function providerNode(id, i, order) {
      const p = PROVIDERS[id];
      const on = !(s.off ?? []).includes(id);
      const ready = p.ready(s, { imgbbKey: st.hasImgbbKey ? "x" : "", catboxHash: st.hasCatboxHash ? "x" : "" });
      const used = (st.chain ?? []).includes(id);
      const state = !on ? ["", "Tắt"] : ready === true ? ["ok", used && st.chain[0] === id ? "Dùng trước tiên" : "Sẵn sàng"] : ["warn", ready === "cần API key" ? "Cần API key — đang bỏ qua" : ready];
      const out = h("div", { class: "il-out" });
      const test = h(
        "button",
        {
          class: "btn",
          onclick: async () => {
            test.disabled = true;
            out.className = "il-out";
            out.textContent = "Đang thử…";
            try {
              const r = await api.call("test", { provider: id });
              out.textContent = `Được: ${r.url}`;
            } catch (e) {
              out.className = "il-out err";
              out.textContent = `Lỗi: ${e.message}`;
            } finally {
              test.disabled = false;
            }
          },
        },
        "Kiểm tra",
      );
      const node = h(
        "div",
        { class: "il-p", draggable: "true", dataset: { provider: id } },
        h(
          "div",
          { class: "il-head" },
          h("span", { class: "il-grip", title: "Kéo để đổi thứ tự", "aria-hidden": "true" }, "⋮⋮"),
          h("span", { class: "il-n" }, String(i + 1)),
          h("span", { class: "il-name" }, p.label),
          h("span", { class: `il-state ${state[0]}`, dataset: { il: "state" } }, state[1]),
          h("span", { class: "il-sp" }),
          h("button", { class: "btn", title: "Lên", "aria-label": `Đưa ${p.label} lên`, disabled: i === 0, onclick: () => move(id, i - 1) }, "↑"),
          h("button", { class: "btn", title: "Xuống", "aria-label": `Đưa ${p.label} xuống`, disabled: i === order.length - 1, onclick: () => move(id, i + 1) }, "↓"),
          test,
          ui.switch(on, (v) => save({ off: v ? (s.off ?? []).filter((x) => x !== id) : [...new Set([...(s.off ?? []), id])] })),
        ),
        h("p", { class: "hint" }, p.hint),
        config(id),
        advanced(id),
        out,
      );
      // drag to reorder (inputs inside stay usable: only the card itself starts a drag)
      node.addEventListener("dragstart", (e) => {
        if (e.target !== node) return;
        dragId = id;
        node.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", id);
      });
      node.addEventListener("dragend", () => {
        dragId = null;
        for (const n of list.children) n.classList.remove("dragging", "drop-before", "drop-after");
      });
      node.addEventListener("dragover", (e) => {
        if (!dragId || dragId === id) return;
        e.preventDefault();
        const r = node.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        node.classList.toggle("drop-after", after);
        node.classList.toggle("drop-before", !after);
      });
      node.addEventListener("dragleave", () => node.classList.remove("drop-before", "drop-after"));
      node.addEventListener("drop", (e) => {
        if (!dragId || dragId === id) return;
        e.preventDefault();
        const after = node.classList.contains("drop-after");
        const rest = order.filter((x) => x !== dragId);
        const to = rest.indexOf(id) + (after ? 1 : 0);
        const moving = dragId;
        dragId = null;
        move(moving, to);
      });
      for (const inp of node.querySelectorAll("input, select, button, a")) inp.setAttribute("draggable", "false");
      return node;
    }

    function drawList() {
      const order = orderOf(s);
      list.replaceChildren(...order.map((id, i) => providerNode(id, i, order)));
    }
    drawList();

    el.append(
      ui.card(
        "Nguồn upload",
        h("p", { class: "hint" }, "Thả ảnh vào chú heo → thử nguồn số 1, lỗi thì sang nguồn tiếp theo. Kéo thẻ (hoặc bấm ↑ ↓) để đổi thứ tự. Nguồn cần API key được bỏ qua cho tới khi bạn nhập key. Catbox và ImgBB là link công khai: đừng thả ảnh có dữ liệu nhạy cảm, khi đó hãy đưa Base64 lên đầu."),
        list,
      ),
      ui.card(
        "Sau khi upload",
        ui.row(
          "Chép vào clipboard dạng",
          "Markdown hợp với GitHub, SilverBullet, Notion; HTML cho trình soạn thảo web.",
          ui.select(s.copyAs, [["url", "Link (https://…)"], ["markdown", "Markdown ![](…)"], ["html", "HTML <img>"]], (v) => save({ copyAs: v })),
        ),
        ui.row("Xoá thông tin ẩn trong ảnh JPEG", "Vị trí GPS, máy chụp, thời gian… bị bỏ trước khi upload (ảnh được nén lại một lần).", ui.switch(s.stripExif !== false, (v) => save({ stripExif: v }))),
      ),
    );

    // ---------- history ----------
    const hist = h("div", { dataset: { il: "history" } });
    async function drawHistory() {
      const rows = await api.call("history").catch(() => []);
      if (!rows.length) return hist.replaceChildren(h("p", { class: "hint" }, "Chưa upload ảnh nào. (Ảnh base64 không lưu ở đây.)"));
      hist.replaceChildren(
        h(
          "table",
          { class: "il-hist" },
          ...rows.slice(0, 20).map((r) =>
            h(
              "tr",
              {},
              h("td", {}, h("img", { src: r.url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" })),
              h("td", { class: "u" }, h("a", { href: r.url, target: "_blank", rel: "noopener" }, r.url), h("div", { class: "hint" }, `${PROVIDERS[r.provider]?.label ?? r.provider} · ${new Date(r.createdAt).toLocaleString("vi-VN")}${r.expiresAt ? ` · tự xoá ${new Date(r.expiresAt).toLocaleString("vi-VN")}` : ""}`)),
              h(
                "td",
                {},
                h("button", { class: "btn", onclick: (e) => navigator.clipboard.writeText(r.url).then(() => (e.target.textContent = "Đã copy")) }, "Copy"),
                " ",
                r.deleteUrl ? h("a", { class: "btn", href: r.deleteUrl, target: "_blank", rel: "noopener" }, "Xoá ảnh") : null,
                " ",
                h("button", { class: "btn", title: "Chỉ xoá khỏi danh sách này", onclick: async () => (await api.call("removeHistory", { id: r.id }), drawHistory()) }, "Bỏ"),
              ),
            ),
          ),
        ),
      );
    }
    el.append(ui.card("Đã upload gần đây", hist));
    drawHistory();
    api.onEvent?.("store:changed", ({ collection } = {}) => collection === "imagelink.history" && drawHistory());
  },
};
