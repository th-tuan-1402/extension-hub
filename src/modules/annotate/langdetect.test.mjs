import { test } from "node:test";
import assert from "node:assert/strict";
import { scriptOf, fits, decideLang, pickDetected } from "./langdetect.js";

test("scriptOf: dominant script", () => {
  assert.equal(scriptOf("私は学生です"), "kana");
  assert.equal(scriptOf("我是学生，我爱学习中文。"), "han");
  assert.equal(scriptOf("저는 학생입니다"), "hangul");
  assert.equal(scriptOf("The word 勉強 means study"), "latin");
  assert.equal(scriptOf("東京 Tower"), "latin"); // 2 Han vs 5 Latin letters
  assert.equal(scriptOf("123 !?"), null);
});

test("block decisions: lang attribute when it fits the script", () => {
  assert.deepEqual(decideLang("我是学生", "zh-CN"), { lang: "zh", detect: false, script: "han" });
  assert.deepEqual(decideLang("学生", "ja"), { lang: "ja", detect: false, script: "han" });
  assert.equal(decideLang("Bonjour tout le monde", "fr").lang, "fr");
});

test("block decisions: script beats an attribute that does not fit", () => {
  assert.deepEqual(decideLang("これは日本語です", "en"), { lang: "ja", detect: false, script: "kana" });
  assert.deepEqual(decideLang("Hello world", "ja"), { lang: "en", detect: true, script: "latin" });
  assert.equal(decideLang("한국어 문장", "en").lang, "ko");
});

test("block decisions: ambiguous text asks the detector, with a fallback", () => {
  assert.deepEqual(decideLang("学校", ""), { lang: "ja", detect: true, script: "han" });
  assert.deepEqual(decideLang("Some English text", ""), { lang: "en", detect: true, script: "latin" });
  assert.deepEqual(decideLang("Tiếng Việt có dấu", ""), { lang: "vi", detect: false, script: "latin" });
  assert.deepEqual(decideLang("", "ja"), { lang: null, detect: false, script: null });
});

test("pickDetected: only reliable answers that fit the script", () => {
  const r = (language, percentage, isReliable = true) => ({ isReliable, languages: [{ language, percentage }] });
  assert.equal(pickDetected(r("zh-Hant", 99), "han", "ja"), "zh");
  assert.equal(pickDetected(r("ko", 99), "han", "ja"), "ja");
  assert.equal(pickDetected(r("fr", 95), "latin", "en"), "fr");
  assert.equal(pickDetected(r("ja", 95), "latin", "en"), "en");
  assert.equal(pickDetected(r("de", 30, false), "latin", "en"), "en");
  assert.equal(pickDetected(undefined, "latin", "en"), "en");
});

test("fits", () => {
  assert.ok(fits("ja", "kana") && fits("zh", "han") && fits("en", "latin"));
  assert.ok(!fits("en", "han") && !fits("zh", "kana") && !fits("ja", "latin"));
});
