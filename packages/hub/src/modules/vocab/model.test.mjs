import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizeText, itemId, deinflect, wordsOf, buildLatinIndex, matchLatin, jaKey, buildCjkIndex, findCjk, tokenConfirms,
  resolveOverlaps, sentenceAround, kindOf, shapeItem, cleanPatch, sightingId, shapeSighting, capSightings, statsOf,
  applyFilter, toCsv, cardOf, ankiNote, toJson, notebookMatcher,
} from "./model.js";

test("normalizeText / itemId", () => {
  assert.equal(normalizeText("  “Running,”  ", "en"), "running");
  assert.equal(normalizeText("Don’t   Stop!", "en"), "don't stop");
  assert.equal(normalizeText("「食べる」", "ja"), "食べる");
  assert.equal(normalizeText("ｶﾀｶﾅ", "ja"), "カタカナ"); // NFKC half-width → full-width
  assert.equal(itemId("en", "Fox"), "en:fox");
  assert.equal(itemId("ja", " 読む。"), "ja:読む");
  assert.equal(itemId("", "x"), "und:x");
});

test("deinflect: simple English inflections", () => {
  const has = (w, lemma) => assert.ok(deinflect(w).has(lemma), `${w} → ${lemma}: ${[...deinflect(w)]}`);
  has("foxes", "fox");
  has("cats", "cat");
  has("studies", "study");
  has("watched", "watch");
  has("used", "use");
  has("stopped", "stop");
  has("carried", "carry");
  has("making", "make");
  has("running", "run");
  has("walking", "walk");
  has("lying", "lie");
  has("dog's", "dog");
  has("dogs'", "dog");
  has("Fox", "fox");
  assert.ok(!deinflect("glass").has("glas"), "no -s strip after ss");
  assert.ok(!deinflect("is").has("i"), "no 1-letter stems");
});

test("wordsOf keeps inner apostrophes and hyphens", () => {
  assert.deepEqual(wordsOf("It's a well-known café."). map((t) => t.w), ["It's", "a", "well-known", "café"]);
});

test("matchLatin: words, inflections, phrases, case, non-English exact", () => {
  const idx = buildLatinIndex([
    { id: "en:fox", lang: "en", text: "fox" },
    { id: "en:take off", lang: "en", text: "take off" },
    { id: "en:study", lang: "en", text: "study" },
    { id: "fr:chat", lang: "fr", text: "chat" },
    { id: "ja:x", lang: "ja", text: "読む" }, // ignored here
  ]);
  const text = "Two Foxes studied. The plane takes off, then took off. Fox's den. Les chats. A chat. Foxy.";
  const m = matchLatin(text, idx);
  const got = m.map((x) => `${x.id}=${x.surface}`);
  assert.deepEqual(got, ["en:fox=Foxes", "en:study=studied", "en:take off=takes off", "en:fox=Fox's", "fr:chat=chat"]);
  assert.equal(text.slice(m[0].start, m[0].end), "Foxes");
  // phrase words must be adjacent (whitespace only)
  assert.equal(matchLatin("take, off", idx).length, 0);
  assert.equal(matchLatin("fox", idx, { max: 0 }).length, 0);
});

test("matchLatin: longest phrase wins, saved forms match", () => {
  const idx = buildLatinIndex([
    { id: "en:look", lang: "en", text: "look" },
    { id: "en:look up to", lang: "en", text: "look up to" },
    { id: "en:went", lang: "en", text: "go", forms: ["went"] },
  ]);
  const m = matchLatin("I looked up to her. We went home. Look!", idx);
  assert.deepEqual(m.map((x) => `${x.id}=${x.surface}`), ["en:look up to=looked up to", "en:went=went", "en:look=Look"]);
});

