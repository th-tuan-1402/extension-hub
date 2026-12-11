// Views of a board other than the canvas, and tools that plug into the board page (header buttons, inspector parts).
//   VIEWS: [{ id, label, render?(el, ctx) }] — no render = the canvas
//   TOOLS: [{ header?(ctx), inspector?(ctx), boardInspector?(ctx) }]
import { TYPE_LABEL, cardLabel, kindOf } from "./model.js";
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

export const VIEWS = [
  { id: "board", label: "Bảng" },
  { id: "list", label: "Danh sách", render: renderList },
];

export const TOOLS = [];
