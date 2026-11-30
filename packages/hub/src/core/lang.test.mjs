import { test } from "node:test";
import assert from "node:assert/strict";
import { detectLang, LATIN_WORD } from "./lang.js";

test("scripts", () => {
  assert.equal(detectLang("勉強する"), "ja");
  assert.equal(detectLang("勉強"), "ja"); // Han only, no hint → Japanese (the user's main use)
  assert.equal(detectLang("学习", "zh"), "zh");
  assert.equal(detectLang("한국어"), "ko");
  assert.equal(detectLang("quick"), "en");
  assert.equal(detectLang("học"), "vi");
  assert.equal(detectLang("Đà Nẵng"), "vi");
  assert.equal(detectLang("con", "vi"), "vi"); // no diacritics, page says vi
  assert.equal(detectLang("café", "fr"), "fr");
  assert.equal(detectLang("123 !?"), null);
});

test("latin word chars keep Vietnamese letters together", () => {
  const word = [..."học"].every((c) => LATIN_WORD.test(c));
  assert.ok(word);
});

test("Japanese words without the tokenizer (Intl.Segmenter fallback)", async () => {
  const { jaSegments, jaSegmentAt } = await import("./lang.js");
  const words = jaSegments("東京で勉強する。");
  assert.ok(words.length >= 2);
  assert.equal(words.map((w) => w.surface).join(""), "東京で勉強する");
  for (const w of words) assert.equal("東京で勉強する。".slice(w.start, w.end), w.surface);
  const w = jaSegmentAt("東京で勉強する。", 4);
  assert.ok(w && w.start <= 4 && w.end > 4 && w.reading === "");
  assert.equal(jaSegmentAt("東京。", 2), null);
});
