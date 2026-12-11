import { test } from "node:test";
import assert from "node:assert/strict";
import { aiMessages, parseAiPicks, relatedOf, wordMatcher } from "./related.js";
import { fileNameOf, toCanvas, toMarkdown } from "./export.js";

const q = (id, text, extra = {}) => ({ key: `highlight.items|${id}`, ref: { c: "highlight.items", id }, type: "quote", text, title: "T", ...extra });
const w = (text, extra = {}) => ({ key: `vocab.items|${text}`, ref: { c: "vocab.items", id: text }, type: "word", title: text, text: "nghĩa", ...extra });

test("wordMatcher: CJK as substring, latin on word boundaries, too-short words ignored", () => {
  const m = wordMatcher(["推す", "art", "a", "café"]);
  assert.equal(m.size, 3);
  assert.deepEqual(m.hits("彼を推している"), []); // another form: not the saved text
  assert.deepEqual(m.hits("推す人"), ["推す"]);
  assert.deepEqual(m.hits("the start"), []);
  assert.deepEqual(m.hits("Modern Art, now"), ["art"]);
  assert.deepEqual(m.hits("un CAFE noir"), ["café"]);
});

test("relatedOf: shared tags, shared words, shared boards; skips self and tied ends", () => {
  const src = q("s", "Họ phải 推す kế hoạch này", { tags: ["Vụ-A"] });
  const cards = [
    src,
    q("t", "khác hẳn", { tags: ["vụ-a"] }),
    q("u", "lại 推す nữa"),
    w("推す"),
    q("v", "không dính gì"),
    q("x", "đã nối", { tags: ["vụ-a"] }),
    q("b", "cùng bảng thôi"),
  ];
  const boardsOf = new Map([
    [src.key, ["Bảng 1"]],
    ["highlight.items|b", ["Bảng 1"]],
  ]);
  const r = relatedOf(src, cards, { words: ["推す"], boardsOf, skip: new Set(["highlight.items|x"]) });
  const keys = r.map((x) => x.card.ref.id);
  assert.deepEqual(keys.slice(0, 1), ["t"]); // tag scores most
  assert.ok(keys.includes("u") && keys.includes("推す") && keys.includes("b"));
  assert.ok(!keys.includes("s") && !keys.includes("v") && !keys.includes("x"));
  assert.equal(r.find((x) => x.card.ref.id === "u").kind, "same");
  assert.match(r.find((x) => x.card.ref.id === "b").why, /cùng bảng “Bảng 1”/);
  assert.match(r.find((x) => x.card.ref.id === "t").why, /#vụ-a/);
});

test("relatedOf: a word finds the highlights that contain it", () => {
  const r = relatedOf(w("推す"), [q("a", "推すべき"), q("b", "nothing")], { words: ["推す"] });
  assert.deepEqual(
    r.map((x) => x.card.ref.id),
    ["a"],
  );
});

test("AI: prompt lists candidates; reply parsed leniently", () => {
  const cands = [q("a", "một"), q("b", "hai"), w("ba")];
  const msgs = aiMessages(q("s", "gốc"), cands);
  assert.equal(msgs.length, 2);
  assert.match(msgs[1].content, /1\. \[quote\] một/);
  assert.match(msgs[1].content, /3\. \[word\] ba \(nghĩa\)/);
  const picks = parseAiPicks('Đây:\n```json\n[{"n":2,"kind":"contradict","reason":"ngược"},{"n":2,"kind":"x"},{"n":9},{"n":3,"kind":"weird","reason":"r"}]\n```', cands);
  assert.deepEqual(
    picks.map((p) => [p.card.ref.id, p.kind, p.reason]),
    [
      ["b", "contradict", "ngược"],
      ["ba", "link", "r"],
    ],
  );
  assert.deepEqual(parseAiPicks("không có", cands), []);
  assert.deepEqual(parseAiPicks("[oops", cands), []);
});

test("export: JSON Canvas nodes / groups / edges, Markdown outline", () => {
  const items = [
    { pin: { id: "f", kind: "frame", text: "Nghi vấn", x: 0, y: 0, w: 500, h: 400 }, card: { type: "frame" } },
    { pin: { id: "p1", kind: "card", ref: { c: "highlight.items", id: "a" }, x: 20, y: 20, w: 200 }, card: q("a", "trích", { url: "https://x.vn/a", site: "x.vn", note: "ghi" }) },
    { pin: { id: "p2", kind: "note", text: "Ai?\ndòng 2", color: "#fff3a3", x: 600, y: 20, w: 200, h: 150 }, card: { type: "note" } },
  ];
  const links = [{ id: "l1", pa: "p1", pb: "p2", kind: "contradict", dir: true, label: "", note: "vì" }];
  const rectOf = (p) => ({ x: p.x, y: p.y, w: p.w, h: p.h ?? 120 });
  const c = toCanvas(items, links, rectOf);
  assert.deepEqual(
    c.nodes.map((n) => [n.id, n.type]),
    [
      ["f", "group"],
      ["p1", "text"],
      ["p2", "text"],
    ],
  );
  assert.match(c.nodes[1].text, /^> trích/);
  assert.match(c.nodes[1].text, /\[T\]\(https:\/\/x\.vn\/a\)/);
  assert.equal(c.nodes[1].height, 120);
  assert.deepEqual([c.edges[0].fromNode, c.edges[0].toNode, c.edges[0].toEnd, c.edges[0].label], ["p1", "p2", "arrow", "Mâu thuẫn"]);
  const m = toMarkdown({ title: "Vụ A", note: "ghi chú bảng" }, items, links, rectOf);
  assert.match(m, /^# Vụ A\n\nghi chú bảng\n\n## Nghi vấn\n\n- \*\*Trích dẫn\*\*: trích/);
  assert.match(m, /  - Mâu thuẫn → Ai\?: vì/);
  assert.match(m, /## Ngoài khung\n\n- \*\*Ghi chú\*\*: Ai\? dòng 2/);
  assert.equal(fileNameOf('Vụ: A/B "x"', "canvas"), "Vụ-A-B-x.canvas");
});
