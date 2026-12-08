import { jaSegments } from "../../core/lang.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  newRule, validateRule, matchRules, excludedRules, mergeRules, splitSentences, langOf, runsOf, kanjiLevel, jaCandidates, isCommonEn,
  otherCandidates, pickCandidates, extractCandidates, isJaSentence, levelsFrom, commonFrom,
} from "./collect.js";
import { applyFilter } from "./model.js";

const common = commonFrom(readFileSync(new URL("./data/en-common.txt", import.meta.url), "utf8"));

test("validateRule: errors never throw", () => {
  assert.equal(validateRule({ pattern: "^https://a\\.com/", flags: "i" }).ok, true);
  const bad = validateRule({ pattern: "(", flags: "" });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Regex lỗi/);
  assert.match(validateRule({ pattern: "x", flags: "iq" }).error, /Cờ regex/);
  assert.match(validateRule({ pattern: "  " }).error, /Chưa có/);
  assert.equal(validateRule(null).ok, false);
  assert.equal(validateRule({ pattern: "a", flags: "gi" }).res[0].flags, "i", "g/y dropped (stateful test())");
});

test("matchRules: enabled + valid only, in order; mergeRules", () => {
  const rules = [
    newRule({ id: "a", name: "NHK", pattern: "nhk\\.or\\.jp", tags: ["nhk", "news"], mode: "auto", maxPerPage: 5, langs: ["ja"] }),
    newRule({ id: "b", name: "Broken", pattern: "(" }),
    newRule({ id: "c", name: "Off", pattern: ".", enabled: false }),
    newRule({ id: "d", name: "Any jp", pattern: "\\.jp/", tags: ["jp", "news"], mode: "suggest" }),
  ];
  assert.deepEqual(matchRules("https://www3.NHK.or.jp/news/", rules).map((r) => r.id), ["a", "d"]);
  assert.deepEqual(matchRules("https://example.com/", rules), []);
  assert.deepEqual(matchRules("x", undefined), []);
  const m = mergeRules(matchRules("https://www3.nhk.or.jp/news/", rules), { collectLangs: ["en"] });
  assert.deepEqual(m, { ruleIds: ["a", "d"], names: ["NHK", "Any jp"], tags: ["nhk", "news", "jp"], langs: ["ja"], mode: "auto", status: "new", maxPerPage: 5, minLen: 4 });
  assert.deepEqual(mergeRules([rules[3]], { collectLangs: ["en", "ja"] }).langs, ["en", "ja"], "empty rule langs → global");
  assert.equal(mergeRules([], {}), null);
});

test("rules: several URL patterns + exclusion list; old single pattern migrates", () => {
  const r = newRule({ id: "m", name: "Báo", patterns: ["nhk\\.or\\.jp/news", "  ", "asahi\\.com/articles/"], excludes: ["/video/", "\\?page=\\d+"] });
  assert.deepEqual(r.patterns, ["nhk\\.or\\.jp/news", "asahi\\.com/articles/"], "blank lines dropped");
  assert.equal(validateRule(r).ok, true);
  assert.deepEqual(matchRules("https://www3.nhk.or.jp/news/html/1.html", [r]).map((x) => x.id), ["m"]);
  assert.deepEqual(matchRules("https://www.asahi.com/articles/AB1", [r]).map((x) => x.id), ["m"], "second pattern");
  assert.deepEqual(matchRules("https://www3.nhk.or.jp/news/video/1.html", [r]), [], "excluded");
  assert.deepEqual(matchRules("https://www.asahi.com/articles/?page=2", [r]), [], "excluded by 2nd exclusion");
  assert.deepEqual(excludedRules("https://www3.nhk.or.jp/news/video/1.html", [r]).map((x) => x.id), ["m"]);
  assert.deepEqual(excludedRules("https://example.com/video/", [r]), [], "exclusion alone doesn't count");
  // old stored shape
  const old = newRule({ id: "o", pattern: "example\\.com" });
  assert.deepEqual([old.patterns, old.excludes, "pattern" in old], [["example\\.com"], [], false]);
  assert.equal(matchRules("https://example.com/", [{ id: "raw", pattern: "example\\.com", flags: "i" }]).length, 1, "raw old rule from storage");
  // errors name the line
  assert.match(validateRule({ patterns: ["a", "(b"] }).error, /Mẫu URL dòng 2: Regex lỗi/);
  assert.match(validateRule({ patterns: ["a"], excludes: ["["] }).error, /Loại trừ: Regex lỗi/);
  assert.match(validateRule({ patterns: [], excludes: ["x"] }).error, /Chưa có/);
});

