import { test } from "node:test";
import assert from "node:assert/strict";
import { bounds, centerOn, fit, freeSpot, inFrame, sizeOf, toWorld, zoomAt, ZOOM_MAX } from "./layout.js";

test("sizes: per type, unknown → quote", () => {
  assert.equal(sizeOf("note").h, 150);
  assert.equal(sizeOf("nope").w, sizeOf("quote").w);
});

test("freeSpot: first free cell, skipping occupied ones", () => {
  assert.deepEqual(freeSpot([], { w: 200, h: 100 }), { x: 40, y: 40 });
  const taken = [{ x: 40, y: 40, w: 200, h: 100 }];
  const p = freeSpot(taken, { w: 200, h: 100 });
  assert.deepEqual(p, { x: 270, y: 40 });
  const p2 = freeSpot(taken, { w: 200, h: 100 }, { x: 40, y: 40 }, 1);
  assert.deepEqual(p2, { x: 40, y: 170 });
});

test("bounds + fit: centered, never zoomed past 1:1", () => {
  assert.equal(bounds([]), null);
  const b = bounds([
    { x: 0, y: 0, w: 100, h: 100 },
    { x: 300, y: 200, w: 100, h: 100 },
  ]);
  assert.deepEqual(b, { x: 0, y: 0, w: 400, h: 300 });
  const v = fit(b, 1000, 800);
  assert.equal(v.z, 1);
  assert.equal(v.x, 300);
  assert.equal(v.y, 250);
  const big = fit({ x: 0, y: 0, w: 4000, h: 1000 }, 1000, 800, 0);
  assert.equal(big.z, 0.25);
});

test("zoomAt keeps the point under the pointer; clamped", () => {
  const v = zoomAt({ x: 0, y: 0, z: 1 }, 2, 100, 100);
  const w = toWorld(v, 100, 100);
  assert.deepEqual(w, { x: 100, y: 100 });
  assert.equal(zoomAt({ x: 0, y: 0, z: 2 }, 10, 0, 0).z, ZOOM_MAX);
});

test("centerOn / inFrame", () => {
  const v = centerOn({ x: 0, y: 0, z: 0.5 }, 100, 100, 800, 600);
  assert.deepEqual(toWorld(v, 400, 300), { x: 100, y: 100 });
  const f = { x: 0, y: 0, w: 300, h: 300 };
  assert.ok(inFrame(f, { x: 100, y: 100, w: 50, h: 50 }));
  assert.ok(!inFrame(f, { x: 280, y: 100, w: 100, h: 50 }));
});
