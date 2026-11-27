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
