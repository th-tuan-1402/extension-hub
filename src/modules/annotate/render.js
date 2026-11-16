// DOM building + CSS of annotated text, shared by the content engine and the options preview.
// Units come from mergeLayers(): plain strings, or { t, a: [ann | null per layer] }.
// One annotation → <ruby> over (or under); two → nested ruby (first over, second under);
// more → a hover tip (CSS pseudo-element: never selected, never copied).
// "Replace" layer (cfg.replace, e.g. meaning): the word shows its annotation instead (::before of the
// base, highlighted) and the annotation slot shows the original word. The original text stays in the
// DOM inside a visually hidden (sr-only) <furi-o>, so copy / lookup / highlight still read the original.
// Everything is built with createElement/textContent — page text is never parsed as HTML.
import { placeAnns } from "./layers.js";

export const WRAP_TAG = "furi-w"; // wraps the annotated copy of one text node (name kept: core lookup + highlight rely on it)
export const BASE_TAG = "furi-b"; // the annotated text under the ruby (colorable on its own)
export const ORIG_TAG = "furi-o"; // original text of a replaced word (kept for copy, hidden)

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
 * @param cfgs   [{ id, position, replace? }] — one per layer, same order as unit.a
 */
export function buildFragment(doc, units, cfgs) {
  const frag = doc.createDocumentFragment();
  for (const u of units) {
    if (typeof u === "string") {
      frag.append(u);
      continue;
    }
    const ri = u.a.findIndex((a, i) => a?.t && cfgs[i]?.replace);
    const anns = ri < 0 ? u.a : u.a.map((a, i) => (i === ri ? { t: u.t } : a)); // its slot shows the original
    const { shown, tip } = placeAnns(anns, cfgs);
    if (!shown.length) {
      frag.append(u.t);
      continue;
    }
    const base = doc.createElement(BASE_TAG);
    if (ri >= 0) {
      base.classList.add("fl-rep");
      base.setAttribute("data-rep", u.a[ri].t);
      base.setAttribute("data-rl", cfgs[ri]?.id ?? String(ri)); // layer that replaced it (hover-only CSS)
      const o = doc.createElement(ORIG_TAG);
      o.textContent = u.t;
      base.append(o);
    } else base.textContent = u.t;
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
    `${w} ${ORIG_TAG}{all:unset;position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}`, // sr-only: hidden, still copied (a zero-size box is not)
    `${w} ${BASE_TAG}.fl-rep{position:relative}`,
    `${w} ${BASE_TAG}.fl-rep::before{content:attr(data-rep);background:rgba(250,204,21,.3);border-radius:3px;padding:0 .12em}`,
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
    if (c.hoverOnly) {
      css.push(`${w} .fl-u:not(:hover) rt.fl-rt[data-l=${q(c.id)}]{visibility:hidden}`);
      // replaced words too: the original stays in the sentence (faint cue), the meaning replaces it on hover
      const rep = `${w} .fl-u:not(:hover) ${BASE_TAG}.fl-rep[data-rl=${q(c.id)}]`;
      css.push(`${rep}::before{content:none}`);
      css.push(`${rep}>${ORIG_TAG}{position:static;width:auto;height:auto;margin:0;overflow:visible;clip:auto;background:rgba(250,204,21,.15);border-radius:3px}`);
    }
  }
  return css.join("\n");
}
