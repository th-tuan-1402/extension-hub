import { test } from "node:test";
import assert from "node:assert/strict";
import { axisSteps, splitParts, planCapture, frameDraws, partHeight, splitPoints, pdfGeometry, MAX_PART_PX, pickScrollFrame } from "./plan.js";

test("axisSteps covers the range with clamped last step", () => {
  assert.deepEqual(axisSteps(0, 2500, 800, 1700), [0, 800, 1600, 1700]);
  assert.deepEqual(axisSteps(0, 800, 800, 0), [0]); // fits
  assert.deepEqual(axisSteps(0, 1000, 800, 0), [0]); // can't scroll → one frame
});

test("axisSteps keeps the current scroll when the range is already visible", () => {
  assert.deepEqual(axisSteps(450, 200, 800, 3000, 300), [300]);
  assert.deepEqual(axisSteps(1000, 1200, 800, 3000, 0), [1000, 1800]);
});

test("splitParts respects the device-pixel limit", () => {
  const parts = splitParts(30000, 2, MAX_PART_PX);
  assert.equal(parts.length, 4); // 8192 CSS px per part at DPR 2
  assert.deepEqual(parts[0], { y0: 0, y1: 8192 });
  assert.equal(parts.at(-1).y1, 30000);
  for (const p of parts) assert.ok(partHeight(p, 2) <= MAX_PART_PX);
  assert.equal(splitParts(500, 1).length, 1);
});

test("planCapture: row-major positions, clamped width", () => {
  const p = planCapture({ region: { x: 0, y: 0, w: 1800, h: 1500 }, view: { w: 1000, h: 700 }, maxScroll: { x: 800, y: 800 }, scale: 1 });
  assert.deepEqual(p.positions, [
    { x: 0, y: 0 }, { x: 800, y: 0 },
    { x: 0, y: 700 }, { x: 800, y: 700 },
    { x: 0, y: 800 }, { x: 800, y: 800 },
  ]);
  assert.equal(p.outW, 1800);
  const wide = planCapture({ region: { x: 0, y: 0, w: 20000, h: 100 }, view: { w: 1000, h: 700 }, maxScroll: { x: 19000, y: 0 }, scale: 2 });
  assert.equal(wide.outW, 16384);
});

/** Simulate a stitch: every output row must be written exactly once, from the matching content row. */
function simulate({ region, view, maxScroll, scale, origin = { x: 0, y: 0 }, imgH }) {
  const plan = planCapture({ region, view, maxScroll, scale });
  const heights = plan.parts.map((p) => partHeight(p, scale));
  const rows = heights.map((hgt) => new Array(hgt).fill(0));
  const src = heights.map((hgt) => new Array(hgt).fill(-1));
  for (const pos of plan.positions) {
    for (const d of frameDraws({ region: plan.region, view, origin, scale, parts: plan.parts, sx: pos.x, sy: pos.y, imgW: Infinity, imgH: imgH ?? Infinity })) {
      for (let r = 0; r < d.h; r++) {
        rows[d.part][d.dy + r]++;
        // content row (device px) this output row came from
        src[d.part][d.dy + r] = Math.round(pos.y * scale) + d.sy - Math.round(origin.y * scale) + r;
      }
    }
  }
  return { plan, rows, src, heights };
}

test("frameDraws: full page at DPR 1 — every row drawn, no gaps", () => {
  const { rows, heights } = simulate({ region: { x: 0, y: 0, w: 1000, h: 2500 }, view: { w: 1000, h: 800 }, maxScroll: { x: 0, y: 1700 }, scale: 1 });
  assert.deepEqual(heights, [2500]);
  assert.ok(rows[0].every((n) => n >= 1), "no gaps");
});

test("frameDraws: DPR 1.5 across several parts — rows map to the right content", () => {
  const scale = 1.5;
  const { rows, src, heights, plan } = simulate({ region: { x: 0, y: 0, w: 800, h: 25000 }, view: { w: 800, h: 700 }, maxScroll: { x: 0, y: 24300 }, scale });
  assert.ok(plan.parts.length >= 3);
  assert.equal(heights.reduce((a, b) => a + b, 0), Math.round(25000 * scale));
  let offset = 0;
  rows.forEach((part, i) => {
    assert.ok(part.every((n) => n >= 1), `part ${i} has gaps`);
    part.forEach((_, r) => assert.ok(Math.abs(src[i][r] - (offset + r)) <= 1, `part ${i} row ${r} from ${src[i][r]}`));
    offset += heights[i];
  });
});

