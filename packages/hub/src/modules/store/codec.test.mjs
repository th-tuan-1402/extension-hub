import { test } from "node:test";
import assert from "node:assert/strict";
import { pack, unpack, chunk, hash, bucketOf, itemBytes, gzip, gunzip, toB64, fromB64 } from "./codec.js";
import googleSync, { measure, RESERVE } from "./providers/chrome-sync.js";
import { fakeArea } from "./fakes.mjs";

const sample = (n, size = 120) =>
  Array.from({ length: n }, (_, i) => ({
    collection: i % 3 ? "highlight.items" : "vocab.words",
    id: `id-${i}`,
    key: `https://example.com/page/${i % 17}`,
    createdAt: 1_700_000_000_000 + i,
    updatedAt: 1_700_000_000_000 + i,
    text: `Đoạn văn được tô sáng số ${i} — 日本語のテキスト ${"x".repeat(size % 40)}`.repeat(Math.ceil(size / 60)),
    color: ["yellow", "green", "pink"][i % 3],
  }));

test("codec: gzip/base64 round-trip (unicode, binary, empty)", async () => {
  for (const s of ["", "a", "Tiếng Việt — 日本語 — emoji 🎌", "x".repeat(100000)]) assert.equal(await gunzip(await gzip(s)), s);
  const bytes = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
  assert.deepEqual(fromB64(toB64(bytes)), bytes);
  const data = sample(50);
  assert.deepEqual(await unpack(await pack(data)), data);
});

test("codec: chunk / hash / bucket", () => {
  assert.deepEqual(chunk("abcdefg", 3), ["abc", "def", "g"]);
  assert.deepEqual(chunk("", 3), [""]);
  assert.equal(chunk("x".repeat(16001), 8000).length, 3);
  assert.equal(hash("hello"), hash("hello"));
  assert.notEqual(hash("hello"), hash("hellp"));
  assert.match(hash(""), /^[0-9a-f]{8}$/);
  const b = bucketOf("highlight.items", "abc", 16);
  assert.ok(b >= 0 && b < 16 && b === bucketOf("highlight.items", "abc", 16));
});

test("quota math matches chrome.storage.sync (key + JSON value, UTF-8 bytes)", () => {
  assert.equal(itemBytes("k", "abc"), 1 + 5); // "abc" → 5 bytes with quotes
  assert.equal(itemBytes("m:x", { a: 1 }), 3 + 7);
  assert.equal(itemBytes("k", "ệ"), 1 + 2 + 3); // 3-byte UTF-8 char
  const m = measure({ "st:m": { a: 1 }, "st:0.0": "abcd", "m:core": { x: true } }, "st:");
  assert.deepEqual(m, { ours: 4 + 7 + 6 + 6, others: 6 + 10, ourItems: 2, items: 3 });
});

test("google sync: compressed + chunked into ≤8 KB items, incremental bucket rewrite", async () => {
  const area = fakeArea();
  area.data["m:core"] = { showFab: false }; // module settings share the area
  const recs = sample(300);
  const raw = JSON.stringify(recs).length;
  const state = await googleSync.push(recs, { area, state: null, device: "A" });
  const u = await googleSync.usage({ area });
  assert.ok(u.ours < raw / 3, `compressed ${u.ours} B vs raw ${raw} B`);
  for (const [k, v] of Object.entries(area.data)) assert.ok(itemBytes(k, v) <= 8192, k);
  assert.equal(area.data["m:core"].showFab, false, "settings untouched");
  console.log(`  300 records: raw JSON ${(raw / 1024).toFixed(1)} KB → ${(u.ours / 1024).toFixed(1)} KB in ${u.ourItems} items (ratio ${(raw / u.ours).toFixed(1)}x)`);

  // own push is already "seen" → nothing to pull
  assert.equal((await googleSync.pull({ area, state })).records.length, 0);
  // fresh device pulls everything
  const fresh = await googleSync.pull({ area, state: null });
  assert.equal(fresh.records.length, 300);

  // editing one record rewrites one bucket only
  const before = { ...area.data };
  await googleSync.push([{ ...recs[5], text: "changed", updatedAt: recs[5].updatedAt + 1 }], { area, state, device: "A" });
  const changed = Object.keys(area.data).filter((k) => JSON.stringify(area.data[k]) !== JSON.stringify(before[k]));
  assert.ok(changed.includes("st:m") && changed.length <= 1 + 3, changed.join());
  const again = await googleSync.pull({ area, state: fresh.state });
  assert.equal(again.records.length > 0 && again.records.length < 40, true, "only the changed bucket comes back");
  assert.equal(again.records.find((r) => r.id === recs[5].id).text, "changed");

  // an older version never overwrites a newer one remotely, and nothing is written
  const w = area.writes;
  await googleSync.push([{ ...recs[5], text: "stale" }], { area, state, device: "B" });
  assert.equal(area.writes, w);
});

test("google sync: half-arrived bucket is skipped on pull, push refuses to clobber it", async () => {
  const area = fakeArea();
  const recs = sample(40);
  await googleSync.push(recs, { area, state: null });
  const part = Object.keys(area.data).find((k) => k.startsWith("st:") && k !== "st:m");
  area.data[part] = area.data[part].slice(0, -4) + "AAAA"; // simulate an item not synced yet
  const pulled = await googleSync.pull({ area, state: null });
  assert.ok(pulled.records.length < 40 && pulled.records.length > 0);
  const b = part.slice(3).split(".")[0];
  assert.equal(pulled.state.h[b], undefined, "bad bucket not marked seen");
  const victim = recs.find((r) => String(bucketOf(r.collection, r.id, 16)) === b);
  await assert.rejects(googleSync.push([{ ...victim, updatedAt: victim.updatedAt + 1 }], { area, state: pulled.state }), /đang về dở/);
});

test("google sync: clear error when data does not fit; settings keep their reserve", async () => {
  const area = fakeArea();
  area.data["m:core"] = { note: "x".repeat(3000) };
  // incompressible payload ≈ 160 KB
  const noise = (i) => Array.from({ length: 400 }, (_, j) => ((i * 7919 + j * 104729) % 65521).toString(36)).join("");
  const big = Array.from({ length: 120 }, (_, i) => ({ collection: "c", id: `n${i}`, updatedAt: 1, text: noise(i) }));
  await assert.rejects(googleSync.push(big, { area, state: null }), (e) => {
    assert.match(e.message, /Google sync không đủ chỗ: dữ liệu cần [\d.]+ KB .* chỉ còn [\d.]+ KB/);
    assert.match(e.message, /kênh cloud/);
    return true;
  });
  assert.deepEqual(Object.keys(area.data), ["m:core"], "nothing half-written");
  const u = await googleSync.usage({ area });
  assert.equal(u.free, 102400 - RESERVE - itemBytes("m:core", area.data["m:core"]));
});
