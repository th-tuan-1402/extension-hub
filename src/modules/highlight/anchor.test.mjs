import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, locate, fuzzySearch, stripWs } from "./anchor.js";

const TEXT =
  "Lorem ipsum dolor sit amet. The quick brown fox jumps over the lazy dog. " +
  "Another paragraph mentions the quick brown fox again, in a different context. " +
  "私は毎日学校で日本語を勉強しています。";

test("describe builds quote + position", () => {
  const s = TEXT.indexOf("quick brown fox");
  const d = describe(TEXT, s, s + 15);
  assert.equal(d.exact, "quick brown fox");
  assert.equal(d.prefix, TEXT.slice(s - 32, s));
  assert.equal(d.suffix, TEXT.slice(s + 15, s + 47));
  assert.deepEqual([d.start, d.end], [s, s + 15]);
});

test("position match when text is unchanged", () => {
  const s = TEXT.indexOf("jumps");
  const r = locate(TEXT, describe(TEXT, s, s + 5));
  assert.deepEqual(r, { start: s, end: s + 5, method: "position" });
});

test("quote match picks the occurrence with the right context after a shift", () => {
  const second = TEXT.lastIndexOf("quick brown fox");
  const sel = describe(TEXT, second, second + 15);
  const changed = "NEW INTRO TEXT. " + TEXT; // everything shifted
  const r = locate(changed, sel);
  assert.equal(r.method, "quote");
  assert.equal(r.start, second + 16);
  // and the first occurrence is chosen when that was the one highlighted
  const first = TEXT.indexOf("quick brown fox");
  const r1 = locate(changed, describe(TEXT, first, first + 15));
  assert.equal(r1.start, first + 16);
});

test("context beats position when both occurrences are near", () => {
  const second = TEXT.lastIndexOf("quick brown fox");
  const sel = { ...describe(TEXT, second, second + 15), start: 0, end: 15 }; // stale position
  const r = locate(TEXT, sel);
  assert.equal(r.start, second);
});

test("whitespace-insensitive match (text nodes joined differently)", () => {
  const s = TEXT.indexOf("lazy dog. Another");
  const sel = describe(TEXT, s, s + 17);
  const changed = TEXT.replace("dog. Another", "dog.\n\n   Another");
  const r = locate(changed, sel);
  assert.equal(r.method, "loose");
  assert.equal(changed.slice(r.start, r.end), "lazy dog.\n\n   Another");
});

test("fuzzy match survives a small edit inside the quote", () => {
  const s = TEXT.indexOf("The quick brown fox jumps");
  const sel = describe(TEXT, s, s + 44);
  const changed = TEXT.replace("jumps over the lazy", "jumped over the lazy");
  const r = locate(changed, sel);
  assert.equal(r.method, "fuzzy");
  assert.ok(changed.slice(r.start, r.end).startsWith("The quick brown fox jump"), changed.slice(r.start, r.end));
});

test("head/tail match for a long quote with a changed middle", () => {
  const long = "A".repeat(10) + " start of a long passage that keeps going " + "x".repeat(200) + " and then finally it ends right here, after all those words. tail";
  const s = long.indexOf("start");
  const e = long.indexOf(" tail");
  const sel = describe(long, s, e);
  const changed = long.replace("x".repeat(200), "y".repeat(150));
  const r = locate(changed, sel);
  assert.equal(r.method, "headtail");
  assert.equal(changed.slice(r.start, r.end), changed.slice(changed.indexOf("start"), changed.indexOf(" tail")));
});

test("Japanese quote, furigana readings excluded from the model, still matches", () => {
  const s = TEXT.indexOf("学校");
  const sel = describe(TEXT, s, s + 7);
  assert.equal(sel.exact, "学校で日本語を");
  const r = locate(TEXT, sel);
  assert.equal(r.method, "position");
});

test("no match returns null", () => {
  assert.equal(locate(TEXT, { exact: "completely absent sentence here" }), null);
  assert.equal(locate(TEXT, { exact: "" }), null);
});

test("fuzzySearch finds best approximate window", () => {
  const f = fuzzySearch("xxhelloxworldyy", "helloworld", 2);
  assert.equal(f.errors, 1);
  assert.equal("xxhelloxworldyy".slice(f.start, f.end), "helloxworld");
});

test("stripWs maps back to original indices", () => {
  const { text, map } = stripWs("a b\n c");
  assert.equal(text, "abc");
  assert.deepEqual(map, [0, 2, 5, 6]);
});
