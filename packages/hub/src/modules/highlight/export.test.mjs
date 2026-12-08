import { test } from "node:test";
import assert from "node:assert/strict";
import { toMarkdown, toJson, fromJson, toHtml, toCsv, groupByPage, sortItems, exportAs } from "./export.js";

const page = { collection: "highlight.pages", id: "https://ex.com/a", key: "https://ex.com/a", url: "https://ex.com/a", title: "Bài [A]", tags: ["vocab"], note: "page note", bookmarked: true, createdAt: Date.UTC(2026, 10, 1), updatedAt: 5 };
const items = [
  { collection: "highlight.items", id: "2", key: page.key, frame: "", start: 50, text: "second <b>", color: "#a6f4a6", note: "n2", tags: [], createdAt: 2, updatedAt: 2 },
  { collection: "highlight.items", id: "1", key: page.key, frame: "", start: 10, text: "first line\nnext line", color: "#ffe066", note: "", tags: ["x"], createdAt: 1, updatedAt: 1 },
  { collection: "highlight.items", id: "3", key: page.key, frame: "https://frame.io/f", start: 0, text: "in frame", color: "#ffe066", createdAt: 3, updatedAt: 3 },
];
const groups = [{ page, items }];

test("sortItems: top frame first, then position", () => {
  assert.deepEqual(sortItems(items).map((i) => i.id), ["1", "2", "3"]);
});

test("markdown", () => {
  const md = toMarkdown(groups);
  assert.match(md, /^## \[Bài \\\[A\\\]\]\(https:\/\/ex\.com\/a\)/);
  assert.match(md, /> first line\n> next line/);
  assert.match(md, /Ghi chú: n2/);
  assert.match(md, /Tags: #vocab/);
  assert.match(md, /\*\*Ghi chú trang:\*\* page note/);
  assert.ok(!toMarkdown(groups, { notes: false }).includes("n2"));
});

test("json round trip", () => {
  const recs = fromJson(toJson(groups));
  assert.equal(recs.length, 4);
  assert.deepEqual(recs.map((r) => r.id).sort((a, b) => Number(a > b) - Number(a < b)), ["1", "2", "3", page.id].sort((a, b) => Number(a > b) - Number(a < b)));
  assert.throws(() => fromJson('{"format":"other"}'));
});

test("html escapes text and unsafe urls", () => {
  const html = toHtml([{ page: { ...page, url: "javascript:alert(1)" }, items }]);
  assert.ok(html.includes("second &lt;b&gt;"));
  assert.ok(!html.includes("javascript:"));
  assert.ok(html.includes('<mark style="background:#a6f4a6">'));
});

test("csv quotes and guards formulas", () => {
  const csv = toCsv([{ page, items: [...items, { ...items[0], id: "4", text: "=SUM(A1)" }] }]);
  const lines = csv.split("\r\n");
  assert.equal(lines[0].replace("﻿", ""), "page_title,url,text,note,color,tags,page_tags,created");
  assert.ok(csv.includes('"first line\nnext line"'));
  assert.ok(csv.includes(`"'=SUM(A1)"`));
});

test("groupByPage joins page records and stubs", () => {
  const g = groupByPage([...items, { id: "9", key: "https://other.com/", url: "https://other.com/", title: "Other", createdAt: 1 }], [page]);
  assert.equal(g.length, 2);
  assert.equal(g.find((x) => x.page.key === "https://other.com/").page.title, "Other");
  assert.equal(exportAs("markdown", g).split("## ").length, 3);
});
