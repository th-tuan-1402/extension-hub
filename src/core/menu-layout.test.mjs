import { test } from "node:test";
import assert from "node:assert/strict";
import { layout, placementOf, arcAngles } from "./menu-layout.js";

const items = [
  { module: "core", id: "lookup", order: 10 },
  { module: "core", id: "options", order: 1000 },
  { module: "furigana", id: "toggle", order: 20 },
  ...["visible", "full", "area", "element", "history"].map((id, i) => ({ module: "capture", id, order: 40 + i })),
];
const mods = { capture: { title: "Chụp màn hình", icon: "C" } };

test("defaults: small modules on the ring, big ones grouped", () => {
  const { ring, groups } = layout(items, {}, mods);
  assert.deepEqual(ring.map((r) => r.id), ["lookup", "toggle", "group:capture", "options"]);
  assert.equal(groups.capture.length, 5);
  assert.equal(ring[2].label, "Chụp màn hình");
});

test("an item pinned to the main ring leaves its group", () => {
  const { ring, groups } = layout(items, { "capture:full": "main" }, mods);
  assert.ok(ring.some((r) => r.id === "full"));
  assert.ok(!groups.capture.some((i) => i.id === "full"));
  assert.equal(groups.capture.length, 4);
});

test("all items of a module on the ring → no group button; hidden items vanish", () => {
  const cfg = Object.fromEntries(["visible", "full", "area", "element"].map((id) => [`capture:${id}`, "main"]));
  cfg["capture:history"] = "hidden";
  const { ring, groups } = layout(items, cfg, mods);
  assert.ok(!ring.some((r) => r.group));
  assert.equal(groups.capture, undefined);
  assert.ok(!ring.some((r) => r.id === "history"));
});

test("small module can be grouped; settings can't be hidden", () => {
  const { ring, groups } = layout(items, { "furigana:toggle": "group", "core:options": "hidden" }, mods);
  assert.ok(ring.some((r) => r.id === "group:furigana"));
  assert.equal(groups.furigana.length, 1);
  assert.ok(ring.some((r) => r.id === "options"));
  assert.equal(placementOf({ module: "core", id: "options" }, { "core:options": "group" }), "main");
});

test("arc angles are centred on the direction", () => {
  const a = arcAngles(3, 100, -Math.PI / 2, 50);
  assert.ok(Math.abs(a[1] + Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(a[2] - a[1] - 0.5) < 1e-9);
});
