import { test } from "node:test";
import assert from "node:assert/strict";
import { spansOf, notebookMeanings, lookupIn, shortMeaning, mtWorthy, meaningOfTranslation, meaningSegments } from "./meaning.js";

const join = (segs) => segs.map((s) => s.text).join("");

test("spansOf: Latin words with apostrophes, lower-case keys", () => {
  const s = spansOf("Don't STUDY, cats!", "en");
  assert.deepEqual(s.map((x) => [x.surface, x.key]), [["Don't", "don't"], ["STUDY", "study"], ["cats", "cats"]]);
  assert.equal(s[1].s, 6);
});

test("spansOf: Japanese tokens → content words with their dictionary form", () => {
  const tokens = [
    { surface: "日本語", basic: "日本語", pos: "名詞", start: 0, end: 3 },
    { surface: "を", basic: "を", pos: "助詞", start: 3, end: 4 },
    { surface: "勉強", basic: "勉強", pos: "名詞", start: 4, end: 6 },
    { surface: "し", basic: "する", pos: "動詞", start: 6, end: 7 },
    { surface: "食べ", basic: "食べる", pos: "動詞", start: 7, end: 9 },
    { surface: "た", basic: "た", pos: "助動詞", start: 9, end: 10 },
  ];
  assert.deepEqual(spansOf("日本語を勉強し食べた", "ja", tokens).map((x) => x.key), ["日本語", "勉強", "食べる"]);
});

test("spansOf: Chinese / Korean through Intl.Segmenter", () => {
  const zh = spansOf("我们学习汉语。", "zh");
  assert.equal(zh.map((x) => x.surface).join(""), "我们学习汉语");
  assert.ok(zh.length >= 2);
  const ko = spansOf("한국어 공부", "ko");
  assert.deepEqual(ko.map((x) => x.surface), ["한국어", "공부"]);
});

test("notebookMeanings + lookupIn: forms, statuses, English inflections", () => {
  const items = [
    { lang: "en", text: "study", forms: ["studied"], status: "new", meaning: "học; nghiên cứu" },
    { lang: "en", text: "fox", status: "known", meaning: "con cáo" },
    { lang: "en", text: "take off", kind: "phrase", status: "new", meaning: "cất cánh" },
    { lang: "ja", text: "勉強", status: "learning", meaning: "học tập" },
    { lang: "en", text: "gone", status: "new", deleted: true, meaning: "x" },
  ];
  const all = notebookMeanings(items, "en");
  assert.equal(lookupIn(all, { surface: "Studies", key: "studies" }, "en").meaning, "học; nghiên cứu");
  assert.equal(lookupIn(all, { surface: "studied", key: "studied" }, "en").hit, true);
  assert.equal(lookupIn(all, { surface: "foxes", key: "foxes" }, "en").meaning, "con cáo");
  assert.equal(lookupIn(all, { surface: "take", key: "take" }, "en").hit, false);
  assert.equal(lookupIn(all, { surface: "gone", key: "gone" }, "en").hit, false);
  const fresh = notebookMeanings(items, "en", ["new", "learning"]);
  assert.equal(lookupIn(fresh, { surface: "fox", key: "fox" }, "en").hit, false);
  assert.equal(lookupIn(notebookMeanings(items, "ja"), { surface: "勉強", key: "勉強" }, "ja").meaning, "học tập");
});

test("shortMeaning: first sense, no notes, cut at a boundary", () => {
  assert.equal(shortMeaning("1. học tập; sự học"), "học tập");
  assert.equal(shortMeaning("(n) con cáo (động vật)"), "con cáo");
  assert.equal(shortMeaning("nhanh, mau lẹ, lanh lợi, nhanh nhẹn, nhanh trí", 20), "nhanh, mau lẹ");
  assert.equal(shortMeaning("averyveryverylongsingleword", 10), "averyveryv…");
  assert.equal(shortMeaning("① trường học ② học viện"), "trường học");
  assert.equal(shortMeaning(""), "");
});

test("mtWorthy: content words only", () => {
  const common = new Set(["the", "have", "make"]);
  const sp = (w) => ({ surface: w, key: w.toLowerCase() });
  assert.equal(mtWorthy(sp("the"), "en", common), false);
  assert.equal(mtWorthy(sp("making"), "en", common), false);
  assert.equal(mtWorthy(sp("valley"), "en", common), true);
  assert.equal(mtWorthy(sp("is"), "en", common), false);
  assert.equal(mtWorthy(sp("2nd"), "en", null), false);
  assert.equal(mtWorthy(sp("勉強"), "ja"), true);
  assert.equal(mtWorthy(sp("これ"), "ja"), false);
  assert.equal(mtWorthy(sp("コンピュータ"), "ja"), true);
  assert.equal(mtWorthy(sp("学习"), "zh"), true);
  assert.equal(mtWorthy(sp("공부"), "ko"), true);
});

test("meaningOfTranslation: dictionary terms first, echo = nothing", () => {
  assert.equal(meaningOfTranslation("quick", { text: "nhanh", dict: [{ pos: "adj", terms: ["nhanh", "mau lẹ", "lanh"] }] }), "nhanh, mau lẹ");
  assert.equal(meaningOfTranslation("valley", { text: "thung lũng" }), "thung lũng");
  assert.equal(meaningOfTranslation("Hanoi", { text: "hanoi" }), "");
  assert.equal(meaningOfTranslation("x", null), "");
});

test("meaningSegments spell the text; only words with a meaning are annotated", () => {
  const text = "The quick fox.";
  const segs = meaningSegments(text, spansOf(text, "en"), (sp) => ({ quick: "nhanh", fox: "con cáo" })[sp.key] ?? "");
  assert.equal(join(segs), text);
  assert.deepEqual(segs.filter((s) => s.ann).map((s) => [s.text, s.ann, s.key]), [["quick", "nhanh", "quick"], ["fox", "con cáo", "fox"]]);
  assert.deepEqual(segs[0], { text: "The " });
});
