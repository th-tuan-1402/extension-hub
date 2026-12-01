// View-tree: UI described as JSON so it can cross an extension boundary (lookup results of satellites).
//   node  = string | number | [tag, attrs?, ...children]
//   attrs = { class, title, lang, dir, href, colspan, rowspan, dataset: { … }, style: { prop: value } }
// toNode() builds real DOM with createElement / text nodes only: no innerHTML, no event handlers, tags and
// attributes from an allowlist, links only http(s) and opened in a new tab.

export const TAGS = new Set([
  "div", "span", "p", "b", "i", "em", "strong", "small", "sub", "sup", "br", "hr", "a", "ul", "ol", "li",
  "dl", "dt", "dd", "table", "thead", "tbody", "tr", "th", "td", "ruby", "rt", "rp", "code", "pre", "mark",
  "h3", "h4", "h5", "section", "header", "footer", "blockquote", "q", "abbr", "button",
]);
export const ATTRS = new Set(["class", "title", "lang", "dir", "href", "colspan", "rowspan", "aria-label", "role"]);
const STYLE = /^[a-z-]+$/;
const STYLE_VALUE = /^[^;{}<>()\\]*$/; // no url(), expressions or rule breaks

export const isViewTree = (v) => typeof v === "string" || typeof v === "number" || (Array.isArray(v) && typeof v[0] === "string");

/** Build DOM from a view-tree. `doc` defaults to the global document (pass a fake one in tests). */
export function toNode(tree, doc = globalThis.document) {
  if (tree == null || tree === false) return doc.createTextNode("");
  if (typeof tree === "string" || typeof tree === "number") return doc.createTextNode(String(tree));
  if (!Array.isArray(tree) || typeof tree[0] !== "string") throw new Error("view-tree: a node is a string or [tag, attrs?, ...children]");
  const tag = tree[0].toLowerCase();
  if (!TAGS.has(tag)) throw new Error(`view-tree: tag <${tag}> is not allowed`);
  const hasAttrs = tree[1] && typeof tree[1] === "object" && !Array.isArray(tree[1]);
  const attrs = hasAttrs ? tree[1] : {};
  const children = tree.slice(hasAttrs ? 2 : 1);
  const el = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "dataset") {
      for (const [dk, dv] of Object.entries(v)) if (/^[a-zA-Z][\w]*$/.test(dk)) el.dataset[dk] = String(dv);
    } else if (k === "style") {
      for (const [sk, sv] of Object.entries(v)) if (STYLE.test(sk) && STYLE_VALUE.test(String(sv))) el.style.setProperty(sk, String(sv));
    } else if (ATTRS.has(k)) {
      if (k === "href") {
        if (!/^https?:\/\//i.test(String(v))) continue;
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
      el.setAttribute(k, String(v));
    }
    // anything else (on*, src, id, srcdoc, …) is dropped
  }
  if (tag === "button") el.setAttribute("type", "button"); // never a form submit
  for (const c of flatChildren(children)) if (c != null && c !== false) el.append(toNode(c, doc));
  return el;
}

/**
 * DOM → view-tree, for a module running in a satellite whose code builds its lookup result with h(): the satellite
 * sends the tree, the hub draws it. Text, allowed attributes, dataset and inline style are kept; an element of
 * another tag becomes a <span> with its children; a click handler set through h() becomes an action: onAction(fn)
 * returns an id written as data-lh-action, the hub sends a click on it back to the satellite.
 */
export function fromNode(node, onAction) {
  if (!node) return null;
  if (node.nodeType === 3) return node.data;
  if (node.nodeType === 11) return ["div", {}, ...[...node.childNodes].map((c) => fromNode(c, onAction)).filter((x) => x != null)];
  if (node.nodeType !== 1) return null;
  const tag = node.tagName.toLowerCase();
  const attrs = {};
  for (const a of ATTRS) if (node.hasAttribute(a)) attrs[a] = node.getAttribute(a);
  const ds = { ...node.dataset };
  const click = node.__lhOn?.click;
  if (click && onAction) ds.lhAction = onAction(click);
  if (Object.keys(ds).length) attrs.dataset = ds;
  const css = node.getAttribute("style");
  if (css) {
    const style = {};
    for (const part of css.split(";")) {
      const i = part.indexOf(":");
      if (i > 0) style[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    attrs.style = style;
  }
  const kids = [...node.childNodes].map((c) => fromNode(c, onAction)).filter((x) => x != null);
  return [TAGS.has(tag) ? tag : "span", attrs, ...kids];
}

/** Hub side: a click on an element of a drawn view-tree that carries an action → act(id). */
export function wireActions(root, act) {
  const els = [...(root.matches?.("[data-lh-action]") ? [root] : []), ...(root.querySelectorAll?.("[data-lh-action]") ?? [])];
  for (const el of els) el.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    act(el.dataset.lhAction);
  });
  return els.length;
}

/** Children may be nested lists of nodes; an array whose first item is a string is a node, not a list. */
function flatChildren(list, out = []) {
  for (const c of list) {
    if (Array.isArray(c) && typeof c[0] !== "string") flatChildren(c, out);
    else out.push(c);
  }
  return out;
}
