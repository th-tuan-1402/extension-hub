import { test } from "node:test";
import assert from "node:assert/strict";
import { firstHanviet, kanjiIn, runHanviet, hanvietSegments, createHanvietCache } from "./hanviet.js";

test("cache: batches, persists, remembers kanji Mazii doesn't know, no refetch", async () => {
  const calls = [];
  let saved = null;
  const c = createHanvietCache({
    load: async () => ({ 学: "HỌC" }),
    save: async (o) => (saved = o),
    fetch: async (q) => {
      calls.push(q);
      return [...q].filter((k) => k !== "〇").map((k) => ({ kanji: k, hanviet: { 勉: "MIỄN", 強: "CƯỜNG, CƯỠNG", 校: "GIÁO, HIỆU" }[k] ?? "X" }));
    },
    batch: 2,
    gap: 1,
    saveMs: 1,
  });
  assert.equal(await c.want(["学"]), true);
  assert.deepEqual(calls, [], "persisted kanji are not fetched");
  assert.equal(await c.want(["勉", "強", "校"], 2000), true);
  assert.deepEqual(calls, ["勉強", "校"], "batches of `batch` kanji");
  assert.equal(c.get("強"), "CƯỜNG");
  await c.want(["〇"], 2000);
  assert.equal(c.get("〇"), "", "asked once, stored as none");
  await c.want(["勉", "〇"]);
  assert.equal(calls.length, 3, "no refetch");
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(saved, { 学: "HỌC", 勉: "MIỄN", 強: "CƯỜNG", 校: "GIÁO", "〇": "" });
});

test("cache: a failing endpoint is not retried in the same session, error kept", async () => {
  let n = 0;
  const c = createHanvietCache({ load: async () => ({}), save: async () => {}, fetch: async () => (n++, Promise.reject(new Error("HTTP 500"))), gap: 1 });
  await c.want(["学"], 1000);
  await c.want(["学"], 1000);
  assert.equal(n, 1);
  assert.equal(c.get("学"), undefined);
  assert.equal(c.isFailed("学"), true);
  assert.equal(c.lastError, "HTTP 500");
});

test("cache: a slow endpoint → want() gives up after `wait`, keeps fetching", async () => {
  let release;
  const c = createHanvietCache({ load: async () => ({}), save: async () => {}, fetch: () => new Promise((ok) => (release = () => ok([{ kanji: "学", hanviet: "HỌC" }]))) });
  assert.equal(await c.want(["学"], 30), false);
  release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.get("学"), "HỌC");
});

const HV = { 勉: "MIỄN", 強: "CƯỜNG", 食: "THỰC", 人: "NHÂN", 学: "HỌC", 校: "GIÁO", 込: "" };
const hvOf = (c) => HV[c];

test("first Hán Việt reading of a Mazii kanji entry", () => {
  assert.equal(firstHanviet("GIÁO, HIỆU, HÀO"), "GIÁO");
  assert.equal(firstHanviet("học"), "HỌC");
  assert.equal(firstHanviet(""), "");
  assert.equal(firstHanviet(null), "");
});

test("kanji needed by some texts (unique, 々 excluded)", () => {
  assert.deepEqual(kanjiIn(["人々は勉強", "勉強する"]), ["人", "勉", "強"]);
});

test("word Hán Việt = per-kanji readings joined; 々 repeats; unknown → missing", () => {
  assert.deepEqual(runHanviet("勉強", hvOf), { ann: "MIỄN CƯỜNG", missing: false });
  assert.deepEqual(runHanviet("人々", hvOf), { ann: "NHÂN NHÂN", missing: false });
  assert.deepEqual(runHanviet("勉X強", (c) => (c === "X" ? undefined : hvOf(c))), { ann: "", missing: true });
  assert.deepEqual(runHanviet("込", hvOf), { ann: "", missing: false });
});

test("segments on token boundaries; kana parts get none", () => {
  const text = "勉強を食べる";
  const tokens = [
    { surface: "勉強", basic: "勉強", start: 0, end: 2 },
    { surface: "を", basic: "を", start: 2, end: 3 },
    { surface: "食べる", basic: "食べる", start: 3, end: 6 },
  ];
  assert.deepEqual(hanvietSegments(text, tokens, hvOf), {
    segs: [{ text: "勉強", ann: "MIỄN CƯỜNG", key: "勉強" }, { text: "を" }, { text: "食", ann: "THỰC", key: "食べる" }, { text: "べる" }],
    missing: false,
  });
});

test("token boundaries split adjacent kanji words", () => {
  const tokens = [
    { surface: "学校", basic: "学校", start: 0, end: 2 },
    { surface: "勉強", basic: "勉強", start: 2, end: 4 },
  ];
  const { segs } = hanvietSegments("学校勉強", tokens, hvOf);
  assert.deepEqual(segs.map((s) => [s.text, s.ann]), [["学校", "HỌC GIÁO"], ["勉強", "MIỄN CƯỜNG"]]);
});

test("no tokenizer → kanji runs; not-yet-loaded kanji reported as missing", () => {
  const r = hanvietSegments("学校で勉強", null, hvOf);
  assert.deepEqual(r.segs.map((s) => [s.text, s.ann ?? null]), [["学校", "HỌC GIÁO"], ["で", null], ["勉強", "MIỄN CƯỜNG"]]);
  const m = hanvietSegments("学生", null, hvOf);
  assert.equal(m.missing, true);
  assert.deepEqual(m.segs, [{ text: "学生" }]);
});