test("jaKey: stems for verbs / i-adjectives, full lemma otherwise", () => {
  assert.equal(jaKey({ text: "読む", pos: "動詞" }), "読");
  assert.equal(jaKey({ text: "食べる", pos: "動詞" }), "食べ");
  assert.equal(jaKey({ text: "高い", pos: "形容詞" }), "高");
  assert.equal(jaKey({ text: "する", pos: "動詞" }), "する"); // kana stem too short
  assert.equal(jaKey({ text: "学校", pos: "名詞" }), "学校");
  assert.equal(jaKey({ text: "日本語を勉強", kind: "phrase" }), "日本語を勉強");
});

test("findCjk + tokenConfirms: inflected Japanese verb, nouns, exact phrases", () => {
  const items = [
    { id: "ja:読む", lang: "ja", text: "読む", kind: "word", pos: "動詞" },
    { id: "ja:学校", lang: "ja", text: "学校", kind: "word", pos: "名詞" },
    { id: "ja:お願いします", lang: "ja", text: "お願いします", kind: "phrase" },
    { id: "zh:学习", lang: "zh", text: "学习", kind: "phrase" },
  ];
  const idx = buildCjkIndex(items);
  const text = "本を読んだ。学校でお願いします。学习";
  const c = findCjk(text, idx);
  assert.deepEqual(c.map((x) => `${x.id}@${x.start}:${x.confirm}`), ["ja:読む@2:true", "ja:学校@6:true", "ja:お願いします@9:false", "zh:学习@16:false"]);
  // tokenizer says 読ん (basic 読む) starts at the candidate → confirmed
  assert.ok(tokenConfirms({ surface: "読ん", basic: "読む", start: 2 }, { offset: 2 }, items[0]));
  assert.ok(!tokenConfirms({ surface: "読書", basic: "読書", start: 2 }, { offset: 2 }, items[0]), "other word with same first kanji");
  assert.ok(!tokenConfirms({ surface: "読ん", basic: "読む", start: 1 }, { offset: 2 }, items[0]), "token must start at candidate");
  assert.ok(!tokenConfirms(null, { offset: 0 }, items[0]));
});

test("resolveOverlaps keeps earliest then longest", () => {
  const r = resolveOverlaps([
    { start: 5, end: 8, id: "b" },
    { start: 0, end: 4, id: "a" },
    { start: 5, end: 12, id: "c" },
    { start: 10, end: 14, id: "d" },
  ]);
  assert.deepEqual(r.map((x) => x.id), ["a", "c"]);
});

test("sentenceAround stays in the sentence and caps length", () => {
  const t = "First one. The quick brown fox jumps. Last one!";
  const i = t.indexOf("fox");
  assert.equal(sentenceAround(t, i, i + 3), "The quick brown fox jumps.");
  const ja = "昨日は雨でした。今日は本を読んだ。明日は晴れ。";
  const j = ja.indexOf("読");
  assert.equal(sentenceAround(ja, j, j + 2), "今日は本を読んだ。");
  const long = "a ".repeat(400) + "word" + " b".repeat(400);
  const k = long.indexOf("word");
  const s = sentenceAround(long, k, k + 4, 200);
  assert.ok(s.length <= 200 && s.includes("word"), s.length);
});

test("kindOf / shapeItem: compact record", () => {
  assert.equal(kindOf({ lang: "en", text: "fox" }), "word");
  assert.equal(kindOf({ lang: "en", text: "take off" }), "phrase");
  assert.equal(kindOf({ lang: "ja", text: "読む", pos: "動詞" }), "word");
  assert.equal(kindOf({ lang: "ja", text: "日本語を勉強" }), "phrase");
  const rec = shapeItem(
    { text: "読む", surface: "読み", reading: "よみ", pos: "動詞,自立", lang: "ja", sentence: "x".repeat(500), url: "https://e.com/a" },
    { meaning: "đọc", hanviet: "ĐỘC", reading: "よむ" },
    1000,
  );
  assert.deepEqual(rec, {
    id: "ja:読む", lang: "ja", text: "読む", kind: "word", forms: ["読み"], status: "new", tags: [], firstSeen: 1000,
    pos: "動詞,自立", reading: "よむ", hanviet: "ĐỘC", meaning: "đọc", url: "https://e.com/a", sentence: "x".repeat(199) + "…",
  });
  // the surface reading is not the lemma's reading → dropped without a snapshot
  assert.equal(shapeItem({ text: "読む", surface: "読み", reading: "よみ", lang: "ja", pos: "動詞" }).reading, undefined);
  const en = shapeItem({ text: "Foxes", surface: "Foxes", lang: "en", status: "learning" }, { ipa: "/fɑks/" });
  assert.equal(en.id, "en:foxes");
  assert.equal(en.status, "learning");
  assert.deepEqual(en.forms, []);
  assert.ok(JSON.stringify(rec).length < 900);
});

