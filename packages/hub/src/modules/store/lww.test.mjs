import { test } from "node:test";
import assert from "node:assert/strict";
import { wins, strip } from "./lww.js";
import { clock, memLocal } from "./fakes.mjs";
import { buildExport, parseImport, preview, FORMAT } from "./transfer.js";

const rec = (o) => ({ collection: "c", id: "1", createdAt: 1, ...o });

test("wins: newer updatedAt wins, older loses, missing local always loses", () => {
  assert.equal(wins(null, rec({ updatedAt: 5 })), true);
  assert.equal(wins(rec({ updatedAt: 5 }), rec({ updatedAt: 6 })), true);
  assert.equal(wins(rec({ updatedAt: 6 }), rec({ updatedAt: 5 })), false);
});

test("wins: ties are deterministic (tombstone beats edit, then larger JSON) and symmetric", () => {
  const edit = rec({ updatedAt: 5, text: "a" });
  const tomb = rec({ updatedAt: 5, deleted: true });
  assert.equal(wins(edit, tomb), true);
  assert.equal(wins(tomb, edit), false);
  const a = rec({ updatedAt: 5, text: "a" });
  const b = rec({ updatedAt: 5, text: "b" });
  assert.notEqual(wins(a, b), wins(b, a));
  assert.equal(wins(a, { ...a }), false); // identical → no-op
});

test("strip removes device-local fields only", () => {
  assert.deepEqual(strip(rec({ updatedAt: 1, localAt: 9, x: 1 })), rec({ updatedAt: 1, x: 1 }));
});

test("merge: LWW + tombstones (delete propagates, stale edit can't resurrect)", async () => {
  const clk = clock();
  const a = memLocal(clk);
  const b = memLocal(clk);
  const r1 = a.put("hl", { id: "x", text: "v1" });
  await b.merge({ records: [strip(r1)] });
  clk.tick();
  const tomb = a.remove("hl", "x");
  const stale = { ...strip(r1), text: "older edit" }; // same updatedAt as v1, older than the tombstone
  assert.deepEqual(await b.merge({ records: [strip(tomb), stale] }), { applied: 1, skipped: 1 });
  assert.equal(b.rows.get("hl\u0000x").deleted, true);
  clk.tick();
  const again = b.put("hl", { id: "x", text: "re-added later" }); // newer than the tombstone → wins
  await a.merge({ records: [strip(again)] });
  assert.equal(a.rows.get("hl\u0000x").text, "re-added later");
  assert.equal(a.rows.get("hl\u0000x").deleted, false);
});

test("export → JSON → import round-trip reproduces the data; preview counts", async () => {
  const clk = clock();
  const src = memLocal(clk);
  src.put("highlight.items", { id: "a", text: "日本語", color: "y" });
  src.put("highlight.items", { id: "b", text: "two" });
  src.put("capture.history", { id: "s", url: "data:…", syncExclude: true });
  src.put("vocab.words", { id: "w", word: "勉強" });
  src.remove("vocab.words", "w");
  const records = [...src.rows.values()];

  const doc = buildExport({ records, profile: { id: "default", name: "Cá nhân" }, settings: { furigana: { mode: "all" } } });
  assert.equal(doc.format, FORMAT);
  assert.deepEqual(doc.counts, { "capture.history": 1, "highlight.items": 2 }); // tombstones off by default
  assert.ok(doc.records.every((r) => !("localAt" in r)));

  const onlyHl = buildExport({ records, collections: ["highlight.items"], includeExcluded: false });
  assert.deepEqual(onlyHl.counts, { "highlight.items": 2 });

  const parsed = parseImport(JSON.stringify(doc));
  assert.deepEqual(parsed.settings, { furigana: { mode: "all" } });
  const dst = memLocal(clk);
  clk.tick();
  dst.put("highlight.items", { id: "a", text: "edited later on the target" }); // newer than the file
  const pv = preview(parsed.records, new Map([...dst.rows].map(([k, v]) => [k, v])));
  assert.deepEqual(pv["highlight.items"], { total: 2, add: 1, update: 0, keep: 1, localTotal: 1 });
  assert.deepEqual(pv["capture.history"], { total: 1, add: 1, update: 0, keep: 0, localTotal: 0 });

  const empty = memLocal(clk);
  await empty.merge({ records: parsed.records });
  const want = doc.records.map((r) => JSON.stringify(r)).sort((a, b) => Number(a > b) - Number(a < b));
  assert.deepEqual(empty.snapshot().map((r) => JSON.stringify(r)).sort((a, b) => Number(a > b) - Number(a < b)), want);

  assert.throws(() => parseImport({ hello: 1 }), /Không phải file export/);
  assert.throws(() => parseImport({ format: FORMAT, version: 99, records: [] }), /phiên bản mới hơn/);
});
