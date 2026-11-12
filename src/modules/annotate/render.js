// DOM building + CSS of annotated text, shared by the content engine and the options preview.
// Units come from mergeLayers(): plain strings, or { t, a: [ann | null per layer] }.
// One annotation → <ruby> over (or under); two → nested ruby (first over, second under);
// more → a hover tip (CSS pseudo-element: never selected, never copied).
// Everything is built with createElement/textContent — page text is never parsed as HTML.
import { placeAnns } from "./layers.js";

export const WRAP_TAG = "furi-w"; // wraps the annotated copy of one text node (name kept: core lookup + highlight rely on it)
export const BASE_TAG = "furi-b"; // the annotated text under the ruby (colorable on its own)

function ruby(doc, base, ann, layerId, position) {
  const r = doc.createElement("ruby");
  r.className = `fl-r fl-${position}`;
  const rt = doc.createElement("rt");
  rt.className = "fl-rt";
  rt.setAttribute("data-l", layerId);
  rt.textContent = ann.t;
  if (ann.c) rt.style.color = ann.c;
  r.append(base, rt);
  return r;
}

/**
 * @param units  output of mergeLayers()
 * @param cfgs   [{ id, position, label }] — one per layer, same order as unit.a
 */
export function buildFragment(doc, units, cfgs) {
  const frag = doc.createDocumentFragment();
  for (const u of units) {
    if (typeof u === "string") {
      frag.append(u);
      continue;
    }
    const { shown, tip } = placeAnns(u.a, cfgs);
    if (!shown.length) {
      frag.append(u.t);
      continue;
    }
    const base = doc.createElement(BASE_TAG);
    base.textContent = u.t;
    const color = shown.find((s) => s.ann.b)?.ann.b;
    if (color) base.style.color = color;
    if (tip.length) base.setAttribute("data-tip", tip.map((x) => x.ann.t).join(" · "));
    let node = base;
    for (const s of shown) node = ruby(doc, node, s.ann, cfgs[s.i]?.id ?? String(s.i), s.position);
    node.classList.add("fl-u"); // outermost ruby of a unit (hover target)
    if (shown.length > 1) node.classList.add("fl-2");
    frag.append(node);
  }
  return frag;
}

const q = (s) => JSON.stringify(String(s));

/** CSS for the annotated copies. cfgs: [{ id, hoverOnly, unselectable }] of the layers in use. */
export function buildCss(cfgs = []) {
  const w = WRAP_TAG;
  const css = [
    `${w},${BASE_TAG}{all:unset}`, // inline, immune to page rules like `* {display:block}`
    `${w} ruby.fl-r{ruby-align:center}`,
    `${w} ruby.fl-over{ruby-position:over}`,
    `${w} ruby.fl-under{ruby-position:under}`,
    `${w} rt.fl-rt{font-size:.5em;line-height:1;font-weight:normal;font-style:normal;text-transform:none;letter-spacing:0;text-decoration:none}`,
    `${w} ruby.fl-under>rt.fl-rt{font-size:.45em}`,
    `${w} ${BASE_TAG}[data-tip]{position:relative;text-decoration:underline dotted 1px;text-underline-offset:.3em}`,
    `${w} ${BASE_TAG}[data-tip]:hover::after{content:attr(data-tip);position:absolute;left:0;top:calc(100% + .9em);z-index:2147483000;` +
      `white-space:nowrap;font-size:12px;line-height:1.3;font-weight:normal;font-style:normal;padding:2px 6px;border-radius:4px;` +
      `background:#222;color:#fff;pointer-events:none;user-select:none;-webkit-user-select:none}`,
  ];
  for (const c of cfgs) {
    const rt = `${w} rt.fl-rt[data-l=${q(c.id)}]`;
    if (c.unselectable !== false) css.push(`${rt}{user-select:none;-webkit-user-select:none}`);
    if (c.hoverOnly) css.push(`${w} .fl-u:not(:hover) rt.fl-rt[data-l=${q(c.id)}]{visibility:hidden}`);
  }
  return css.join("\n");
}
