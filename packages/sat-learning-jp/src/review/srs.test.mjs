import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeScheduler, toRecord, toCard, levelOf, statusAfter, buildQueue, newToday, checkAnswer, suggestGrade, choicesFor, cloze,
  modesFor, pickMode, fmtInterval, reviewStats, rng, Rating, State,
} from "./srs.js";

const T0 = new Date("2026-11-13T09:00:00").getTime();
const DAY = 86400000;

test("FSRS: a card survives the round trip through the compact record", async () => {
  const S = await makeScheduler({ retention: 0.9 });
  const r1 = S.review({ card: toCard(null, S, T0), grade: Rating.Good, now: new Date(T0) });
  const rec = toRecord(r1.card, "ja:勉強", "ja");
  assert.equal(rec.id, "ja:勉強");
  assert.equal(rec.key, "ja");
  assert.equal(rec.r, 1);
  assert.ok(rec.due > T0 + DAY, "Good on a new card → days later");
  const back = toCard(JSON.parse(JSON.stringify(rec)), S, T0);
  const r2 = S.review({ card: back, grade: Rating.Good, now: new Date(rec.due) });
  assert.ok(+r2.card.dueAt - rec.due > rec.due - T0, "second Good → a longer interval");
  assert.equal(r2.card.reps, 2);
  const again = S.review({ card: back, grade: Rating.Again, now: new Date(rec.due) });
  assert.equal(again.card.state, State.Relearning);
  assert.ok(+again.card.dueAt - rec.due < 3600000, "Again → back within the hour");
});

test("levels 1..5 from state and stability", () => {
  assert.equal(levelOf(null), 1);
  assert.equal(levelOf({ r: 0 }), 1);
  assert.equal(levelOf({ r: 3, st: State.Relearning, s: 20 }), 1);
  assert.equal(levelOf({ r: 1, st: State.Review, s: 2 }), 2);
  assert.equal(levelOf({ r: 2, st: State.Review, s: 5 }), 3);
  assert.equal(levelOf({ r: 3, st: State.Review, s: 15 }), 4);
  assert.equal(levelOf({ r: 4, st: State.Review, s: 45 }), 5);
});

test("vocab status follows the level", () => {
  assert.equal(statusAfter("new", 2), "learning");
  assert.equal(statusAfter("learning", 3), null);
  assert.equal(statusAfter("learning", 5), "known");
  assert.equal(statusAfter("known", 5), null);
  assert.equal(statusAfter("known", 1), "learning");
});

test("queue: due cards first (most overdue first), then new words up to the allowance", () => {
  const items = [
    { id: "a", lang: "ja", text: "a", status: "new", firstSeen: 3 },
    { id: "b", lang: "ja", text: "b", status: "learning", firstSeen: 1 },
    { id: "c", lang: "en", text: "c", status: "learning", firstSeen: 2 },
    { id: "d", lang: "en", text: "d", status: "new", firstSeen: 1 },
    { id: "e", lang: "en", text: "e", status: "known", firstSeen: 0 },
    { id: "f", lang: "en", text: "f", status: "learning", firstSeen: 0, tags: ["toeic"] },
  ];
  const cards = new Map([
    ["b", { id: "b", r: 2, due: T0 - DAY }],
    ["c", { id: "c", r: 2, due: T0 - 3 * DAY }],
    ["f", { id: "f", r: 1, due: T0 + DAY }],
  ]);
  const q = buildQueue(items, cards, { now: T0, limit: 10, newLeft: 1 });
  assert.deepEqual(q.due.map((x) => x.id), ["c", "b"]);
  assert.deepEqual(q.fresh.map((x) => x.id), ["d"], "oldest new word; known-without-review skipped; allowance 1");
  assert.deepEqual(q.counts, { due: 2, fresh: 2 });
  assert.deepEqual(buildQueue(items, cards, { now: T0, langs: ["ja"], newLeft: 5 }).due.map((x) => x.id), ["b"]);
  assert.equal(buildQueue(items, cards, { now: T0, includeKnown: true, newLeft: 5 }).fresh.length, 3);
  assert.deepEqual(buildQueue(items, cards, { now: T0, limit: 1, newLeft: 5 }).fresh, [], "limit reached by due cards");
  // explicit ids: not-yet-due cards and known words come too
  const pick = buildQueue(items, cards, { now: T0, ids: ["f", "e"], newLeft: 0 });
  assert.deepEqual([...pick.due, ...pick.fresh].map((x) => x.id).sort((a, b) => Number(a > b) - Number(a < b)), ["e", "f"]);
});

test("new words seen today, from the logs", () => {
  const logs = [
    { key: "a", at: T0, st: State.New },
    { key: "a", at: T0 + 60000, st: State.Learning },
    { key: "b", at: T0 - 2 * DAY, st: State.New },
    { key: "c", at: T0 + 1000, st: State.New },
  ];
  assert.equal(newToday(logs, T0 + 3600000), 2);
});

