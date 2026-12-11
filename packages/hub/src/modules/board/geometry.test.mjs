import { test } from "node:test";
import assert from "node:assert/strict";
import { arrowPath, edgeTarget, inView, sagControl, sagPath, stack } from "./geometry.js";

test("sag: the control point hangs below the middle, capped", () => {
  const c = sagControl(0, 0, 100, 0);
  assert.equal(c.x, 50);
  assert.ok(c.y > 0 && c.y <= 90);
  assert.equal(sagControl(0, 0, 10000, 0).y, 90);
  assert.match(sagPath(0, 0, 100, 0), /^M0 0 Q50 18 100 0$/);
});

test("arrow head ends on the target point", () => {
  assert.match(arrowPath(0, 0, 100, 0), /^M100 0 L/);
});

test("inView", () => {
  assert.ok(inView({ top: 10, bottom: 20, left: 0, right: 10, width: 10, height: 10 }, 100, 100));
  assert.ok(!inView({ top: -30, bottom: -10, left: 0, right: 10, width: 10, height: 20 }, 100, 100));
  assert.ok(!inView({ top: 10, bottom: 10, left: 5, right: 5, width: 0, height: 0 }, 100, 100));
});

test("stack keeps order and gaps, stays inside the edges", () => {
  const ys = stack(
    [
      { key: "a", y: 100 },
      { key: "b", y: 105 },
      { key: "c", y: 990 },
    ],
    { top: 50, bottom: 1000, gap: 30 },
  );
  assert.equal(ys.get("a"), 100);
  assert.equal(ys.get("b"), 130);
  assert.equal(ys.get("c"), 990);
  const crowded = stack(
    [
      { key: "x", y: 995 },
      { key: "y", y: 996 },
      { key: "z", y: 997 },
    ],
    { top: 0, bottom: 1000, gap: 30 },
  );
  assert.deepEqual([...crowded.values()], [940, 970, 1000]);
  const above = stack([{ key: "q", y: -40 }], { top: 56, bottom: 500, gap: 30 });
  assert.equal(above.get("q"), 56);
});

test("edgeTarget: above / below the viewport, null when in view", () => {
  assert.equal(edgeTarget({ top: -50, bottom: -30, left: 200, width: 100 }, 800, 600).side, "top");
  const b = edgeTarget({ top: 900, bottom: 920, left: 2000, width: 10 }, 800, 600);
  assert.equal(b.side, "bottom");
  assert.equal(b.x, 784);
  assert.equal(edgeTarget({ top: 10, bottom: 30, left: 0, width: 10 }, 800, 600), null);
});
