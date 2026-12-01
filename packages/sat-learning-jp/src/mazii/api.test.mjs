import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildRequest,
  parseResponse,
  normalizeWords,
  normalizeKanji,
  kanjiGloss,
  kanjiOf,
  webUrl,
  joinUrl,
  MaziiError,
} from "./api.js";
import { kindLabel } from "./kinds.js";
import meta from "./meta.js";

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const D = meta.defaults;

test("buildRequest: word search with defaults + secret header", () => {
  const { url, init } = buildRequest(D, "word", "学校", { secret: "S3", token: "T" });
  assert.equal(url, "https://mazii.net/api/search/word/v3");
  assert.equal(init.method, "POST");
  assert.deepEqual(JSON.parse(init.body), { dict: "javi", query: "学校", page: 1 });
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.headers["x-no-encryption"], "S3");
  assert.equal(init.headers.Authorization, undefined, "token only when sendAuth");
});

test("buildRequest: kanji path, jaen, custom base/headers, auth opt-in", () => {
  const cfg = { ...D, dict: "jaen", baseUrl: "http://localhost:9/x/", kanjiPath: "/k", headers: { "X-A": "1" }, sendAuth: true };
  const { url, init } = buildRequest(cfg, "kanji", "学", { token: "T" });
  assert.equal(url, "http://localhost:9/k");
  assert.equal(JSON.parse(init.body).dict, "jaen");
  assert.equal(init.headers["X-A"], "1");
  assert.equal(init.headers["Content-Type"], "application/json", "added when missing");
  assert.equal(init.headers.Authorization, "T");
  assert.equal(init.headers["x-no-encryption"], undefined, "no empty secret header");
});

test("buildRequest: relative path keeps base path; bad base → config error", () => {
  assert.equal(joinUrl("http://h:1/mock", "api/w"), "http://h:1/mock/api/w");
  assert.throws(() => buildRequest({ ...D, baseUrl: "not a url" }, "word", "x"), (e) => e instanceof MaziiError && e.code === "config");
  assert.throws(() => joinUrl("ftp://h", "/x"), (e) => e.code === "config");
});

test("parseResponse: encrypted / http / auth / non-JSON / ok", () => {
  assert.throws(() => parseResponse(200, fx("encrypted.json")), (e) => e.code === "encrypted" && /x-no-encryption/.test(e.message));
  assert.throws(() => parseResponse(500, "oops"), (e) => e.code === "http" && e.status === 500);
  assert.throws(() => parseResponse(401, "{}"), (e) => e.code === "auth");
  assert.throws(() => parseResponse(200, "<html>"), (e) => e.code === "format");
  assert.throws(() => parseResponse(200, '{"status":403,"message":"no"}'), (e) => e.code === "auth");
  assert.equal(parseResponse(200, '{"status":200,"data":{"words":[]}}').status, 200);
});

test("normalizeWords: real 学校 response", () => {
  const words = normalizeWords(JSON.parse(fx("word-gakkou.javi.json")));
  assert.equal(words.length, 1, "suggestWords are not results");
  const w = words[0];
  assert.equal(w.word, "学校");
  assert.equal(w.phonetic, "がっこう");
  assert.equal(w.hanviet, "HỌC GIÁO");
  assert.equal(w.level, "N5");
  assert.equal(w.meanings[0].mean, "trường học");
  assert.equal(w.meanings[0].kind, "n");
  assert.equal(w.meanings[0].kindLabel, "danh từ");
  assert.equal(w.meanings[0].examples.length, 2);
  assert.deepEqual(Object.keys(w.meanings[0].examples[0]), ["ja", "reading", "mean"]);
  assert.match(w.meanings[0].examples[0].ja, /^学校で/);
  assert.match(w.meanings[0].examples[0].mean, /trường/);
});

test("normalizeWords: limits, composite kinds, jaen keeps codes, empty, changed shape", () => {
  const json = JSON.parse(fx("word-taberu.javi.json"));
  const [w] = normalizeWords(json, { maxExamples: 0 });
  assert.equal(w.word, "食べる");
  assert.equal(w.meanings[0].kindLabel, "động từ nhóm 2, tha động từ");
  assert.equal(w.meanings[0].examples.length, 0);
  assert.equal(normalizeWords(json, { dict: "jaen" })[0].hanviet, "");
  assert.deepEqual(normalizeWords({ status: 200, data: { words: [], suggestWords: [] } }), []);
  assert.throws(() => normalizeWords({ status: 200, results: [] }), (e) => e.code === "format");
  const many = { data: { words: [{ word: "a", means: Array.from({ length: 9 }, (_, i) => ({ mean: `m${i}`, kind: "n" })) }, { word: "b", means: [] }, { word: "c", means: [] }] } };
  const out = normalizeWords(many, { maxWords: 2, maxMeanings: 3 });
  assert.equal(out.length, 2);
  assert.equal(out[0].meanings.length, 3);
});

test("normalizeKanji: real 学校 kanji response (Hán Việt)", () => {
  const k = normalizeKanji(JSON.parse(fx("kanji-gakkou.javi.json")));
  assert.deepEqual(
    k.map((x) => [x.kanji, x.hanviet, x.on, x.kun]),
    [
      ["学", "HỌC", "ガク", "まな.ぶ"],
      ["校", "GIÁO, HIỆU, HÀO", "コウ キョウ", ""],
    ],
  );
  assert.equal(k[0].mean, "trường học; cơ sở giáo dục · học; nghiên cứu; người học · tri thức được hệ thống hóa");
  assert.equal(k[1].strokes, 10);
  assert.ok(!k[1].mean.includes("<i>") && !k[1].mean.includes("VD:"));
  assert.throws(() => normalizeKanji({ data: {} }), (e) => e.code === "format");
});

test("helpers: kanjiGloss, kanjiOf, webUrl, kindLabel", () => {
  assert.equal(kanjiGloss("1. a;\nVD: x\n2. <b>b</b>\n3. c\n4. d"), "a · b · c");
  assert.equal(kanjiOf("勉強する人々"), "勉強人");
  assert.equal(kanjiOf("たべる"), "");
  assert.equal(webUrl(D, "学校"), "https://mazii.net/vi-VN/search/word/javi/%E5%AD%A6%E6%A0%A1");
  assert.equal(kindLabel("adj-na"), "tính từ đuôi な");
  assert.equal(kindLabel("weird-code"), "weird-code");
  assert.equal(kindLabel("v5k, vi", "jaen"), "v5k, vi");
  assert.equal(kindLabel(""), "");
});

test("meta defaults: no secret value shipped, sync-size small", () => {
  assert.equal(D.secretHeader, "x-no-encryption");
  assert.ok(!JSON.stringify(D).match(/[A-Za-z0-9]{24,}/), "no long opaque values in defaults");
  assert.ok(JSON.stringify(D).length < 2000);
});
