// Unit tests: vendored engines' response parsing + Lens Hub normalization, using saved
// live responses (fixtures/, captured 2026-11-12). fetch is mocked — no network.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ENGINES, DEFAULT_ENDPOINTS, applyEndpoints, normalize, parseDictString, sameLang,
  sourceLangOf, siteUrl, translate, translateOnce, clearCache,
} from "./engines.js";
import GoogleTranslateTTS from "./vendor/tts/engine_google_tts.js";
import ky from "./vendor/shim/ky.js";
import { decode, escapeXml } from "./vendor/shim/misc.js";

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
const BING_PAGE = `<div data-iid="translator.5023"></div><script>var IG:"ABCDEF";params_AbusePreventionHelper = [1731400000000,"tok-123",3600000];</script>`;
const GOOGLE_PAGE = `<script>window.WIZ_global_data = {"FdrFJe":"-123","cfb2h":"boq_translate-webserver_2026","SNlM0e":"at-1"};</script>`;

/** routes: [ [substring of URL, body | (url, init) => body, status?] ] */
let routes = [];
let hits = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  hits.push({ url: u, init });
  const r = routes.find(([part]) => u.includes(part));
  if (!r) return new Response("no route", { status: 404 });
  const body = typeof r[1] === "function" ? r[1](u, init) : r[1];
  return new Response(body, { status: r[2] ?? 200, headers: { "set-cookie": "MUID=1; path=/" } });
};

beforeEach(() => {
  routes = [];
  hits = [];
  clearCache();
  applyEndpoints({});
});

test("google gtx: word → translation, structured dict, transliteration", async () => {
  routes = [["translate_a/single", fx("google-en.json")]];
  const r = await translateOnce("google", "hello", "auto", "vi");
  assert.deepEqual(r, {
    text: "Xin chào",
    detectedLang: "en",
    dict: [{ pos: "danh từ", terms: ["câu chào", "chào", "tiếng chào"] }],
    transliteration: "həˈlō",
  });
  const q = new URL(hits[0].url).searchParams;
  assert.equal(q.get("client"), "gtx");
  assert.equal(q.get("tl"), "vi");
  assert.deepEqual(q.getAll("dt"), ["rm", "bd", "t"]);
});

test("google gtx: sentence, no dict; kanji word detected as zh-CN", async () => {
  routes = [["translate_a/single", fx("google-ja-sentence.json")]];
  const r = await translateOnce("google", "私は毎日学校で日本語を勉強しています。先生は優しいです。", "ja", "vi");
  assert.equal(r.text, "Tôi học tiếng Nhật mỗi ngày ở trường. Thầy thật tốt bụng.");
  assert.equal(r.detectedLang, "ja");
  assert.equal(r.dict, undefined);
  routes = [["translate_a/single", fx("google-ja.json")]];
  const k = await translateOnce("google", "学校", "auto", "vi");
  assert.equal(k.text, "Trường học");
  assert.equal(k.detectedLang, "zh-CN");
});

test("googleGTX (te_lib): array response, entities decoded", async () => {
  routes = [["translate_a/t", fx("googleGTX-ja.json")]];
  assert.deepEqual(await translateOnce("googleGTX", "学校", "auto", "vi"), { text: "Trường học", detectedLang: "zh-CN" });
  routes = [["translate_a/t", JSON.stringify(["Tom &amp; Jerry &#39;s"])]];
  assert.equal((await translateOnce("googleGTX", "x", "en", "vi")).text, "Tom & Jerry 's");
  assert.ok(new URL(hits.at(-1).url).searchParams.get("tk"), "token sent");
});

test("googleV2 (batchexecute): parses the wrapped RPC payload", async () => {
  routes = [["batchexecute", fx("googleV2-en.txt")], ["translate.google.com", GOOGLE_PAGE]];
  const r = await translateOnce("googleV2", "hello", "en", "vi");
  assert.deepEqual(r, { text: "Xin chào", detectedLang: "en" });
  const rpc = hits.find((h) => h.url.includes("batchexecute"));
  assert.equal(new URL(rpc.url).searchParams.get("f.sid"), "-123");
});

test("bing: token scraped once, language codes mapped both ways", async () => {
  routes = [["ttranslatev3", fx("bing-ja.json")], ["bing.com/translator", BING_PAGE]];
  const r = await translateOnce("bing", "学校", "auto", "zh-CN");
  assert.equal(r.text, "trường học");
  assert.equal(r.detectedLang, "ja");
  const post = hits.find((h) => h.url.includes("ttranslatev3"));
  const body = new URLSearchParams(post.init.body);
  assert.equal(body.get("fromLang"), "auto-detect");
  assert.equal(body.get("to"), "zh-Hans");
  assert.equal(body.get("token"), "tok-123");
  assert.equal(new URL(post.url).searchParams.get("IG"), "ABCDEF");
  await translateOnce("bing", "hi", "en", "vi");
  assert.equal(hits.filter((h) => h.url.includes("/translator")).length, 1, "token cached");
});

