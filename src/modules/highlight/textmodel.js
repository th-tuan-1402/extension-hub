// The frame's "visible text": every text node under <body> in document order, minus
// script/style/form fields/contenteditable, furigana readings (<rt>/<rp>) and Lens Hub UI.
// With the furigana module on, the original text node is emptied and a <furi-w> copy holds
// the same characters (readings excluded) — so this text is identical with furigana on or off.

const SKIP = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "TITLE",
  "RT", "RP", "IFRAME", "OBJECT", "EMBED", "CANVAS", "VIDEO", "AUDIO",
  "LENS-HUB-POPUP", "LENS-HUB-FAB",
]);
const HTML_NS = "http://www.w3.org/1999/xhtml";
export const MARK_TAG = "lh-mark";
export const UI_ATTR = "data-lh-ui";

export function skipElement(el) {
  if (SKIP.has(el.tagName) || el.namespaceURI !== HTML_NS) return true;
  if (el.hasAttribute(UI_ATTR)) return true;
  if (el.isContentEditable && el.getAttribute("contenteditable") !== "false") return true;
  return false;
}

/** Snapshot of the frame's text nodes. */
export function buildModel(doc = document) {
  const root = doc.body || doc.documentElement;
  const nodes = [];
  const starts = [];
  const parts = [];
  let len = 0;
  if (!root) return { text: "", nodes, starts };
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (n.nodeType === Node.ELEMENT_NODE) return skipElement(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.data.length) continue; // furigana's emptied originals
    nodes.push(n);
    starts.push(len);
    parts.push(n.data);
    len += n.data.length;
  }
  return { text: parts.join(""), nodes, starts };
}

/** DOM Range → [start, end) in model text, or null when it covers no model text. */
export function rangeToOffsets(model, range) {
  let start = -1;
  let end = -1;
  for (let i = 0; i < model.nodes.length; i++) {
    const n = model.nodes[i];
    // fast skip of nodes entirely before / after the range
    if (range.comparePoint(n, n.data.length) < 0) continue;
    if (range.comparePoint(n, 0) > 0) break;
    const s = n === range.startContainer ? range.startOffset : 0;
    const e = n === range.endContainer ? range.endOffset : n.data.length;
    if (e <= s) continue;
    if (start < 0) start = model.starts[i] + s;
    end = model.starts[i] + e;
  }
  return start < 0 || end <= start ? null : { start, end };
}

/** [start, end) → [{ node, s, e }] pieces of text nodes. */
export function segments(model, start, end) {
  const out = [];
  let lo = 0;
  let hi = model.nodes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (model.starts[mid] <= start) lo = mid;
    else hi = mid - 1;
  }
  for (let i = lo; i < model.nodes.length && model.starts[i] < end; i++) {
    const n = model.nodes[i];
    const s = Math.max(0, start - model.starts[i]);
    const e = Math.min(n.data.length, end - model.starts[i]);
    if (e > s) out.push({ node: n, s, e });
  }
  return out;
}

/** Wrap each piece in <lh-mark>; whitespace-only pieces are left alone (they sit between blocks). */
export function wrap(pieces, decorate) {
  const marks = [];
  for (const { node: n0, s, e } of pieces) {
    let node = n0;
    if (!/\S/.test(node.data.slice(s, e))) continue;
    if (e < node.data.length) node.splitText(e);
    if (s > 0) node = node.splitText(s);
    const mark = node.ownerDocument.createElement(MARK_TAG);
    decorate(mark);
    node.parentNode.insertBefore(mark, node);
    mark.appendChild(node);
    marks.push(mark);
  }
  return marks;
}

/** Remove a mark, keep its children, re-join the text it split. */
export function unwrap(mark) {
  const parent = mark.parentNode;
  if (!parent) return;
  const first = mark.firstChild;
  const last = mark.lastChild;
  while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
  mark.remove();
  joinText(last?.nextSibling);
  joinText(first);
}

function joinText(node) {
  // only non-empty neighbours: empty text nodes may be furigana's emptied originals
  const prev = node?.previousSibling;
  if (node?.nodeType === Node.TEXT_NODE && prev?.nodeType === Node.TEXT_NODE && node.data && prev.data) {
    prev.appendData(node.data);
    node.remove();
  }
}

/** Visible text inside marks (furigana readings excluded). */
export function marksText(marks) {
  let s = "";
  for (const m of marks) {
    const w = m.ownerDocument.createTreeWalker(m, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === Node.ELEMENT_NODE ? (skipElement(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = w.nextNode(); n; n = w.nextNode()) s += n.data;
  }
  return s;
}
