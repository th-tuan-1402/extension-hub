import { test } from "node:test";
import assert from "node:assert/strict";
import { applyFilter, facets } from "./filter.js";

const G = [
  {
    page: { key: "https://a.com/1", url: "https://a.com/1", title: "Alpha guide", tags: ["js"], bookmarked: true, updatedAt: 10 },
    items: [
      { id: "a1", text: "closures are functions", color: "#ff0", note: "important", createdAt: 100, updatedAt: 100, tags: [] },
      { id: "a2", text: "hoisting", color: "#0f0", createdAt: 200, updatedAt: 200, tags: ["exam"] },
    ],
  },
  {
    page: { key: "https://b.org/x", url: "https://b.org/x", title: "Beta", tags: [], updatedAt: 5 },
    items: [{ id: "b1", text: "日本語の勉強", color: "#ff0", createdAt: 300, updatedAt: 300 }],
  },
  { page: { key: "https://c.net/", url: "https://c.net/", title: "Bookmarked only", bookmarked: true, updatedAt: 1 }, items: [] },
];

const ids = (gs) => gs.flatMap((g) => g.items.map((i) => i.id));

test("no filter keeps everything, recent first", () => {
  const r = applyFilter(G, {});
  assert.deepEqual(r.map((g) => g.page.title), ["Beta", "Alpha guide", "Bookmarked only"]);
});

test("search matches text, note, tags and page title", () => {
  assert.deepEqual(ids(applyFilter(G, { q: "勉強" })), ["b1"]);
  assert.deepEqual(ids(applyFilter(G, { q: "IMPORTANT" })), ["a1"]);
  assert.deepEqual(ids(applyFilter(G, { q: "exam" })), ["a2"]);
  assert.deepEqual(ids(applyFilter(G, { q: "alpha" })).sort((a, b) => Number(a > b) - Number(a < b)), ["a1", "a2"]);
});

test("color / tag / site / bookmark / note / date filters", () => {
  assert.deepEqual(ids(applyFilter(G, { colors: new Set(["#ff0"]) })).sort((a, b) => Number(a > b) - Number(a < b)), ["a1", "b1"]);
  assert.deepEqual(applyFilter(G, { tags: new Set(["js"]) }).map((g) => g.page.title), ["Alpha guide"]);
  assert.deepEqual(applyFilter(G, { sites: new Set(["b.org"]) }).map((g) => g.page.title), ["Beta"]);
  assert.deepEqual(applyFilter(G, { bookmarked: true }).map((g) => g.page.title), ["Alpha guide", "Bookmarked only"]);
  assert.deepEqual(ids(applyFilter(G, { hasNote: true })), ["a1"]);
  assert.deepEqual(ids(applyFilter(G, { from: 150, to: 250 })), ["a2"]);
});

test("sort by count and title", () => {
  assert.equal(applyFilter(G, { sort: "count" })[0].page.title, "Alpha guide");
  assert.equal(applyFilter(G, { sort: "title" })[0].page.title, "Alpha guide");
});

test("facets count colors, tags, sites", () => {
  const f = facets(G);
  assert.deepEqual(f.colors[0], ["#ff0", 2]);
  assert.ok(f.tags.some(([t]) => t === "exam"));
  assert.deepEqual(f.sites.map(([s]) => s).sort((a, b) => Number(a > b) - Number(a < b)), ["a.com", "b.org", "c.net"]);
});
