import { test } from "node:test";
import assert from "node:assert/strict";
import { buildIndex, cardOf, cardLabel, fold, isRef, kindOf, linkPatch, matchesKey, otherEnd, pairKey, pinRef, refKey, scoreCard, shapeLink } from "./model.js";

const A = { c: "highlight.items", id: "a" };
const B = { c: "highlight.items", id: "b" };
const W = { c: "vocab.items", id: "ja:推す" };

test("refs: key, pair key is order-free, validity", () => {
  assert.equal(refKey(A), "highlight.items|a");
  assert.equal(pairKey(A, B), pairKey(B, A));
  assert.ok(isRef(W));
  assert.ok(!isRef({ c: "nope", id: "x" }));
  assert.ok(!isRef({ c: "highlight.items", id: "" }));
  assert.deepEqual(pinRef({ id: "p1" }), { c: "board.pins", id: "p1" });
  assert.deepEqual(pinRef({ id: "p1", ref: W }), W);
});

test("shapeLink: kinds, arrow direction, refuses self and bad ends", () => {
  const l = shapeLink({ a: A, b: B, kind: "cause", label: "  vì  " });
  assert.equal(l.kind, "cause");
  assert.equal(l.dir, true);
  assert.equal(l.label, "vì");
  assert.equal(shapeLink({ a: A, b: B, kind: "weird" }).kind, "link");
  assert.throws(() => shapeLink({ a: A, b: { ...A } }));
  assert.throws(() => shapeLink({ a: A, b: { c: "x", id: "1" } }));
});

test("linkPatch: only editable fields; kind sets the arrow unless dir is given; swap", () => {
  assert.deepEqual(linkPatch({ kind: "cause", evil: 1 }), { kind: "cause", dir: true });
  assert.deepEqual(linkPatch({ kind: "support", dir: true }), { kind: "support", dir: true });
  assert.deepEqual(linkPatch({ swap: true }, { a: A, b: B }), { a: B, b: A });
});

test("index + otherEnd", () => {
  const links = [
    { id: "1", a: A, b: B, kind: "link", createdAt: 2 },
    { id: "2", a: W, b: A, kind: "cause", dir: true, createdAt: 1 },
    { id: "3", a: A, b: B, kind: "link", deleted: true },
  ];
  const by = buildIndex(links);
  assert.deepEqual(by.get(refKey(A)).map((l) => l.id), ["2", "1"]);
  assert.equal(by.get(refKey(B)).length, 1);
  assert.deepEqual(otherEnd(links[1], refKey(A)), { ref: W, dir: "in" });
  assert.deepEqual(otherEnd(links[1], refKey(W)), { ref: A, dir: "out" });
  assert.equal(otherEnd(links[0], refKey(B)).dir, "none");
});

test("cardOf: per source, missing", () => {
  const q = cardOf(A, { text: "The quick fox", note: "n", url: "https://www.ex.com/a", key: "https://ex.com/a", title: "T", color: "#ff0" });
  assert.equal(q.type, "quote");
  assert.equal(q.site, "ex.com");
  assert.equal(q.pageKey, "https://ex.com/a");
  assert.equal(cardOf(W, { text: "推す", reading: "おす", meaning: "đẩy" }).sub, "おす");
  assert.equal(cardLabel(cardOf(W, { text: "推す", reading: "おす" })), "推す (おす)");
  assert.equal(cardOf(A, null).type, "missing");
  assert.equal(cardOf(A, { deleted: true }).type, "missing");
  assert.equal(cardOf({ c: "board.pins", id: "p" }, { kind: "frame", text: "Nghi phạm", key: "b1" }).type, "frame");
  assert.equal(cardOf({ c: "highlight.items", id: "i" }, { kind: "image", image: { src: "x.png", alt: "sơ đồ" } }).image, "x.png");
});

test("search: accent-insensitive, every word must match, title weighs more", () => {
  assert.equal(fold("Đáng NGỜ"), "dang ngo");
  const c = { title: "Bộ trưởng nói", text: "đáng ngờ lắm", tags: ["kinh-te"] };
  assert.ok(scoreCard(c, "bo truong") > scoreCard(c, "dang"));
  assert.equal(scoreCard(c, "dang xyz"), 0);
  assert.equal(scoreCard(c, ""), 1);
  assert.ok(scoreCard(c, "kinh-te"));
});

test("matchesKey: sites and wildcards", () => {
  assert.ok(matchesKey("https://mail.google.com/mail/u/0", "mail.google.com"));
  assert.ok(matchesKey("https://notion.so/x/y", "notion.so/*"));
  assert.ok(!matchesKey("https://example.com/", "notion.so"));
  assert.ok(!matchesKey("", "a.com"));
});

test("kindOf falls back to the first kind", () => {
  assert.equal(kindOf("nope").id, "link");
});