test("typed answers: forms, kana reading, one typo on a long word", () => {
  const ja = { lang: "ja", text: "勉強", reading: "べんきょう", forms: ["勉強する"] };
  assert.equal(checkAnswer("勉強", ja).ok, true);
  assert.equal(checkAnswer("ベンキョウ", ja).ok, true, "katakana typed for a hiragana reading");
  assert.equal(checkAnswer(" 勉強する ", ja).ok, true);
  assert.equal(checkAnswer("勉学", ja).ok, false);
  const en = { lang: "en", text: "pronunciation", forms: [] };
  assert.deepEqual(checkAnswer("Pronunciation.", en), { ok: true, close: false, expected: "pronunciation" });
  assert.deepEqual(checkAnswer("pronounciation", en), { ok: true, close: true, expected: "pronunciation" });
  assert.equal(checkAnswer("pronounce", en).ok, false);
  assert.equal(checkAnswer("", en).ok, false);
  assert.equal(checkAnswer("cot", { lang: "en", text: "cat" }).ok, false, "no typo allowance on short words");
});

test("suggested grade", () => {
  assert.equal(suggestGrade({ ok: false }), Rating.Again);
  assert.equal(suggestGrade({ ok: true, close: true }), Rating.Hard);
  assert.equal(suggestGrade({ ok: true, hinted: true }), Rating.Hard);
  assert.equal(suggestGrade({ ok: true, ms: 9000 }), Rating.Good);
  assert.equal(suggestGrade({ ok: true, ms: 2500 }), Rating.Easy);
});

test("multiple choice: right meaning + distinct others, same language first", () => {
  const it = { id: "x", lang: "ja", meaning: "học" };
  const pool = [
    it,
    { id: "1", lang: "ja", meaning: "ăn" },
    { id: "2", lang: "ja", meaning: "Học" },
    { id: "3", lang: "en", meaning: "uống" },
    { id: "4", lang: "ja", meaning: "ngủ" },
    { id: "5", lang: "ja", meaning: "" },
  ];
  const c = choicesFor(it, pool, rng(7));
  assert.equal(c.options.length, 4);
  assert.equal(c.options[c.answer], "học");
  assert.equal(new Set(c.options.map((o) => o.toLowerCase())).size, 4, "no duplicate meaning");
  assert.ok(c.options.includes("ăn") && c.options.includes("ngủ") && c.options.includes("uống"));
  assert.equal(choicesFor({ id: "y", lang: "ja", meaning: "" }, pool), null);
  assert.equal(choicesFor(it, [it, pool[1]]), null, "not enough other meanings");
});

test("cloze: blanks the word or one of its forms", () => {
  assert.deepEqual(cloze("I love the pronunciation here.", { lang: "en", text: "pronunciation" }), { before: "I love the ", blank: "pronunciation", after: " here." });
  assert.deepEqual(cloze("Running fast", { lang: "en", text: "run", forms: ["running"] }), { before: "", blank: "Running", after: " fast" });
  assert.equal(cloze("a rerun", { lang: "en", text: "run" }), null, "not inside another word");
  assert.deepEqual(cloze("毎日日本語を勉強しています。", { lang: "ja", text: "勉強する", forms: ["勉強"] }), { before: "毎日日本語を", blank: "勉強", after: "しています。" });
  assert.equal(cloze("", { lang: "en", text: "x" }), null);
});

test("modes and mode choice", () => {
  const it = { lang: "en", text: "cat", meaning: "con mèo" };
  assert.deepEqual(modesFor(it, { choices: { options: [] }, sentence: "" }), ["flip", "choice", "type", "listen"]);
  assert.deepEqual(modesFor({ lang: "vi", text: "x" }, { choices: null, sentence: "" }), ["flip"]);
  assert.equal(pickMode("mix", ["flip", "choice"], { fresh: true }), "flip");
  assert.equal(pickMode("mix", ["flip", "choice"], { rand: () => 0.9 }), "choice");
  assert.equal(pickMode("type", ["flip", "choice"]), "flip", "wanted mode not possible → flip");
  assert.equal(pickMode("mix", ["flip"]), "flip");
});

test("intervals in words", () => {
  assert.equal(fmtInterval(60000), "1 phút");
  assert.equal(fmtInterval(10 * 60000), "10 phút");
  assert.equal(fmtInterval(5 * 3600000), "5 giờ");
  assert.equal(fmtInterval(4.4 * DAY), "4 ngày");
  assert.equal(fmtInterval(92 * DAY), "3 tháng");
  assert.equal(fmtInterval(548 * DAY), "1,5 năm");
});

test("stats: levels, due today / tomorrow, reviews per day, streak", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  const cards = new Map([
    ["a", { id: "a", r: 3, st: State.Review, s: 40, due: T0 - 1000 }],
    ["b", { id: "b", r: 1, st: State.Review, s: 2, due: T0 + DAY }],
    ["c", { id: "c", r: 2, st: State.Review, s: 12, due: T0 + 10 * DAY }],
  ]);
  const logs = [
    { key: "a", at: T0, g: 3 },
    { key: "b", at: T0 - DAY, g: 1 },
    { key: "b", at: T0 - DAY + 1000, g: 3 },
    { key: "c", at: T0 - 3 * DAY, g: 3 },
  ];
  const st = reviewStats(items, cards, logs, { now: T0, days: 7 });
  assert.deepEqual(st.levels, [1, 1, 0, 1, 1]);
  assert.equal(st.due, 1);
  assert.equal(st.dueTomorrow, 1);
  assert.equal(st.done, 4);
  assert.equal(st.accuracy, 0.75);
  assert.equal(st.streak, 2, "today + yesterday; the day before had none");
  assert.equal(st.daily.at(-1).n, 1);
});
