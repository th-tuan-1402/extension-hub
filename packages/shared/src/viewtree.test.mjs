import { test } from "node:test";
import assert from "node:assert/strict";
import { toNode, isViewTree } from "./viewtree.js";

// Minimal document: enough to see what toNode builds.
const doc = {
  createTextNode: (t) => ({ text: t }),
  createElement: (tag) => {
    const el = {
      tag,
      attrs: {},
      dataset: {},
      styles: {},
      children: [],
      setAttribute: (k, v) => (el.attrs[k] = v),
      append: (c) => el.children.push(c),
      style: { setProperty: (k, v) => (el.styles[k] = v) },
    };
    return el;
  },
};

test("builds elements and text nodes", () => {
  const n = toNode(["div", { class: "mz" }, "a ", ["b", {}, "bold"], 3, null, false, [["i", "x"]]], doc);
  assert.equal(n.tag, "div");
  assert.equal(n.attrs.class, "mz");
  assert.deepEqual(n.children.map((c) => c.text ?? c.tag), ["a ", "b", "3", "i"]);
  assert.equal(n.children[1].children[0].text, "bold");
  assert.equal(toNode("plain", doc).text, "plain");
  assert.equal(toNode(["span"], doc).tag, "span");
});

test("drops handlers and unknown attributes, refuses unknown tags", () => {
  const n = toNode(["div", { onclick: "alert(1)", id: "x", src: "y", title: "ok", srcdoc: "<b>" }], doc);
  assert.deepEqual(n.attrs, { title: "ok" });
  assert.throws(() => toNode(["script", {}, "alert(1)"], doc), /not allowed/);
  assert.throws(() => toNode(["img", { src: "x" }], doc), /not allowed/);
  assert.throws(() => toNode([{ tag: "div" }], doc), /view-tree/);
});

test("links: only http(s), opened in a new tab without opener", () => {
  const ok = toNode(["a", { href: "https://mazii.net/x" }, "m"], doc);
  assert.deepEqual(ok.attrs, { target: "_blank", rel: "noopener noreferrer", href: "https://mazii.net/x" });
  assert.deepEqual(toNode(["a", { href: "javascript:alert(1)" }], doc).attrs, {});
  assert.deepEqual(toNode(["a", { href: "data:text/html,x" }], doc).attrs, {});
});

test("style and dataset are filtered", () => {
  const n = toNode(["span", { style: { color: "red", background: "url(https://x)", "font-size": "12px" }, dataset: { word: "猫", "bad-key": 1 } }], doc);
  assert.deepEqual(n.styles, { color: "red", "font-size": "12px" });
  assert.deepEqual(n.dataset, { word: "猫" });
});

test("isViewTree", () => {
  assert.equal(isViewTree(["div"]), true);
  assert.equal(isViewTree("x"), true);
  assert.equal(isViewTree({ nodeType: 1 }), false);
});
