import { test } from "node:test";
import assert from "node:assert/strict";
import {
  alignReading,
  kataToHira,
  toScript,
  partLevels,
  tokensToSegments,
  tokensToLayerSegments,
} from "./furigana.js";
import { levelColor, colorize, THEMES } from "./render.js";

test("tokens → annotation layer segments (dictionary form as key, okurigana outside)", () => {
  const tokens = [
    { surface_form: "読ん", basic_form: "読む", reading: "ヨン" },
    { surface_form: "だ", basic_form: "た", reading: "ダ" },
    { surface_form: "本", basic_form: "本", reading: "ホン" },
    { surface_form: "Chrome", basic_form: "*", reading: undefined },
  ];
  assert.deepEqual(tokensToLayerSegments(tokens, "hiragana", { 本: [1, 5] }), [
    { text: "読", ann: "よ", key: "読む", g: 0, j: 0 },
    { text: "んだ" },
    { text: "本", ann: "ほん", key: "本", g: 1, j: 5 },
    { text: "Chrome" },
  ]);
  assert.equal(tokensToLayerSegments([{ surface_form: "東京", reading: "トウキョウ" }], "romaji", {})[0].ann, "toukyou");
});

test("layer colors by level", () => {
  const st = { colorEnabled: true, colorBy: "jlpt", colorTheme: "rainbow", colorWhat: "rt" };
  assert.equal(levelColor(st, { j: 5 }), THEMES.rainbow.colors[0]);
  assert.equal(levelColor(st, { j: 0 }), null);
  assert.equal(levelColor({ ...st, colorEnabled: false }, { j: 5 }), null);
  assert.deepEqual(colorize([{ text: "本", ann: "ほん", g: 1, j: 1 }, { text: "x" }], { ...st, colorWhat: "base" }), [
    { text: "本", ann: "ほん", baseColor: THEMES.rainbow.colors[4] },
    { text: "x" },
  ]);
});

test("okurigana stays outside the ruby", () => {
  assert.deepEqual(alignReading("食べる", "タベル"), [{ t: "食", r: "た" }, { t: "べる" }]);
  assert.deepEqual(alignReading("お茶", "オチャ"), [{ t: "お" }, { t: "茶", r: "ちゃ" }]);
  assert.deepEqual(alignReading("取り扱い", "トリアツカイ"), [
    { t: "取", r: "と" },
    { t: "り" },
    { t: "扱", r: "あつか" },
    { t: "い" },
  ]);
});

test("pure kanji word gets the whole reading", () => {
  assert.deepEqual(alignReading("浜松市", "ハママツシ"), [{ t: "浜松市", r: "はままつし" }]);
  assert.deepEqual(alignReading("3ヶ月", "サンカゲツ"), [{ t: "3ヶ月", r: "さんかげつ" }]);
});

test("unalignable reading falls back to one ruby", () => {
  assert.deepEqual(alignReading("今日は", "キョウワ"), [{ t: "今日は", r: "きょうわ" }]);
});

test("no kanji or no reading → plain text", () => {
  assert.deepEqual(alignReading("コーヒー", "コーヒー"), [{ t: "コーヒー" }]);
  assert.deepEqual(alignReading("漢字", ""), [{ t: "漢字" }]);
});

test("script conversion", () => {
  assert.equal(kataToHira("コーヒー"), "こーひー");
  assert.equal(toScript("てんき", "katakana"), "テンキ");
  assert.equal(toScript("てんき", "romaji"), "tenki");
});

test("levels pick highest grade and hardest JLPT", () => {
  const levels = { 天: [1, 5], 気: [1, 5], 鬱: [8, 1] };
  assert.deepEqual(partLevels("天気", levels), { grade: 1, jlpt: 5 });
  assert.deepEqual(partLevels("鬱気", levels), { grade: 8, jlpt: 1 });
  assert.deepEqual(partLevels("x", levels), { grade: 0, jlpt: 0 });
});

test("tokens → merged segments", () => {
  const tokens = [
    { surface_form: "天気", reading: "テンキ" },
    { surface_form: "が", reading: "ガ" },
    { surface_form: "いい", reading: "イイ" },
    { surface_form: "Chrome", reading: undefined },
  ];
  assert.deepEqual(tokensToSegments(tokens, "hiragana", {}), [
    ["天気", "てんき", 0, 0],
    ["がいいChrome"],
  ]);
});