test("splitSentences / runsOf / langOf", () => {
  assert.deepEqual(splitSentences("One. Two!  三です。四\nfive"), ["One.", "Two!", "三です。", "四", "five"]);
  const long = splitSentences("word ".repeat(200), 100);
  assert.ok(long.every((s) => s.length <= 100) && long.length > 5);
  assert.deepEqual(runsOf("Tôi học 日本語 và 한국어를.").map((r) => [r.text, r.kind]), [["Tôi", "latin"], ["học", "latin"], ["日本語", "cjk"], ["và", "latin"], ["한국어를", "hangul"]]);
  assert.equal(langOf("学习", "zh"), "zh");
  assert.equal(langOf("学校", ""), "ja");
  assert.equal(langOf("học", "en"), "vi");
  assert.equal(langOf("Haus", "de"), "de");
  assert.ok(isJaSentence({ t: "本を読む", h: "" }) && !isJaSentence({ t: "学习中文", h: "zh" }) && !isJaSentence({ t: "hello", h: "en" }));
});

test("kanjiLevel + jaCandidates: content words, difficulty, kana rules", () => {
  const levels = levelsFrom({ 5: "日本毎読", 4: "問題勉強私", 3: "経済解決", 2: "複", 0: "鬱" });
  assert.equal(kanjiLevel("経済", levels), 3);
  assert.equal(kanjiLevel("毎日", levels), 5);
  assert.equal(kanjiLevel("鬱", levels), 1, "kanji outside JLPT count as N1");
  assert.equal(kanjiLevel("未知", levels), 1, "unknown kanji count as N1");
  assert.equal(kanjiLevel("テスト", levels), 0);
  const toks = [
    { surface: "私", basic: "私", pos: "名詞", reading: "わたし" },
    { surface: "は", basic: "は", pos: "助詞" },
    { surface: "毎日", basic: "毎日", pos: "名詞" },
    { surface: "経済", basic: "経済", pos: "名詞", reading: "けいざい" },
    { surface: "を", basic: "を", pos: "助詞" },
    { surface: "解決し", basic: "解決する", pos: "動詞" }, // kuromoji gives する-verbs as one token sometimes
    { surface: "た", basic: "た", pos: "助動詞" },
    { surface: "コンピュータ", basic: "コンピュータ", pos: "名詞" },
    { surface: "テレ", basic: "テレ", pos: "名詞" },
    { surface: "こと", basic: "こと", pos: "名詞" },
    { surface: "３", basic: "３", pos: "名詞" },
    { surface: "二十", basic: "二十", pos: "名詞" },
    { surface: "。", basic: "。", pos: "記号" },
    { surface: "複雑", basic: "複雑", pos: "名詞" },
  ];
  const got = jaCandidates(toks, { levels, jaLevel: 3 }).map((c) => c.text);
  assert.deepEqual(got, ["経済", "解決する", "コンピュータ", "複雑"]);
  assert.equal(jaCandidates(toks, { levels, jaLevel: 3 })[0].reading, "けいざい");
  assert.equal(jaCandidates(toks, { levels, jaLevel: 3 })[1].reading, "", "surface reading is not the lemma's");
  assert.deepEqual(jaCandidates(toks, { levels, jaLevel: 2, katakana: false }).map((c) => c.text), ["複雑"]);
  assert.ok(jaCandidates(toks, { levels, jaLevel: 5 }).some((c) => c.text === "毎日"), "level 5 keeps everything");
  assert.ok(jaCandidates(toks, { levels: null }).some((c) => c.text === "私"), "no level data → no difficulty filter");
});

test("English: common list (with inflections), minLen, acronyms, possessive", () => {
  assert.ok(isCommonEn("shows", common) && isCommonEn("the", common) && isCommonEn("Running", common));
  assert.ok(!isCommonEn("turbulent", common));
  const c = otherCandidates("The economy's remarkable resilience shows NASA and 2024 the turbulent markets.", "en", { langs: ["en"], minLen: 4, common });
  assert.deepEqual(c.map((x) => x.text), ["economy", "remarkable", "resilience", "turbulent"], "markets = market (common) + -s");
  assert.deepEqual(otherCandidates("The turbulent sea", "en", { langs: ["ja"], minLen: 4, common }), [], "language not wanted");
  assert.deepEqual(otherCandidates("Ein turbulentes Haus", "de", { langs: ["en"], minLen: 4, common }), [], "German page words are not English");
});

