import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeUrl, siteOf, matchesPattern } from "./url.js";

test("normalizeUrl drops hash, tracking params, www, trailing slash; sorts params", () => {
  assert.equal(normalizeUrl("https://WWW.Example.com/a/b/?utm_source=x&b=2&a=1&fbclid=z#section"), "https://example.com/a/b?a=1&b=2");
  assert.equal(normalizeUrl("https://example.com/"), "https://example.com/");
  assert.equal(normalizeUrl("http://example.com:80/x"), "http://example.com/x");
  assert.equal(normalizeUrl("http://example.com:8080/x"), "http://example.com:8080/x");
});

test("normalizeUrl keeps hash routes of single-page apps", () => {
  assert.equal(normalizeUrl("https://app.io/#/doc/1"), "https://app.io/#/doc/1");
  assert.equal(normalizeUrl("https://app.io/#!/doc/1"), "https://app.io/#!/doc/1");
});

test("normalizeUrl leaves non-web URLs alone", () => {
  assert.equal(normalizeUrl("about:srcdoc"), "about:srcdoc");
  assert.equal(normalizeUrl("file:///C:/docs/a.html#x"), "file:///C:/docs/a.html");
  assert.equal(normalizeUrl("not a url"), "not a url");
  assert.equal(normalizeUrl(""), "");
});

test("siteOf", () => {
  assert.equal(siteOf("https://www.example.com/x"), "example.com");
  assert.equal(siteOf("file:///C:/a.pdf"), "file");
});

test("matchesPattern (disabled websites)", () => {
  assert.ok(matchesPattern("https://www.notion.so/page/1", "notion.so/*"));
  assert.ok(matchesPattern("https://notion.so/", "notion.so"));
  assert.ok(matchesPattern("https://medium.com/new-story", "medium.com/new-story"));
  assert.ok(!matchesPattern("https://medium.com/other", "medium.com/new-story"));
  assert.ok(matchesPattern("https://a.b.example.com/x", "*.example.com/*"));
  assert.ok(!matchesPattern("https://example.org/", "example.com"));
});