test("cleanPatch only lets editable fields through", () => {
  assert.deepEqual(cleanPatch({ status: "known", tags: "#jlpt, n3 ,, jlpt", id: "x", text: "y", note: "ok" }), { status: "known", tags: ["jlpt", "n3"], note: "ok" });
  assert.deepEqual(cleanPatch({ status: "bogus" }), {});
});

test("sightings: deterministic id, count, local only, cap per item", () => {
  const a = sightingId("en:fox", "https://e.com/a", "");
  assert.equal(a, sightingId("en:fox", "https://e.com/a", ""));
  assert.notEqual(a, sightingId("en:fox", "https://e.com/a", "https://f.com/frame"));
  const s1 = shapeSighting(null, { itemId: "en:fox", pageKey: "https://e.com/a", url: "https://e.com/a?utm_source=x", title: "T", site: "e.com", sentence: "A fox.", lang: "en", at: 5 });
  assert.equal(s1.count, 1);
  assert.equal(s1.syncExclude, true);
  assert.equal(s1.key, "en:fox");
  const s2 = shapeSighting(s1, { itemId: "en:fox", pageKey: "https://e.com/a", url: "https://e.com/a", site: "e.com", sentence: "", lang: "en", at: 9 });
  assert.equal(s2.count, 2);
  assert.equal(s2.sentence, "A fox.", "keeps the earlier sentence when none is given");
  assert.equal(s2.title, "T");
  const list = Array.from({ length: 25 }, (_, i) => ({ id: `s${i}`, at: i }));
  const { keep, drop } = capSightings(list, 20);
  assert.equal(keep.length, 20);
  assert.deepEqual(drop.map((x) => x.id).sort((a, b) => Number(a > b) - Number(a < b)), ["s0", "s1", "s2", "s3", "s4"]);
  const st = statsOf([{ ...s2 }, { key: "en:fox", count: 3, at: 20, site: "f.com" }, { key: "en:fox", deleted: true, count: 9 }]);
  assert.deepEqual({ ...st["en:fox"], sites: [...st["en:fox"].sites] }, { seenCount: 5, pages: 2, lastSeen: 20, sites: ["e.com", "f.com"] });
});

test("applyFilter: search, lang, status, site, date, sort", () => {
  const items = [
    { id: "en:fox", lang: "en", text: "fox", status: "new", meaning: "con cáo", firstSeen: 10, url: "https://www.a.com/x" },
    { id: "ja:読む", lang: "ja", text: "読む", status: "learning", reading: "よむ", firstSeen: 20, tags: ["n5"] },
    { id: "en:zebra", lang: "en", text: "zebra", status: "known", firstSeen: 30 },
  ];
  const stats = { "ja:読む": { seenCount: 4, sites: new Set(["b.jp"]) }, "en:zebra": { seenCount: 1, sites: new Set() } };
  const ids = (f) => applyFilter(items, f, stats).map((i) => i.id);
  assert.deepEqual(ids({}), ["en:zebra", "ja:読む", "en:fox"]);
  assert.deepEqual(ids({ q: "cáo" }), ["en:fox"]);
  assert.deepEqual(ids({ q: "よむ" }), ["ja:読む"]);
  assert.deepEqual(ids({ q: "N5" }), ["ja:読む"]);
  assert.deepEqual(ids({ langs: new Set(["en"]) }), ["en:zebra", "en:fox"]);
  assert.deepEqual(ids({ statuses: new Set(["learning", "new"]) }), ["ja:読む", "en:fox"]);
  assert.deepEqual(ids({ sites: new Set(["a.com"]) }), ["en:fox"]);
  assert.deepEqual(ids({ sites: new Set(["b.jp"]) }), ["ja:読む"]);
  assert.deepEqual(ids({ from: 15, to: 25 }), ["ja:読む"]);
  assert.deepEqual(ids({ sort: "alpha" }), ["en:fox", "en:zebra", "ja:読む"]);
  assert.deepEqual(ids({ sort: "seen" }), ["ja:読む", "en:zebra", "en:fox"]);
});