test("yandex: lang pair and detected language", async () => {
  routes = [["tr.json/translate", fx("yandex-ja.json")]];
  const r = await translateOnce("yandex", "学校", "auto", "vi");
  assert.deepEqual(r, { text: "Trường học", detectedLang: "ja" });
  assert.equal(new URLSearchParams(hits[0].init.body).get("lang"), "vi");
});

test("normalize: empty result throws, dict string parsed, terms capped, NFC", () => {
  assert.equal(normalize({ targetText: "chào" }).text, "chào");
  assert.throws(() => normalize({ targetText: "  " }), /rỗng/);
  assert.deepEqual(normalize({ targetText: "a", dict: "noun: x, y\nverb: z", sourceLang: "en" }).dict, [
    { pos: "noun", terms: ["x", "y"] },
    { pos: "verb", terms: ["z"] },
  ]);
  const many = normalize({ targetText: "a", dictRaw: [{ pos: "n", terms: "abcdefgh".split("") }] });
  assert.equal(many.dict[0].terms.length, 6);
  assert.equal(normalize({ targetText: "a", sourceLang: null }, "ja").detectedLang, "ja");
  assert.deepEqual(parseDictString(""), []);
});

test("fallback: next engine on failure, cache, benched engine goes last", async () => {
  routes = [["translate_a/single", "boom", 500], ["translate_a/t", JSON.stringify(["Xin chào"])]];
  const a = await translate({ text: "hello", from: "en", to: "vi", engine: "google", fallback: ["googleGTX"] });
  assert.equal(a.engine, "googleGTX");
  assert.equal(a.text, "Xin chào");
  const n = hits.length;
  const b = await translate({ text: "hello", from: "en", to: "vi", engine: "google", fallback: ["googleGTX"] });
  assert.equal(b.engine, "googleGTX");
  assert.equal(hits.length, n, "served from cache, google benched → not retried");
  await assert.rejects(
    translate({ text: "x", from: "en", to: "vi", engine: "google", fallback: [] }),
    /Google: HTTP 500/,
  );
});

test("endpoints: overrides apply, blanks ignored, defaults restorable", async () => {
  assert.equal(DEFAULT_ENDPOINTS.google.translate, "https://translate.googleapis.com/translate_a/single");
  assert.equal(DEFAULT_ENDPOINTS.bing.tts, "https://www.bing.com/tfettts");
  assert.equal(DEFAULT_ENDPOINTS.googleTts.tts, "https://translate.googleapis.com/translate_tts");
  applyEndpoints({ google: { translate: "http://localhost:1/mock" }, bing: { token: "  " } });
  assert.equal(ENGINES.google.cls.endpoints.translate, "http://localhost:1/mock");
  assert.equal(ENGINES.bing.cls.endpoints.token, DEFAULT_ENDPOINTS.bing.token);
  routes = [["localhost:1/mock", fx("google-en.json")]];
  assert.equal((await translateOnce("google", "hello", "en", "vi")).text, "Xin chào");
  applyEndpoints({});
  assert.equal(ENGINES.google.cls.endpoints.translate, DEFAULT_ENDPOINTS.google.translate);
});

test("helpers: sameLang, sourceLangOf, siteUrl", () => {
  assert.ok(sameLang("zh-CN", "zh"));
  assert.ok(sameLang("iw", "he"));
  assert.ok(!sameLang("vi", "en"));
  assert.ok(!sameLang("", "vi"));
  assert.equal(sourceLangOf({ lang: "ja", text: "食べる" }), "ja");
  assert.equal(sourceLangOf({ lang: "ja", text: "学校", sentence: "学校に行く" }), "ja");
  assert.equal(sourceLangOf({ lang: "ja", text: "学校", sentence: "学校很大" }), "auto");
  assert.equal(sourceLangOf({ lang: "en", text: "hello" }), "auto");
  assert.equal(siteUrl("google", "a b", "auto", "vi"), "https://translate.google.com/?sl=auto&tl=vi&text=a%20b&op=translate");
});

test("google TTS: sentences split, long ones chunked under the 200-char limit", () => {
  const long = "word ".repeat(100).trim();
  const parts = GoogleTranslateTTS.splitText(`Hi there. W${long}`, "en");
  assert.equal(parts[0], "Hi there. ");
  assert.ok(parts.every((p) => p.length <= 181), parts.map((p) => p.length).join(","));
  assert.equal(parts.join(""), `Hi there. W${long}`);
});

test("shims: ky appends searchParams + throws HTTPError; decode; escapeXml", async () => {
  routes = [["example.test/ok", "{\"a\":1}"], ["example.test/bad", "x", 429]];
  assert.deepEqual(await ky("https://example.test/ok?x=1", { searchParams: { y: 2 } }).json(), { a: 1 });
  assert.equal(hits[0].url, "https://example.test/ok?x=1&y=2");
  await assert.rejects(ky.post("https://example.test/bad").text(), (e) => e.name === "HTTPError" && e.response.status === 429);
  assert.equal(decode("&lt;b&gt; &#x41;&#66; &amp;amp; &unknown;"), "<b> AB &amp; &unknown;");
  assert.equal(escapeXml(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&apos;");
});
