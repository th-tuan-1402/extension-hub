import { test } from "node:test";
import assert from "node:assert/strict";
import { RETIRED, settingsFrom, diffFrom } from "./retired.js";

test("retired satellites: settings from a v1.1 or v1.2 hello; only what differs from the defaults is kept", () => {
  assert.deepEqual(settingsFrom({ meta: { id: "notes" }, settings: { enabled: true, baseUrl: "https://sb" } }, "notes"), { enabled: true, baseUrl: "https://sb" });
  assert.deepEqual(settingsFrom({ modules: [{ id: "review", settings: { mode: "flip" } }] }, "review"), { mode: "flip" });
  assert.equal(settingsFrom({ modules: [] }, "review"), null);
  assert.equal(settingsFrom(null, "x"), null);
  assert.deepEqual(diffFrom({ enabled: true, a: 1, b: [2] }, { enabled: true, a: 0, b: [2] }), { a: 1 });
});

test("retired satellites are none of the current bundles' IDs", async () => {
  const { listBundles } = await import("../../../../scripts/bundles.mjs");
  const current = listBundles(new URL("../../../..", import.meta.url).pathname.replace(/^\/(\w:)/, "$1")).map((b) => b.extId);
  for (const ext of Object.values(RETIRED)) assert.ok(!current.includes(ext), ext);
});
