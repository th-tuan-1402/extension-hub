// Tiny safe DOM builder for module UIs (popup cards, menu, options).
// Strings become text nodes — never parsed as HTML.
//   h("div", { class: "row", onclick: fn, dataset: { x: 1 } }, "text", child)
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") {
      el.addEventListener(k.slice(2), v);
      // remembered so a satellite can turn a click into an action of its view-tree (viewtree.js › fromNode)
      (el.__lhOn ??= {})[k.slice(2)] = v;
    }
    else if (k in el && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}