test("frameDraws: inner scroller origin offsets the source rect", () => {
  const d = frameDraws({ region: { x: 0, y: 0, w: 600, h: 3000 }, view: { w: 600, h: 500 }, origin: { x: 200, y: 80 }, scale: 2, parts: [{ y0: 0, y1: 3000 }], sx: 0, sy: 500 });
  assert.deepEqual(d, [{ part: 0, sx: 400, sy: 160, w: 1200, h: 1000, dx: 0, dy: 1000 }]);
});

test("frameDraws: area inside the viewport is cropped from one frame", () => {
  const region = { x: 120, y: 1300, w: 300, h: 200 };
  const p = planCapture({ region, view: { w: 1000, h: 800 }, maxScroll: { x: 0, y: 5000 }, cur: { x: 0, y: 1000 }, scale: 1 });
  assert.deepEqual(p.positions, [{ x: 0, y: 1000 }]);
  const d = frameDraws({ region: p.region, view: { w: 1000, h: 800 }, scale: 1, parts: p.parts, sx: 0, sy: 1000 });
  assert.deepEqual(d, [{ part: 0, sx: 120, sy: 300, w: 300, h: 200, dx: 0, dy: 0 }]);
});

test("splitPoints: hard cuts and smart cuts on uniform rows", () => {
  assert.deepEqual(splitPoints(2500, 1000), [0, 1000, 2000, 2500]);
  assert.deepEqual(splitPoints(800, 1000), [0, 800]);
  // uniform rows at 950 and 1880 → cuts move up there
  const uniform = new Set([950, 1880]);
  assert.deepEqual(splitPoints(2500, 1000, (y) => uniform.has(y)), [0, 950, 1880, 2500]);
  // nothing uniform within the window → hard cut
  assert.deepEqual(splitPoints(2500, 1000, (y) => y === 500), [0, 1000, 2000, 2500]);
});

test("pdfGeometry: paper sizes and full-image pages", () => {
  const a4 = pdfGeometry({ outW: 1190, outH: 5000, paper: "a4" });
  assert.equal(a4.pageW, 595.28);
  assert.equal(a4.pageH, 841.89);
  assert.equal(a4.sliceH, Math.floor(841.89 / (595.28 / 1190)));
  const land = pdfGeometry({ outW: 1000, outH: 5000, paper: "letter-landscape" });
  assert.deepEqual([land.pageW, land.pageH], [792, 612]);
  const full = pdfGeometry({ outW: 2000, outH: 50000, scale: 2, paper: "full" });
  assert.equal(full.pageW, 750); // 1000 CSS px → 750 pt
  assert.ok(full.sliceH * full.k <= 14400);
});

test("pickScrollFrame: viewer iframe (nested) holding the scrolling page", () => {
  const top = { frameId: 0, top: true, url: "https://app/x", vw: 1280, vh: 800, hidden: 0, frames: [{ x: 0, y: 56, w: 1280, h: 744, src: "https://view/a" }] };
  const viewer = { frameId: 7, url: "https://view/a", vw: 1280, vh: 744, hidden: 0, frames: [{ x: 0, y: 0, w: 1280, h: 744, src: "https://view/a/inner" }] };
  const page = { frameId: 9, url: "https://view/a/inner", vw: 1280, vh: 744, hidden: 9000, frames: [] };
  const ad = { frameId: 11, url: "https://ads/", vw: 300, vh: 250, hidden: 500, frames: [] };
  const r = pickScrollFrame([ad, page, viewer, top]);
  assert.equal(r.frameId, 9);
  assert.deepEqual([r.x, r.y, r.clip.y1], [0, 56, 800]);
});

test("pickScrollFrame: top page scrolls itself → keep the window", () => {
  const top = { frameId: 0, top: true, vw: 1280, vh: 800, hidden: 5000, frames: [{ x: 0, y: 900, w: 1280, h: 600, src: "" }] };
  const emb = { frameId: 3, vw: 1280, vh: 600, hidden: 2000, frames: [] };
  assert.equal(pickScrollFrame([top, emb]), null);
  // small iframe (< 40 % of the view) is ignored even if the top doesn't scroll
  const top2 = { ...top, hidden: 0, frames: [{ x: 0, y: 0, w: 400, h: 300, src: "" }] };
  assert.equal(pickScrollFrame([top2, { frameId: 4, vw: 400, vh: 300, hidden: 3000, frames: [] }]), null);
});
