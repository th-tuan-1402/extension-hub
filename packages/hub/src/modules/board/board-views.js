// Views of a board other than the canvas, and tools that plug into the board page (header buttons, inspector parts).
//   VIEWS: [{ id, label, render?(el, ctx) }] — no render = the canvas
//   TOOLS: [{ header?(ctx), inspector?(ctx), boardInspector?(ctx) }]
import { TYPE_LABEL, cardLabel, kindOf, pinRef, refKey } from "./model.js";
import { fileNameOf, toCanvas, toMarkdown } from "./export.js";
import { inFrame } from "./layout.js";

/** Outline: frames as sections (cards whose center lies inside), each card with its strings. */
function renderList(el, { st, h, focus, rectOf }) {
  const frames = st.items.filter((it) => it.pin.kind === "frame");
  const cards = st.items.filter((it) => it.pin.kind !== "frame");
  const used = new Set();
  const lineOf = (it) => {
    const mine = st.links.filter((l) => l.pa === it.pin.id || l.pb === it.pin.id);
    return h(
      "div",
      { class: "li", dataset: { pin: it.pin.id }, onclick: () => focus(it.pin.id) },
      h("div", { class: "k" }, TYPE_LABEL[it.pin.ref ? it.card.type : it.pin.kind] ?? "", it.card.site ? ` · ${it.card.site}` : ""),
      cardLabel(it.card) || it.pin.text || "",
      mine.length
        ? h(
            "ul",
            {},
            ...mine.map((l) => {
              const other = st.byPin.get(l.pa === it.pin.id ? l.pb : l.pa);
              const out = l.pa === it.pin.id;
              const arrow = l.dir ? (out ? "→" : "←") : "—";
              return h("li", {}, `${kindOf(l.kind).label} ${arrow} ${cardLabel(other?.card) || other?.pin.text || ""}${l.label ? ` (${l.label})` : ""}`);
            }),
          )
        : null,
    );
  };
  const sections = frames.map((f) => {
    const fr = rectOf(f.pin);
    const inside = cards.filter((it) => !used.has(it.pin.id) && inFrame(fr, rectOf(it.pin)));
    inside.forEach((it) => used.add(it.pin.id));
    return [h("h2", {}, `▢ ${f.pin.text || "Khung"}`), ...(inside.length ? inside.map(lineOf) : [h("p", { class: "muted" }, "(trống)")])];
  });
  const rest = cards.filter((it) => !used.has(it.pin.id));
  el.replaceChildren(
    h("p", { class: "hint" }, `${cards.length} thẻ · ${st.links.length} sợi chỉ. Bấm một dòng để xem trên bảng.`),
    ...sections.flat(),
    ...(rest.length ? [h("h2", {}, frames.length ? "Ngoài khung" : "Các thẻ"), ...rest.map(lineOf)] : []),
  );
}

/** Timeline: cards by the date of their source (highlight made, word saved, note written), oldest first. */
function renderTimeline(el, { st, h, focus }) {
  const cards = st.items.filter((it) => it.pin.kind !== "frame").map((it) => ({ it, at: it.card.at || it.pin.createdAt || 0 }));
  cards.sort((a, b) => a.at - b.at);
  const fmtDay = new Intl.DateTimeFormat("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" });
  const fmtTime = new Intl.DateTimeFormat("vi-VN", { hour: "2-digit", minute: "2-digit" });
  const out = [h("p", { class: "hint" }, "Theo ngày tạo của nguồn (highlight, từ đã lưu, ảnh chụp, ghi chú). Bấm một dòng để xem trên bảng.")];
  let day = "";
  for (const { it, at } of cards) {
    const d = at ? fmtDay.format(at) : "Không rõ ngày";
    if (d !== day) out.push(h("h2", {}, (day = d)));
    const n = st.links.filter((l) => l.pa === it.pin.id || l.pb === it.pin.id).length;
    out.push(
      h(
        "div",
        { class: "li", dataset: { pin: it.pin.id }, onclick: () => focus(it.pin.id) },
        h("div", { class: "k" }, `${at ? fmtTime.format(at) : ""} · ${TYPE_LABEL[it.pin.ref ? it.card.type : it.pin.kind] ?? ""}${it.card.site ? ` · ${it.card.site}` : ""}${n ? ` · 🧵 ${n}` : ""}`),
        cardLabel(it.card) || it.pin.text || "",
      ),
    );
  }
  el.replaceChildren(...out);
}

