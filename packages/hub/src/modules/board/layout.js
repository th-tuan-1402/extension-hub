// Board page geometry (pure, unit-tested): card sizes, a free spot for a new card, view fit / zoom, frames.

/** Default card size per type (h = 0: grows with its content). */
export const SIZE = {
  quote: { w: 250, h: 0 },
  image: { w: 220, h: 0 },
  page: { w: 240, h: 0 },
  word: { w: 210, h: 0 },
  shot: { w: 230, h: 0 },
  note: { w: 210, h: 150 },
  frame: { w: 560, h: 380 },
  missing: { w: 220, h: 0 },
};
export const EST_H = 150; // height assumed for an auto-height card when looking for room

export const sizeOf = (type) => SIZE[type] ?? SIZE.quote;

const overlaps = (a, b, m = 16) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;

/**
 * Top-left of a free spot for a w × h card: scans a grid of rows to the right of / below `near`, first spot that
 * overlaps none of `rects` ({ x, y, w, h }). Frames don't count as obstacles (cards go inside them).
 */
export function freeSpot(rects, { w, h }, near = { x: 40, y: 40 }, cols = 6) {
  const hh = h || EST_H;
  for (let r = 0; r < 200; r++)
    for (let c = 0; c < cols; c++) {
      const cand = { x: Math.round(near.x + c * (w + 30)), y: Math.round(near.y + r * (hh + 30)), w, h: hh };
      if (!rects.some((o) => overlaps(cand, o))) return { x: cand.x, y: cand.y };
    }
  return { x: near.x, y: near.y };
}

/** Bounding box of rects (null when none). */
export function bounds(rects) {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const x2 = Math.max(...rects.map((r) => r.x + r.w));
  const y2 = Math.max(...rects.map((r) => r.y + r.h));
  return { x, y, w: x2 - x, h: y2 - y };
}

export const ZOOM_MIN = 0.15;
export const ZOOM_MAX = 2.5;
const clampZ = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/** View { x, y, z } (screen = world × z + (x, y)) showing the whole box, centered, not bigger than 1:1. */
export function fit(box, vw, vh, pad = 60) {
  if (!box) return { x: pad, y: pad, z: 1 };
  const z = clampZ(Math.min((vw - 2 * pad) / Math.max(box.w, 1), (vh - 2 * pad) / Math.max(box.h, 1), 1));
  return { x: Math.round(vw / 2 - (box.x + box.w / 2) * z), y: Math.round(vh / 2 - (box.y + box.h / 2) * z), z };
}

/** Zoom by `factor` keeping the world point under screen (px, py) where it is. */
export function zoomAt(view, factor, px, py) {
  const z = clampZ(view.z * factor);
  const k = z / view.z;
  return { x: px - (px - view.x) * k, y: py - (py - view.y) * k, z };
}

/** Center the view on a world point. */
export const centerOn = (view, wx, wy, vw, vh) => ({ x: vw / 2 - wx * view.z, y: vh / 2 - wy * view.z, z: view.z });

export const toWorld = (view, px, py) => ({ x: (px - view.x) / view.z, y: (py - view.y) / view.z });

/** Is the center of rect `r` inside frame `f`? (a card "belongs" to that frame: moves with it, listed under it) */
export const inFrame = (f, r) => {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h / 2;
  return cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h;
};

/** Snap a number to a grid step. */
export const snap = (n, step = 8) => Math.round(n / step) * step;
