import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate } from "./migrate.js";

test("furigana keys move to annotate (switches, layer display, layer options)", () => {
  const r = migrate({
    furigana: { autoStart: false, mode: "romaji", unselectable: false, hoverOnly: true, maxEntries: 1200, colorEnabled: true, colorBy: "grade", colorWhat: "base", colorTheme: "ocean", enabled: true },
    annotate: { enabled: true },
  });
  assert.equal(r.changed, true);
  assert.deepEqual(r.annotate, {
    enabled: true,
    autoStart: false,
    maxEntries: 1200,
    layers: { "ja.reading": { hoverOnly: true, unselectable: false, opts: { mode: "romaji", colorEnabled: true, colorBy: "grade", colorWhat: "base", colorTheme: "ocean" } } },
    migrated: 1,
  });
  assert.deepEqual(r.furigana, { enabled: true }, "only the module switch stays");
  assert.equal(r.vocab, null);
});

test("idempotent: a second run on the result changes nothing", () => {
  const first = migrate({ furigana: { autoStart: false, hoverOnly: true }, vocab: { annotateStatuses: ["learning"], mark: true } });
  const again = migrate({ furigana: first.furigana, vocab: first.vocab, annotate: first.annotate });
  assert.equal(again.changed, false);
  assert.deepEqual(first.vocab, { mark: true });
});

test("once: after the migration, legacy keys written later are left alone", () => {
  const r = migrate({ furigana: { autoStart: true }, annotate: { autoStart: false, migrated: 1 } });
  assert.equal(r.changed, false);
});

test("nothing legacy → nothing to write", () => {
  assert.deepEqual(migrate({}), { changed: false, annotate: null, furigana: null, vocab: null });
  assert.equal(migrate({ furigana: { enabled: false }, annotate: { autoStart: false } }).changed, false);
});

test("vocab annotation settings → layer density filters", () => {
  const r = migrate({
    vocab: { annotateStatuses: ["learning"], annotate: { ja: { reading: true, hanviet: true }, en: { ipa: false } } },
    annotate: { layers: { "ja.reading": { statuses: ["new"] } } },
  });
  assert.deepEqual(r.annotate.layers["ja.reading"], { statuses: ["new"] }, "existing choice kept");
  assert.deepEqual(r.annotate.layers["en.ipa"], { statuses: ["learning"], on: false });
  assert.deepEqual(r.annotate.layers["ja.hanviet"], { statuses: ["learning"], on: true, notebook: true });
  assert.deepEqual(r.vocab, {});
});