// ---------- tools ----------

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Header: export the board (JSON Canvas for Obsidian & co, Markdown outline). */
const exporter = {
  header({ st, h, box, rectOf, toast }) {
    const sel = h(
      "select",
      { "aria-label": "Xuất bảng", dataset: { act: "export" }, title: "Xuất bảng ra tệp", style: { width: "auto" } },
      h("option", { value: "" }, "Xuất…"),
      h("option", { value: "canvas" }, "JSON Canvas (.canvas)"),
      h("option", { value: "md" }, "Markdown (.md)"),
    );
    sel.addEventListener("change", () => {
      const v = sel.value;
      sel.value = "";
      if (!st.board || !v) return;
      if (v === "canvas") download(fileNameOf(st.board.title, "canvas"), JSON.stringify(toCanvas(st.items, st.links, (p) => rectOf(p)), null, 2), "application/json");
      else download(fileNameOf(st.board.title, "md"), toMarkdown(st.board, st.items, st.links, (p) => rectOf(p)), "text/markdown");
      toast("Đã xuất bảng.");
    });
    box.append(sel);
  },
};

/** Inspector of a card: suggestions (same tag / word / board) and "✨ AI gợi ý". */
const suggestions = {
  inspector({ st, bg, it, box, h, bring, toast }) {
    if (it.pin.kind === "frame") return;
    const ref = pinRef(it.pin);
    const list = h("div", { class: "sugs" }, h("p", { class: "muted" }, "…"));
    const onBoard = () => new Map(st.items.map((x) => [refKey(pinRef(x.pin)), x.pin.id]));
    const row = (x) => {
      const k = kindOf(x.kind);
      const there = onBoard().get(x.card.key);
      return h(
        "div",
        { class: "item", style: `--k:${k.color}`, dataset: { sug: x.card.key } },
        h("div", { class: "k" }, h("i"), `${TYPE_LABEL[x.card.type] ?? ""}${there ? " · trên bảng" : ""}`),
        cardLabel(x.card),
        h("div", { class: "why" }, x.why),
        h(
          "div",
          { class: "acts", style: { marginTop: "4px" } },
          h("button", { class: "btn", type: "button", dataset: { act: "tie" }, onclick: async (e) => {
            e.stopPropagation();
            const r = await bg("connect", { a: ref, b: x.card.ref, kind: x.kind }).catch((err) => (toast(err.message), null));
            if (r?.link) toast(r.created ? `Đã nối: ${k.label}.` : "Đã nối từ trước.");
          } }, "🧵 Nối"),
          !there && x.card.type !== "note"
            ? h("button", { class: "btn", type: "button", dataset: { act: "bringSug" }, onclick: async (e) => {
                e.stopPropagation();
                await bring(x.card.ref, it.pin);
                await bg("connect", { a: ref, b: x.card.ref, kind: x.kind }).catch(() => null);
              } }, "＋ Lên bảng & nối")
            : null,
        ),
      );
    };
    const show = (rows, empty) => list.replaceChildren(...(rows.length ? rows.map(row) : [h("p", { class: "muted" }, empty)]));
    const ai = h("button", { class: "btn", type: "button", dataset: { act: "ai" }, title: "Hỏi AI (cấu hình ở Cài đặt › Highlight › AI tóm tắt)" }, "✨ AI gợi ý");
    ai.addEventListener("click", async () => {
      ai.disabled = true;
      ai.textContent = "✨ Đang hỏi AI…";
      try {
        show(await bg("aiSuggest", { ref, boardId: st.board?.id }), "AI không thấy mục nào liên quan.");
      } catch (e) {
        toast(e.message);
      } finally {
        ai.disabled = false;
        ai.textContent = "✨ AI gợi ý";
      }
    });
    box.append(h("h3", {}, "Liên quan khác (gợi ý)"), list, h("div", { class: "acts" }, ai));
    bg("related", { ref, limit: 6 })
      .then((rows) => show(rows, "Chưa thấy gì cùng thẻ, cùng từ hay cùng bảng."))
      .catch(() => show([], "—"));
  },
};

export const VIEWS = [
  { id: "board", label: "Bảng" },
  { id: "list", label: "Danh sách", render: renderList },
  { id: "time", label: "Dòng thời gian", render: renderTimeline },
];

export const TOOLS = [exporter, suggestions];
