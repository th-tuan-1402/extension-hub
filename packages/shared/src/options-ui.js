// Reusable form rows for options pages (hub and satellites; modules get them as api.ui).
import { h } from "./dom.js";

export const ui = {
  card: (title, ...rows) => h("div", { class: "card" }, title ? h("h2", {}, title) : null, ...rows),
  row: (label, hint, control) =>
    h("div", { class: "row" }, h("div", { class: "row-text" }, h("span", { class: "label" }, label), hint ? h("p", { class: "hint" }, hint) : null), control),
  switch: (checked, onchange) => h("input", { class: "switch", type: "checkbox", checked, onchange: (e) => onchange(e.target.checked) }),
  select: (value, options, onchange) =>
    h("select", { onchange: (e) => onchange(e.target.value) }, ...options.map(([v, l]) => h("option", { value: v, selected: v === value }, l))),
  text: (value, onchange, attrs = {}) => h("input", { type: "text", value: value ?? "", onchange: (e) => onchange(e.target.value), ...attrs }),
};
