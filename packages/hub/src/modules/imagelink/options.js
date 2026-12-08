// Options page "Ảnh → link": the sources in the order they are tried (drag to reorder, or ↑ ↓) — Base64 by
// default; "Thêm nguồn": pick a type → fill its fields → Kiểm tra → Lưu (key-based types any number of
// times, one per key). What goes to the clipboard; recent uploads.
import { TYPES, addable, newSource, missing } from "./providers.js";
import { importSxcu } from "./custom.js";

const CSS = `
.il-list { display: grid; gap: 8px; margin-top: 6px; }
.il-p { border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; background: var(--bg); }
.il-p.dragging { opacity: .45; }
.il-p.drop-before { box-shadow: 0 -3px 0 var(--accent); }
.il-p.drop-after { box-shadow: 0 3px 0 var(--accent); }
.il-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.il-grip { cursor: grab; color: var(--muted); font-size: 18px; line-height: 1; padding: 0 2px; user-select: none; }
.il-n { min-width: 22px; height: 22px; border-radius: 50%; background: var(--chip); display: grid; place-items: center; font-size: 12px; }
.il-name { font-weight: 600; }
.il-type { font-size: 12px; color: var(--muted); }
.il-state { font-size: 12px; padding: 1px 8px; border-radius: 10px; background: var(--chip); }
.il-state.ok { color: #15803d; }
.il-state.warn { color: #b45309; }
.il-sp { flex: 1; }
.il-p > .hint, .il-out, .il-sum { margin: 4px 0 0 52px; }
.il-sum { font-size: 12px; color: var(--muted); }
.il-form { border: 1px dashed var(--accent); border-radius: 10px; padding: 10px 12px; margin-top: 10px; }
.il-cfg { display: grid; grid-template-columns: max-content 1fr; gap: 6px 12px; align-items: center; margin: 8px 0 2px; font-size: 13px; }
.il-cfg input[type=text], .il-cfg input[type=password], .il-cfg input[type=url] { width: 100%; box-sizing: border-box; padding: 6px 8px;
  border: 1px solid var(--line); border-radius: 6px; background: var(--bg); color: inherit; font: inherit; }
.il-cfg .hint { grid-column: 2; margin: -2px 0 2px; }
.il-cfg textarea { width: 100%; box-sizing: border-box; min-height: 64px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px;
  background: var(--bg); color: inherit; font: 12px/1.45 ui-monospace, Consolas, monospace; resize: vertical; }
.il-vars { font: 12px/1.5 ui-monospace, Consolas, monospace; color: var(--muted); margin: 4px 0; }
.il-import { display: grid; gap: 6px; margin: 6px 0; }
.il-adv { margin-top: 4px; font-size: 13px; }
.il-adv summary { cursor: pointer; color: var(--muted); }
.il-acts { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; flex-wrap: wrap; }
.il-add { display: flex; gap: 8px; align-items: center; margin-top: 10px; flex-wrap: wrap; }
.il-out { font-size: 12px; word-break: break-all; }
.il-out.err { color: var(--accent); }
.il-hist { width: 100%; border-collapse: collapse; font-size: 13px; }
.il-hist td { padding: 4px 6px; border-top: 1px solid var(--line); vertical-align: middle; }
.il-hist td.u { word-break: break-all; }
.il-hist img { width: 40px; height: 40px; object-fit: cover; border-radius: 4px; display: block; }
`;

const persist = (list) => list.map(({ skip, saved, ...x }) => x); // status() adds skip / saved