test("export: Anki CSV, card fields, JSON, AnkiConnect note", () => {
  const it = { id: "ja:読む", lang: "ja", text: "読む", status: "learning", reading: "よむ", hanviet: "độc", meaning: "đọc, xem", tags: ["n5 verbs"], sentence: "本を\"読んだ\"。", url: "https://b.jp/p" };
  const sis = [{ sentence: "later", url: "https://c.jp/", at: 9 }];
  const csv = toCsv([it], () => sis);
  const lines = csv.trim().split("\n");
  assert.equal(lines[2], "#columns:Front,Back,Reading,Sentence,Source,Tags");
  assert.equal(lines[4], `読む,"đọc, xem [độc]",よむ,"本を""読んだ""。",https://b.jp/p,n5_verbs lens-hub::learning lang::ja`);
  const bare = cardOf({ id: "en:fox", lang: "en", text: "fox", status: "new", ipa: "/fɑks/" }, sis);
  assert.deepEqual([bare.front, bare.back, bare.reading, bare.sentence, bare.source], ["fox", "", "/fɑks/", "later", "https://c.jp/"]);
  const j = JSON.parse(toJson([{ ...it, collection: "vocab.items", localAt: 1 }], () => sis));
  assert.equal(j.format, "lens-hub-vocab");
  assert.equal(j.items[0].localAt, undefined);
  assert.equal(j.items[0].sightings.length, 1);
  const note = ankiNote({ ...it, text: "<b>" }, { ankiDeck: "D", ankiModel: "Basic", ankiFront: "Front", ankiBack: "Back" });
  assert.equal(note.deckName, "D");
  assert.equal(note.fields.Front, "&lt;b&gt;");
  assert.match(note.fields.Back, /class="sentence">本を&quot;読んだ&quot;。/);
});

test("notebook filter for annotation layers (statuses, English inflections, Japanese lemma / forms)", () => {
  const items = [
    { id: "en:fox", lang: "en", text: "fox", kind: "word", status: "new" },
    { id: "en:lazy", lang: "en", text: "lazy", kind: "word", status: "known" },
    { id: "en:take off", lang: "en", text: "take off", kind: "phrase", status: "new" },
    { id: "ja:読む", lang: "ja", text: "読む", kind: "word", status: "learning", forms: ["読み"] },
  ];
  const en = notebookMatcher(items, { lang: "en", statuses: ["new", "learning"] });
  assert.equal(en({ key: "fox", surface: "fox" }), true);
  assert.equal(en({ key: "foxes", surface: "Foxes" }), true, "inflection of a saved word");
  assert.equal(en({ key: "lazy", surface: "lazy" }), false, "status not wanted");
  assert.equal(en({ key: "take", surface: "take" }), false, "phrases are not single words");
  assert.equal(en.size, 1);
  const ja = notebookMatcher(items, { lang: "ja", statuses: ["learning"] });
  assert.equal(ja({ key: "読む", surface: "読" }), true, "dictionary form of the token");
  assert.equal(ja({ key: "", surface: "読み" }), true, "saved surface form");
  assert.equal(ja({ key: "読書", surface: "読書" }), false);
  assert.equal(notebookMatcher(items, { lang: "ja", statuses: ["new"] }).size, 0);
});
