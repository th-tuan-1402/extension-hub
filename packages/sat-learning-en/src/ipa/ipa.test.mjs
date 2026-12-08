// Unit tests: ARPAbet → IPA, codec, derivation, dictionary lookup over the shipped data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { toIpa, encode, decode, SYMBOLS, parseShard, shardOf, wordsOf, normWord, derive } from "./ipa.js";
import { createDict, parseOnline, fillUrl } from "./dict.js";

const P = (s) => s.split(" ");
const DATA = new URL("./data/", import.meta.url);
const loadText = async (n) => readFileSync(new URL(`${n}.txt`, DATA), "utf8");

test("ARPAbet → IPA: vowels, consonants, stress at syllable onset", () => {
  const cases = [
    ["HH AH0 L OW1", "həˈloʊ"],
    ["K AH0 M P Y UW1 T ER0", "kəmˈpjutɚ"],
    ["EH1 K S T R AH0", "ˈɛkstrə"],
    ["AE1 B S T R AE2 K T", "ˈæbˌstrækt"],
    ["AH2 N D ER0 S T AE1 N D", "ˌʌndɚˈstænd"],
    ["B ER1 D", "bɝd"], // monosyllable: no stress mark
    ["S T R EH1 NG K TH", "strɛŋkθ"],
    ["V IH1 ZH AH0 N", "ˈvɪʒən"],
    ["HH AE1 P IY0", "ˈhæpi"],
    ["CH ER1 CH", "tʃɝtʃ"],
    ["JH AH1 JH", "dʒʌdʒ"],
    ["DH AH0", "ðə"],
    ["TH IH1 NG K", "θɪŋk"],
    ["SH UH1 G ER0", "ˈʃʊɡɚ"],
    ["Y EH1 S", "jɛs"],
    ["B OY1", "bɔɪ"],
    ["N AW1", "naʊ"],
    ["M AY1", "maɪ"],
    ["S EY1", "seɪ"],
    ["F AA1 DH ER0", "ˈfɑðɚ"],
    ["T AO1 K", "tɔk"],
    ["IH0 N AA1 F", "ɪˈnɑf"],
  ];
  for (const [arpa, ipa] of cases) assert.equal(toIpa(P(arpa)), ipa, arpa);
});

test("IPA style: length marks and ɹ", () => {
  const style = { lengthMarks: true, rhotic: "ɹ" };
  assert.equal(toIpa(P("F AA1 DH ER0"), style), "ˈfɑːðɚ");
  assert.equal(toIpa(P("B ER1 D"), style), "bɝːd");
  assert.equal(toIpa(P("HH AE1 P IY0"), style), "ˈhæpi"); // unstressed IY stays short
  assert.equal(toIpa(P("G R IY1 N"), style), "ɡɹiːn");
  assert.equal(toIpa(P("T UW1"), style), "tuː");
});

test("codec round-trips every symbol; unknown symbols throw", () => {
  assert.equal(SYMBOLS.length, 69);
  const code = encode(SYMBOLS);
  assert.equal(code.length, 69);
  assert.ok(!/[\t\n|]/.test(code));
  assert.deepEqual(decode(code), SYMBOLS);
  assert.throws(() => encode(["XX1"]));
  assert.throws(() => decode("\t"));
});

test("shards, word normalization, word splitting", () => {
  assert.equal(shardOf("hello"), "h");
  assert.equal(shardOf("'bout"), "_");
  const m = parseShard(`a\tAB|CD\nab\tEF\n`);
  assert.deepEqual(m.get("a"), ["AB", "CD"]);
  assert.equal(m.size, 2);
  // CRLF (git autocrlf checkout on Windows) must not leave "\r" in the last code
  const crlf = parseShard(`a\tAB|CD\r\nab\tEF\r\n`);
  assert.deepEqual(crlf.get("a"), ["AB", "CD"]);
  assert.deepEqual(crlf.get("ab"), ["EF"]);
  assert.equal(normWord("Don’t"), "don't");
  assert.deepEqual(wordsOf("The quick, brown fox!"), ["the", "quick", "brown", "fox"]);
  assert.deepEqual(wordsOf("well-known"), ["well", "known"]);
  assert.deepEqual(wordsOf("it’s 42"), ["it's"]);
  assert.deepEqual(wordsOf("東京"), []);
});

test("derive: inflections of a known stem", () => {
  const dict = { hope: ["HH OW1 P"], walk: ["W AO1 K"], plan: ["P L AE1 N"], want: ["W AA1 N T"], box: ["B AA1 K S"], happy: ["HH AE1 P IY0"], dog: ["D AO1 G"], fly: ["F L AY1"] };
  const get = (w) => dict[w]?.map(P);
  const ipa = (w) => {
    const d = derive(w, get);
    return d && toIpa(d.phones[0]);
  };
  assert.equal(ipa("hoped"), "hoʊpt");
  assert.equal(ipa("walked"), "wɔkt");
  assert.equal(ipa("planned"), "plænd");
  assert.equal(ipa("wanted"), "ˈwɑntɪd");
  assert.equal(ipa("boxes"), "ˈbɑksɪz");
  assert.equal(ipa("dogs"), "dɔɡz");
  assert.equal(ipa("dog's"), "dɔɡz");
  assert.equal(ipa("walks"), "wɔks");
  assert.equal(ipa("flies"), "flaɪz");
  assert.equal(ipa("hoping"), "ˈhoʊpɪŋ");
  assert.equal(ipa("happily"), "ˈhæpəli");
  assert.equal(ipa("happiness"), "ˈhæpinəs");
  assert.equal(derive("zzzing", get), null);
  assert.equal(derive("s", get), null);
});