export default {
  title: "Ảnh → link",
  group: "page",
  order: 40,
  enableHint: "Kéo ảnh (file, ảnh chụp màn hình, ảnh trên trang web) thả vào chú heo → link nằm sẵn trong clipboard. Mặc định là Base64, không cần cài đặt; thêm nguồn upload ở dưới khi cần link ngắn.",
  async render(el, api) {
    const { h, ui } = api;
    el.append(h("style", {}, CSS));
    let s = await api.getSettings();
    let st = await api.call("status");
    let editing = null; // { src, isNew } — the form being filled
    let dragId = null;

    const list = h("div", { class: "il-list", dataset: { il: "sources" } });
    const addBox = h("div", { dataset: { il: "add" } });

    async function refresh() {
      s = await api.getSettings();
      st = await api.call("status");
      draw();
    }
    async function saveSources(next) {
      await api.save({ sources: persist(next) });
      await refresh();
    }
    function move(id, to) {
      const order = st.sources.filter((x) => x.id !== id);
      order.splice(Math.max(0, Math.min(order.length, to)), 0, st.sources.find((x) => x.id === id));
      return saveSources(order);
    }

    // ---------- the form: add / edit one source ----------
    function form({ src, isNew }) {
      const T = TYPES[src.type];
      const draft = { ...src };
      const typed = {}; // secrets typed in this form (saved on Lưu)
      const saved = st.sources.find((x) => x.id === src.id)?.saved ?? {};
      const out = h("div", { class: "il-out" });
      const body = h("div");

      const control = (f) => {
        if (f.type === "select") return ui.select(String(draft[f.key] ?? ""), f.options, (v) => ((draft[f.key] = v), drawFields()));
        if (f.type === "textarea")
          return h("textarea", { dataset: { il: `f-${f.key}` }, spellcheck: false, rows: Math.min(8, Math.max(2, String(draft[f.key] ?? "").split("\n").length + 1)), oninput: (e) => (draft[f.key] = e.target.value) }, draft[f.key] ?? "");
        if (f.type === "secret")
          return h("input", {
            type: "password",
            autocomplete: "off",
            placeholder: saved[f.key] ? "đã lưu — nhập để thay" : f.required ? "bắt buộc" : "tuỳ chọn",
            value: typed[f.key] ?? "",
            dataset: { il: `f-${f.key}` },
            oninput: (e) => (typed[f.key] = e.target.value.trim()),
          });
        return h("input", {
          type: f.type === "number" ? "number" : f.type === "url" ? "url" : "text",
          value: draft[f.key] ?? "",
          dataset: { il: `f-${f.key}` },
          style: f.type === "number" ? { width: "100px" } : undefined,
          oninput: (e) => (draft[f.key] = f.type === "number" ? Number(e.target.value) || 0 : e.target.value.trim()),
        });
      };
      const fieldRows = (fs) =>
        fs
          .filter((f) => !f.when || f.when(draft))
          .flatMap((f) => [h("label", {}, f.label), control(f), f.hint ? h("p", { class: "hint" }, f.hint, f.key === "key" && T.keyUrl ? [" ", h("a", { href: T.keyUrl, target: "_blank", rel: "noopener" }, "Mở trang lấy key")] : null) : null]);
      function drawFields() {
        const adv = T.fields.filter((f) => f.advanced);
        body.replaceChildren(
          h("div", { class: "il-cfg" }, h("label", {}, "Tên"), h("input", { type: "text", value: draft.name ?? "", dataset: { il: "f-name" }, oninput: (e) => (draft.name = e.target.value.trim()) }), ...fieldRows(T.fields.filter((f) => !f.advanced))),
          adv.length ? h("details", { class: "il-adv" }, h("summary", {}, "Nâng cao"), h("div", { class: "il-cfg" }, ...fieldRows(adv))) : null,
        );
      }
      drawFields();

      const testBtn = h(
        "button",
        {
          class: "btn",
          dataset: { il: "form-test" },
          onclick: async () => {
            testBtn.disabled = true;
            out.className = "il-out";
            out.textContent = "Đang thử…";
            try {
              const r = await api.call("test", { draft, secret: typed });
              out.textContent = `Được: ${r.url}`;
            } catch (e) {
              out.className = "il-out err";
              out.textContent = `Lỗi: ${e.message}`;
            } finally {
              testBtn.disabled = false;
            }
          },
        },
        "Kiểm tra",
      );
      const saveBtn = h(
        "button",
        {
          class: "btn primary",
          dataset: { il: "form-save" },
          onclick: async () => {
            const lack = missing(draft, { ...saved, ...typed });
            const issues = [...(lack.length ? [`Thiếu: ${lack.join(", ")}`] : []), ...(T.check?.(draft) ?? [])];
            if (issues.length) {
              out.className = "il-out err";
              out.textContent = issues.join(" · ");
              return;
            }
            const secret = Object.fromEntries(Object.entries(typed).filter(([, v]) => v));
            if (Object.keys(secret).length) {
              const cur = (await api.getSecret())[`src.${draft.id}`] ?? {};
              await api.setSecret({ [`src.${draft.id}`]: { ...cur, ...secret } });
            }
            draft.name ||= T.label;
            const next = isNew ? [...st.sources, draft] : st.sources.map((x) => (x.id === draft.id ? { ...x, ...draft } : x));
            editing = null;
            await saveSources(next);
          },
        },
        isNew ? "Lưu & thêm" : "Lưu",
      );
      return h(
        "div",
        { class: "il-form", dataset: { il: "form", type: src.type } },
        h("div", { class: "il-head" }, h("span", { class: "il-name" }, isNew ? `Thêm nguồn: ${T.label}` : `Sửa: ${src.name}`)),
        h("p", { class: "hint" }, T.hint),
        src.type === "custom" ? sxcuBox(draft, typed, drawFields, out) : null,
        body,
        T.vars ? h("details", { class: "il-adv" }, h("summary", {}, "Biến dùng được"), h("div", { class: "il-vars" }, T.vars)) : null,
        h("div", { class: "il-acts" }, testBtn, h("button", { class: "btn", onclick: () => ((editing = null), draw()) }, "Huỷ"), saveBtn),
        out,
      );
    }

    /** Paste / pick a ShareX .sxcu (Zipline, XBackBone, Chevereto… export one) → the form is filled. */
    function sxcuBox(draft, typed, redraw, out) {
      const ta = h("textarea", { placeholder: '{ "RequestURL": "https://…", "Headers": { … }, "URL": "{json:url}" }', dataset: { il: "sxcu" }, spellcheck: false, rows: 4 });
      const apply = (text) => {
        try {
          const r = importSxcu(text);
          for (const [k, v] of Object.entries(r.cfg)) if (v !== undefined && (k !== "name" || v)) draft[k] = v;
          if (r.token) typed.token = r.token;
          redraw();
          out.className = "il-out";
          out.textContent = ["Đã điền từ file .sxcu.", ...r.notes].join(" ");
        } catch (e) {
          out.className = "il-out err";
          out.textContent = `Không đọc được .sxcu: ${e.message}`;
        }
      };
      const pick = h("input", { type: "file", accept: ".sxcu,.json,application/json", style: { display: "none" }, onchange: async (e) => e.target.files[0] && apply(await e.target.files[0].text()) });
      return h(
        "details",
        { class: "il-adv" },
        h("summary", {}, "Nhập cấu hình ShareX (.sxcu)"),
        h(
          "div",
          { class: "il-import" },
          h("p", { class: "hint" }, "Nhiều máy chủ ảnh tự host xuất sẵn file này (Zipline, XBackBone, Chevereto…). Key / token trong file được tách ra ô Token."),
          ta,
          h("div", { class: "il-acts" }, pick, h("button", { class: "btn", onclick: () => pick.click() }, "Chọn file…"), h("button", { class: "btn", dataset: { il: "sxcu-apply" }, onclick: () => apply(ta.value) }, "Điền vào form")),
        ),
      );
    }

    // ---------- one saved source ----------
    function sourceNode(src, i, all) {
      const T = TYPES[src.type];
      const first = st.chain[0] === src.id;
      const state = src.skip === "Tắt" ? ["", "Tắt"] : src.skip ? ["warn", `${src.skip[0].toUpperCase()}${src.skip.slice(1)} — đang bỏ qua`] : ["ok", first ? "Dùng trước tiên" : "Sẵn sàng"];
      const out = h("div", { class: "il-out" });
      const summary = T.fields
        .filter((f) => !f.advanced && f.type !== "textarea" && (!f.when || f.when(src)))
        .map((f) => (f.type === "secret" ? (src.saved?.[f.key] ? `${f.label}: đã lưu` : f.required ? `${f.label}: chưa có` : null) : f.type === "select" ? `${f.label}: ${f.options.find(([v]) => v === String(src[f.key]))?.[1] ?? src[f.key]}` : `${f.label}: ${src[f.key]}`))
        .filter(Boolean)
        .join(" · ");
      const test = h(
        "button",
        {
          class: "btn",
          onclick: async () => {
            test.disabled = true;
            out.className = "il-out";
            out.textContent = "Đang thử…";
            try {
              out.textContent = `Được: ${(await api.call("test", { id: src.id })).url}`;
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
        { class: "il-p", draggable: "true", dataset: { source: src.id, type: src.type } },
        h(
          "div",
          { class: "il-head" },
          h("span", { class: "il-grip", title: "Kéo để đổi thứ tự", "aria-hidden": "true" }, "⋮⋮"),
          h("span", { class: "il-n" }, String(i + 1)),
          h("span", { class: "il-name" }, src.name),
          src.name !== T.label ? h("span", { class: "il-type" }, T.label) : null,
          h("span", { class: `il-state ${state[0]}`, dataset: { il: "state" } }, state[1]),
          h("span", { class: "il-sp" }),
          h("button", { class: "btn", title: "Lên", "aria-label": `Đưa ${src.name} lên`, disabled: i === 0, onclick: () => move(src.id, i - 1) }, "↑"),
          h("button", { class: "btn", title: "Xuống", "aria-label": `Đưa ${src.name} xuống`, disabled: i === all.length - 1, onclick: () => move(src.id, i + 1) }, "↓"),
          test,
          h("button", { class: "btn", dataset: { il: "edit" }, onclick: () => ((editing = { src, isNew: false }), draw()) }, "Sửa"),
          T.removable
            ? h(
                "button",
                {
                  class: "btn",
                  dataset: { il: "remove" },
                  onclick: async () => {
                    if (!confirm(`Xoá nguồn “${src.name}”? Key / userhash đã lưu của nguồn này cũng bị xoá.`)) return;
                    await api.setSecret({ [`src.${src.id}`]: null });
                    await saveSources(st.sources.filter((x) => x.id !== src.id));
                  },
                },
                "Xoá",
              )
            : null,
          ui.switch(!src.off, (v) => saveSources(st.sources.map((x) => (x.id === src.id ? { ...x, off: !v } : x)))),
        ),
        summary ? h("div", { class: "il-sum" }, summary) : null,
        editing?.src.id === src.id && !editing.isNew ? form(editing) : null,
        out,
      );
      // drag to reorder (fields inside stay usable: only the card itself starts a drag)
      node.addEventListener("dragstart", (e) => {
        if (e.target !== node) return;
        dragId = src.id;
        node.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", src.id);
      });
      node.addEventListener("dragend", () => {
        dragId = null;
        for (const n of list.children) n.classList.remove("dragging", "drop-before", "drop-after");
      });
      node.addEventListener("dragover", (e) => {
        if (!dragId || dragId === src.id) return;
        e.preventDefault();
        const r = node.getBoundingClientRect();
        const after = e.clientY > r.top + r.height / 2;
        node.classList.toggle("drop-after", after);
        node.classList.toggle("drop-before", !after);
      });
      node.addEventListener("dragleave", () => node.classList.remove("drop-before", "drop-after"));
      node.addEventListener("drop", (e) => {
        if (!dragId || dragId === src.id) return;
        e.preventDefault();
        const after = node.classList.contains("drop-after");
        const rest = all.filter((x) => x.id !== dragId);
        const to = rest.findIndex((x) => x.id === src.id) + (after ? 1 : 0);
        const moving = dragId;
        dragId = null;
        move(moving, to);
      });
      for (const c of node.querySelectorAll("input, select, button, a, textarea")) c.setAttribute("draggable", "false");
      return node;
    }

    function drawAdd() {
      if (editing?.isNew) return addBox.replaceChildren(form(editing));
      const types = addable(s);
      if (!types.length) return addBox.replaceChildren();
      const pick = h(
        "select",
        { dataset: { il: "add-type" }, "aria-label": "Loại nguồn" },
        h("option", { value: "" }, "Chọn loại nguồn…"),
        ...types.map((t) => h("option", { value: t }, `${TYPES[t].label}${TYPES[t].multi ? " (thêm được nhiều lần, mỗi lần một key)" : ""}`)),
      );
      addBox.replaceChildren(
        h(
          "div",
          { class: "il-add" },
          pick,
          h(
            "button",
            {
              class: "btn",
              dataset: { il: "add-next" },
              onclick: () => {
                if (!pick.value) return pick.focus();
                editing = { src: newSource(pick.value, s), isNew: true };
                drawAdd();
              },
            },
            "Tiếp",
          ),
        ),
      );
    }

    function draw() {
      list.replaceChildren(...st.sources.map((x, i, all) => sourceNode(x, i, all)));
      drawAdd();
    }
    draw();

    el.append(
      ui.card(
        "Nguồn",
        h("p", { class: "hint" }, "Thả ảnh vào chú heo → thử nguồn số 1, lỗi thì sang nguồn tiếp theo. Kéo thẻ (hoặc bấm ↑ ↓) để đổi thứ tự. Base64 không cần mạng và không công khai; muốn link ngắn thì thêm nguồn upload (Catbox, ImgBB…) rồi đưa lên trên. Nguồn dùng API key thêm được nhiều lần: key này hết lượt thì sang key sau."),
        list,
        addBox,
      ),
      ui.card(
        "Sau khi upload",
        ui.row(
          "Chép vào clipboard dạng",
          "Markdown hợp với GitHub, SilverBullet, Notion; HTML cho trình soạn thảo web.",
          ui.select(s.copyAs, [["url", "Link (https://… hoặc data:…)"], ["markdown", "Markdown ![](…)"], ["html", "HTML <img>"]], (v) => api.save({ copyAs: v })),
        ),
        ui.row("Xoá thông tin ẩn trong ảnh JPEG", "Vị trí GPS, máy chụp, thời gian… bị bỏ trước khi upload (ảnh được nén lại một lần).", ui.switch(s.stripExif !== false, (v) => api.save({ stripExif: v }))),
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
              h("td", { class: "u" }, h("a", { href: r.url, target: "_blank", rel: "noopener" }, r.url), h("div", { class: "hint" }, `${r.sourceName ?? TYPES[r.type]?.label ?? ""} · ${new Date(r.createdAt).toLocaleString("vi-VN")}${r.expiresAt ? ` · tự xoá ${new Date(r.expiresAt).toLocaleString("vi-VN")}` : ""}`)),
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
