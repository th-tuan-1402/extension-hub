import { test } from "node:test";
import assert from "node:assert/strict";
import { normPattern, pageOf, isExcluded, matching, entryFor, toggleExclusion, parseList } from "./exclude.js";

test("normPattern: scheme, www, *., query / hash and trailing slash dropped", () => {
  assert.equal(normPattern("https://www.Example.com/Docs/?a=1#x"), "example.com/docs");
  assert.equal(normPattern("*.example.com"), "example.com");
  assert.equal(normPattern("example.com/"), "example.com/"); // home page only
  assert.equal(normPattern("  "), "");
  assert.equal(normPattern("# note"), "");
});

test("pageOf: http(s) / file only", () => {
  assert.deepEqual(pageOf("https://www.a.com/X/y/?q#h"), { host: "a.com", path: "/x/y" });
  assert.deepEqual(pageOf("https://a.com"), { host: "a.com", path: "/" });
  assert.equal(pageOf("chrome://extensions"), null);
  assert.equal(pageOf("not a url"), null);
});

test("site entries match the host and its subdomains, not look-alikes", () => {
  const L = ["example.com"];
  assert.ok(isExcluded("https://example.com/a", L));
  assert.ok(isExcluded("https://docs.example.com/a/b", L));
  assert.ok(isExcluded("http://www.example.com/", L));
  assert.ok(!isExcluded("https://notexample.com/", L));
  assert.ok(!isExcluded("https://example.com.evil.io/", L));
  assert.ok(isExcluded("https://a.github.io/", ["*github.io"]));
});

test("page entries: exact page, or wildcard", () => {
  assert.ok(isExcluded("https://a.com/docs?x=1#top", ["a.com/docs"]));
  assert.ok(isExcluded("https://a.com/docs/", ["a.com/docs"]));
  assert.ok(!isExcluded("https://a.com/docs/intro", ["a.com/docs"]));
  assert.ok(isExcluded("https://a.com/docs/intro", ["a.com/docs/*"]));
  assert.ok(!isExcluded("https://a.com/blog", ["a.com/docs/*"]));
  assert.ok(isExcluded("https://a.com/", ["a.com/"]));
  assert.ok(!isExcluded("https://a.com/x", ["a.com/"]));
  assert.ok(isExcluded("file:///C:/notes/a.html", ["file:///c:/notes/*"]));
  assert.ok(!isExcluded("chrome://newtab", ["newtab"]));
});

test("matching splits site / page entries, original spellings kept", () => {
  const m = matching("https://www.a.com/docs", ["A.com", "https://a.com/docs", "b.com"]);
  assert.deepEqual(m, { site: ["A.com"], page: ["https://a.com/docs"] });
});

test("entryFor + toggleExclusion: add once, remove every matching entry of that kind", () => {
  const url = "https://www.a.com/Docs/intro?x=1";
  assert.equal(entryFor(url, "site"), "a.com");
  assert.equal(entryFor(url, "page"), "a.com/docs/intro");
  assert.equal(entryFor("chrome://x", "site"), "");
  let l = toggleExclusion([], url, "site", true);
  assert.deepEqual(l, ["a.com"]);
  assert.equal(toggleExclusion(l, url, "site", true), null); // already there
  l = toggleExclusion(l, url, "page", true);
  assert.deepEqual(l, ["a.com", "a.com/docs/intro"]);
  assert.deepEqual(toggleExclusion([...l, "*.a.com", "b.com"], url, "site", false), ["a.com/docs/intro", "b.com"]);
  assert.deepEqual(toggleExclusion(["a.com/docs/*", "a.com"], url, "page", false), ["a.com"]);
  assert.equal(toggleExclusion(["b.com"], url, "site", false), null);
  assert.equal(toggleExclusion([], "chrome://x", "page", true), null);
});

test("parseList: one per line, blanks / comments / duplicates dropped", () => {
  assert.deepEqual(parseList(" a.com \n\nhttps://www.a.com\n# c\nb.com/x\r\nB.com/x/"), ["a.com", "b.com/x"]);
});