test("shipped data: size and coverage", () => {
  const index = JSON.parse(readFileSync(new URL("index.json", DATA), "utf8"));
  assert.ok(index.words > 120000, `words ${index.words}`);
  const files = readdirSync(DATA).filter((f) => f.endsWith(".txt"));
  assert.deepEqual(files.map((f) => f.slice(0, -4)).sort((a, b) => Number(a > b) - Number(a < b)), index.shards);
  let words = 0;
  for (const f of files) {
    const text = readFileSync(new URL(f, DATA), "utf8");
    for (const [w, codes] of parseShard(text)) {
      words++;
      assert.equal(shardOf(w), f.slice(0, -4), w);
      for (const c of codes) decode(c); // every code decodes
    }
  }
  assert.equal(words, index.words);
});

test("dictionary lookup: words, variants, phrases, misses", async () => {
  const d = createDict({ loadText });
  const s = { maxWords: 5 };
  const r = await d.lookup("Pronunciation", s);
  assert.equal(r.phrase, false);
  assert.equal(r.words[0].src, "cmu");
  assert.ok(r.words[0].ipa.includes("prəˌnʌnsiˈeɪʃən"), r.words[0].ipa.join());
  assert.deepEqual((await d.lookup("either", s)).words[0].ipa, ["ˈiðɚ", "ˈaɪðɚ"]);
  assert.deepEqual((await d.lookup("either", { ...s, showVariants: false })).words[0].ipa, ["ˈiðɚ"]);
  assert.equal((await d.lookup("don’t", s)).words[0].ipa[0], "doʊnt");

  const ph = await d.lookup("the quick brown fox", s);
  assert.equal(ph.phrase, true);
  assert.deepEqual(ph.words.map((w) => w.ipa[0]), ["ðə", "kwɪk", "braʊn", "fɑks"]);

  assert.equal(await d.lookup("one two three four five six", s), null); // > maxWords
  assert.equal(await d.lookup("zxqvw", s), null); // unknown, online off
  assert.equal(await d.lookup("東京", s), null);
  const der = await d.lookup("rizzing", s);
  assert.equal(der.words[0].src, "derived");
  assert.equal((await d.lookup("rizzing", { ...s, derive: false })), null);
});

test("online fallback: used only for misses, cached, errors reported", async () => {
  let calls = 0;
  const d = createDict({
    loadText,
    fetchOnline: async (word, url) => {
      calls++;
      assert.equal(url, "https://x/{word}");
      if (word === "brokenword") throw new Error("HTTP 500");
      return { ipa: word === "zxqvw" ? ["ˈzɪkwəv"] : [] };
    },
  });
  const s = { maxWords: 5, online: true, onlineUrl: "https://x/{word}", webUrl: "https://w/{word}" };
  assert.equal((await d.lookup("hello", s)).words[0].src, "cmu");
  assert.equal(calls, 0);
  const r = await d.lookup("zxqvw", s);
  assert.equal(r.words[0].src, "online");
  assert.deepEqual(r.words[0].ipa, ["ˈzɪkwəv"]);
  await d.lookup("zxqvw", s);
  assert.equal(calls, 1, "cached");
  const e = await d.lookup("brokenword", s);
  assert.equal(e.error, "HTTP 500");
  assert.equal(e.web, "https://w/brokenword");
  assert.equal(await d.lookup("notfoundword", s), null); // 404-like empty result → nothing to show
});

test("parseOnline: dictionaryapi.dev JSON, US first, slashes stripped", () => {
  const json = [
    {
      phonetic: "/həˈləʊ/",
      phonetics: [
        { text: "/həˈləʊ/", audio: "https://x/hello-uk.mp3" },
        { text: "/həˈloʊ/", audio: "https://x/hello-us.mp3" },
      ],
    },
  ];
  assert.deepEqual(parseOnline(json), ["həˈloʊ", "həˈləʊ"]);
  assert.deepEqual(parseOnline({ title: "No Definitions Found" }), []);
  assert.deepEqual(parseOnline([{ phonetics: [{ text: "[tɛst]" }] }]), ["tɛst"]);
  assert.equal(fillUrl("https://a/{word}?q={word}", "a b"), "https://a/a%20b?q=a%20b");
});

test("annotation layer: word spans → segments, offline IPA for page words", async () => {
  const { wordSpans, ipaSegments } = await import("./ipa.js");
  const text = "The fox’s den, zxqvw!";
  const spans = wordSpans(text);
  assert.deepEqual(spans.map((s) => s.w), ["the", "fox's", "den", "zxqvw"]);
  const d = createDict({ loadText });
  const ipa = await d.offline(spans.map((s) => s.w), {});
  assert.equal(ipa.get("zxqvw"), null);
  const segs = ipaSegments(text, spans, (w) => ipa.get(w));
  assert.equal(segs.map((s) => s.text).join(""), text);
  const fox = segs.find((s) => s.key === "fox's");
  assert.equal(fox.text, "fox’s");
  assert.match(fox.ann, /^ˈ?f[ɑɔ]ks[ɪə]z$/);
  assert.ok(!segs.at(-1).ann && segs.at(-1).text.endsWith("zxqvw!"));
});