test("other languages: ko particles, zh runs, vi words", () => {
  assert.deepEqual(otherCandidates("한국어를 공부합니다", "ko", { langs: ["ko"] }).map((x) => x.text), ["한국어", "공부합니다"]);
  assert.deepEqual(otherCandidates("我们学习中文很好", "zh", { langs: ["zh"] }).map((x) => x.text), [], "runs longer than 4 are skipped (no segmentation)");
  assert.deepEqual(otherCandidates("学习，中文。", "zh", { langs: ["zh"] }).map((x) => x.text), ["学习", "中文"]);
  assert.deepEqual(otherCandidates("学习", "ja", { langs: ["zh"] }), [], "Han read as Japanese without a zh hint");
  assert.deepEqual(otherCandidates("Tôi đang học tiếng Nhật", "vi", { langs: ["vi"], minLen: 4 }).map((x) => x.text), ["đang", "tiếng", "nhật"]);
});

test("pickCandidates: dedupe, notebook, ignore list, cap; extractCandidates per language", () => {
  const cands = [
    { lang: "en", text: "turbulent", sentence: "A turbulent sea." },
    { lang: "en", text: "resilience", sentence: "x" },
    { lang: "en", text: "turbulent", sentence: "Again turbulent." },
    { lang: "en", text: "markets", sentence: "y" },
    { lang: "ja", text: "経済", sentence: "z" },
  ];
  const r = pickCandidates(cands, { saved: new Set(["en:resilience"]), ignored: new Set(["en:markets"]) });
  assert.deepEqual(r.fresh.map((c) => [c.id, c.count, c.sentence]), [["en:turbulent", 2, "A turbulent sea."], ["ja:経済", 1, "z"]]);
  assert.deepEqual(r.saved, ["en:resilience"]);
  assert.equal(pickCandidates(cands, { max: 1 }).fresh.length, 1);

  const levels = levelsFrom({ 3: "経済" });
  const out = extractCandidates(
    { sentences: [{ t: "The turbulent markets.", h: "en" }], jaSentences: [{ t: "経済です。", h: "ja" }], jaTokens: [[{ surface: "経済", basic: "経済", pos: "名詞" }, { surface: "です", basic: "です", pos: "助動詞" }]] },
    { langs: ["ja", "en"], minLen: 4, jaLevel: 3 },
    { levels, common },
  );
  assert.deepEqual(out.map((c) => `${c.lang}:${c.text}@${c.sentence}`), ["ja:経済@経済です。", "en:turbulent@The turbulent markets."]);
  const enOnly = extractCandidates({ sentences: [{ t: "The turbulent markets.", h: "en" }], jaSentences: [{ t: "経済です。" }], jaTokens: [[{ surface: "経済", basic: "経済", pos: "名詞" }]] }, { langs: ["en"], minLen: 4 }, { levels, common });
  assert.ok(enOnly.every((c) => c.lang === "en"), "language setting excludes Japanese");
});

test("notebook filter by tag and by rule", () => {
  const items = [
    { id: "en:a", lang: "en", text: "a", status: "new", tags: ["nhk"], rules: ["r1"], firstSeen: 1 },
    { id: "en:b", lang: "en", text: "b", status: "new", tags: ["x"], firstSeen: 2 },
  ];
  assert.deepEqual(applyFilter(items, { tags: new Set(["nhk"]) }).map((i) => i.id), ["en:a"]);
  assert.deepEqual(applyFilter(items, { rules: new Set(["r1"]) }).map((i) => i.id), ["en:a"]);
  assert.deepEqual(applyFilter(items, { rules: new Set(["zz"]) }), []);
});

test("jaCandidates: tokens without POS (Intl.Segmenter fallback, Learning-JP missing) still give candidates", () => {
  const toks = jaSegments("私は毎日経済の本を読みます。コンピュータ");
  assert.ok(toks.length && toks.every((t) => t.pos === ""), "fallback tokens carry no POS");
  const got = jaCandidates(toks, { levels: null }).map((c) => c.text);
  assert.ok(got.includes("経済") && got.includes("コンピュータ"), got.join(","));
  assert.ok(!got.includes("は") && !got.includes("の"), "particles still dropped");
});
