import { test } from "node:test";
import assert from "node:assert/strict";
import { layersOf, layerConfig, mergeLayers, rangesOf, placeAnns, hasAnnotation } from "./layers.js";

test("layerConfig: replace only for layers that declare replaceable", () => {
  const s = { layers: { a: { replace: true }, b: { replace: true } } };
  assert.equal(layerConfig({ id: "a", lang: "en", method: "m", replaceable: true }, s).replace, true);
  assert.equal(layerConfig({ id: "b", lang: "en", method: "m" }, s).replace, false);
  assert.equal(layerConfig({ id: "c", lang: "en", method: "m", replaceable: true }, s).replace, false);
});

const META = {
  core: { id: "core" },
  ipa: { id: "ipa", title: "IPA", annotationLayers: [{ id: "en.ipa", lang: "en", method: "ipaLayer", filter: { notebook: true } }] },
  mazii: { id: "mazii", annotationLayers: [{ id: "ja.hanviet", lang: "ja", method: "hv", order: 20, position: "under", defaultOn: false }] },
  furigana: {
    id: "furigana",
    annotationLayers: [
      { id: "ja.reading", lang: "ja", method: "r", order: 10, options: [{ key: "mode", type: "choice", default: "hiragana" }, { key: "colorEnabled", type: "switch", default: false }] },
      { id: "bad" },
    ],
  },
};

test("layersOf: flat, owned, sorted by language then order, invalid entries dropped", () => {
  const l = layersOf(META);
  assert.deepEqual(l.map((x) => [x.id, x.module]), [["ja.reading", "furigana"], ["ja.hanviet", "mazii"], ["en.ipa", "ipa"]]);
  assert.equal(l[0].position, "over");
});

test("layerConfig: meta defaults + user overrides", () => {
  const [reading, hv, ipa] = layersOf(META);
  assert.deepEqual(layerConfig(reading, {}), {
    on: true, position: "over", hoverOnly: false, replace: false, unselectable: true, notebook: false, statuses: ["new", "learning"],
    opts: { mode: "hiragana", colorEnabled: false },
  });
  assert.deepEqual(layerConfig(reading, { layers: { "ja.reading": { opts: { mode: "romaji" } } } }).opts, { mode: "romaji", colorEnabled: false }, "layer options: meta defaults + stored");
  assert.deepEqual(layerConfig(hv, {}).opts, {});
  assert.equal(layerConfig(hv, {}).on, false);
  assert.equal(layerConfig(hv, {}).position, "under");
  assert.equal(layerConfig(ipa, {}).notebook, true, "IPA: only notebook words by default");
  const c = layerConfig(reading, { layers: { "ja.reading": { hoverOnly: true, position: "sideways", statuses: "x" } } });
  assert.equal(c.hoverOnly, true);
  assert.equal(c.position, "over");
  assert.deepEqual(c.statuses, ["new", "learning"]);
});

test("rangesOf: segments must spell the text", () => {
  assert.deepEqual(rangesOf("ab", [{ text: "a", ann: "x" }, { text: "b" }]).map((r) => [r.s, r.e]), [[0, 1]]);
  assert.equal(rangesOf("ab", [{ text: "a" }]), null);
  assert.equal(rangesOf("ab", [{ text: "x", ann: "y" }, { text: "b" }]), null);
  assert.equal(rangesOf("ab", null), null);
});

test("mergeLayers: same boundaries → one unit with both annotations", () => {
  const units = mergeLayers("勉強する", [
    [{ text: "勉強", ann: "べんきょう", color: "#111" }, { text: "する" }],
    [{ text: "勉強", ann: "MIỄN CƯỜNG" }, { text: "する" }],
  ]);
  assert.deepEqual(units, [{ t: "勉強", a: [{ t: "べんきょう", c: "#111" }, { t: "MIỄN CƯỜNG" }] }, "する"]);
});

test("mergeLayers: okurigana split kept when every layer agrees", () => {
  const units = mergeLayers("食べる", [
    [{ text: "食", ann: "た" }, { text: "べる" }],
    [{ text: "食", ann: "THỰC" }, { text: "べる" }],
  ]);
  assert.deepEqual(units, [{ t: "食", a: [{ t: "た" }, { t: "THỰC" }] }, "べる"]);
});

test("mergeLayers: different boundaries → the union, pieces of one layer joined", () => {
  // reading: one ruby over the whole token; Hán Việt: per kanji word inside it
  const units = mergeLayers("今日は晴れ", [
    [{ text: "今日は", ann: "きょうわ" }, { text: "晴", ann: "は" }, { text: "れ" }],
    [{ text: "今", ann: "KIM" }, { text: "日", ann: "NHẬT" }, { text: "は" }, { text: "晴", ann: "TÌNH" }, { text: "れ" }],
  ]);
  assert.deepEqual(units, [
    { t: "今日は", a: [{ t: "きょうわ" }, { t: "KIM NHẬT" }] },
    { t: "晴", a: [{ t: "は" }, { t: "TÌNH" }] },
    "れ",
  ]);
});

test("mergeLayers: a layer missing or broken does not hide the others", () => {
  assert.deepEqual(mergeLayers("fox runs", [null, [{ text: "fox", ann: "fɑks" }, { text: " runs" }]]), [{ t: "fox", a: [null, { t: "fɑks" }] }, " runs"]);
  assert.deepEqual(mergeLayers("abc", [[{ text: "zz", ann: "q" }]]), ["abc"]);
  assert.equal(hasAnnotation(mergeLayers("abc", [null])), false);
});

test("placeAnns: over / under / tip", () => {
  const cfgs = [{ id: "a", position: "over" }, { id: "b", position: "over" }, { id: "c", position: "under" }];
  const one = placeAnns([null, { t: "B" }, null], cfgs);
  assert.deepEqual(one.shown.map((s) => [s.i, s.position]), [[1, "over"]]);
  const two = placeAnns([{ t: "A" }, { t: "B" }, null], cfgs);
  assert.deepEqual(two.shown.map((s) => [s.i, s.position]), [[0, "over"], [1, "under"]], "second on the same side moves to the other side");
  const three = placeAnns([{ t: "A" }, { t: "B" }, { t: "C" }], cfgs);
  assert.deepEqual(three.tip.map((s) => s.ann.t), ["C"]);
  const under = placeAnns([{ t: "A" }, null, { t: "C" }], [{ position: "under" }, {}, { position: "under" }]);
  assert.deepEqual(under.shown.map((s) => s.position), ["under", "over"]);
});
