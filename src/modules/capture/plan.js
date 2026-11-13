// Pure planning for scroll-and-stitch captures (no DOM, no chrome.*) — unit tested.
//
// Coordinates: the region to capture is in the scroller's content space (CSS px):
//   window scroller  → document coordinates
//   inner scroller   → the element's scroll content coordinates
// A frame taken at scroll (sx, sy) shows content [sx, sx + view.w) × [sy, sy + view.h), drawn in the
// captured image at viewport offset `origin` (the scroller's client box; 0,0 for the window), times `scale`
// (image px per CSS px — devicePixelRatio incl. browser zoom).

/** Max canvas side we create (Chrome's hard limit is 32767 / 268 MP; stay well inside). */
export const MAX_PART_PX = 16384;

/** Scroll positions along one axis that cover [start, start + len). `cur` = current scroll. */
export function axisSteps(start, len, view, maxScroll, cur = 0) {
  if (len <= 0 || view <= 0) return [Math.max(0, Math.min(cur, maxScroll))];
  const end = start + len;
  if (start >= cur && end <= cur + view) return [cur]; // already fully visible → don't scroll
  const out = [];
  let pos = start;
  for (let guard = 0; guard < 10000; guard++) {
    const s = Math.max(0, Math.min(pos, maxScroll));
    if (out.length && s <= out[out.length - 1]) break; // can't scroll further
    out.push(s);
    if (s + view >= end) break;
    pos = s + view;
  }
  return out;
}

/**
 * Output split into parts of ≤ maxPartPx device px tall; widths clamped to maxPartPx too.
 * Returns parts in region-relative CSS px: [{ y0, y1 }].
 */
export function splitParts(regionH, scale, maxPartPx = MAX_PART_PX) {
  const step = Math.max(1, Math.floor(maxPartPx / scale));
  const parts = [];
  for (let y = 0; y < regionH; y += step) parts.push({ y0: y, y1: Math.min(regionH, y + step) });
  return parts.length ? parts : [{ y0: 0, y1: Math.max(1, regionH) }];
}

/**
 * Full plan. region { x, y, w, h }, view { w, h }, maxScroll { x, y }, cur { x, y }.
 * Positions are row-major (y outer, x inner) so parts finish in order.
 */
export function planCapture({ region, view, maxScroll, cur = { x: 0, y: 0 }, scale = 1, maxPartPx = MAX_PART_PX }) {
  const w = Math.min(region.w, Math.floor(maxPartPx / scale));
  const r = { ...region, w };
  const xs = axisSteps(r.x, r.w, view.w, maxScroll.x, cur.x);
  const ys = axisSteps(r.y, r.h, view.h, maxScroll.y, cur.y);
  const positions = [];
  for (const y of ys) for (const x of xs) positions.push({ x, y });
  return {
    region: r,
    positions,
    parts: splitParts(r.h, scale, maxPartPx),
    outW: Math.max(1, Math.round(r.w * scale)),
  };
}

/** Device-px height of a part (consistent rounding with frameDraws). */
export const partHeight = (part, scale) => Math.max(1, Math.round(part.y1 * scale) - Math.round(part.y0 * scale));

/**
 * Where a frame captured at actual scroll (sx, sy) lands in each part.
 * imgW/imgH = captured image size (device px) for clamping.
 * Returns [{ part, sx, sy, w, h, dx, dy }] in device px (source rect in the frame, dest in the part).
 */
export function frameDraws({ region, view, origin = { x: 0, y: 0 }, scale, parts, sx, sy, imgW = Infinity, imgH = Infinity }) {
  // visible content of this frame ∩ region (CSS px)
  const ix0 = Math.max(sx, region.x);
  const ix1 = Math.min(sx + view.w, region.x + region.w);
  const iy0 = Math.max(sy, region.y);
  const iy1 = Math.min(sy + view.h, region.y + region.h);
  if (ix1 <= ix0 || iy1 <= iy0) return [];
  const R = Math.round;
  const out = [];
  parts.forEach((p, i) => {
    const py0 = Math.max(iy0, region.y + p.y0);
    const py1 = Math.min(iy1, region.y + p.y1);
    if (py1 <= py0) return;
    const dx = R((ix0 - region.x) * scale);
    const dw = R((ix1 - region.x) * scale) - dx;
    const dy = R((py0 - region.y) * scale) - R(p.y0 * scale);
    const dh = R((py1 - region.y) * scale) - R((py0 - region.y) * scale);
    let fx = R((ix0 - sx + origin.x) * scale);
    let fy = R((py0 - sy + origin.y) * scale);
    let w = dw;
    let h = dh;
    // clamp to the captured image (rounding at the right/bottom edge)
    w = Math.min(w, imgW - fx);
    h = Math.min(h, imgH - fy);
    if (w <= 0 || h <= 0) return;
    out.push({ part: i, sx: fx, sy: fy, w, h, dx, dy });
  });
  return out;
}

// ---------- PDF pagination ----------

export const PAPERS = {
  letter: [612, 792],
  legal: [612, 1008],
  a4: [595.28, 841.89],
};
export const PAPER_CHOICES = [
  ["a4", "A4 dọc"],
  ["a4-landscape", "A4 ngang"],
  ["letter", "US Letter dọc"],
  ["letter-landscape", "US Letter ngang"],
  ["legal", "US Legal dọc"],
  ["legal-landscape", "US Legal ngang"],
  ["full", "Cỡ ảnh (không chia khổ giấy)"],
];
const MAX_PDF_PT = 14400; // largest page side Acrobat accepts (200 in)

/**
 * Cut points [y0, y1, …, total] splitting `total` px rows into pages of ≤ sliceH rows.
 * isUniform(y) → true when row y is a single colour (safe place to cut); null disables smart split.
 * Smart split looks up to `window` (default 20 % of a page) above the hard cut.
 */
export function splitPoints(total, sliceH, isUniform = null, window = Math.floor(sliceH * 0.2)) {
  const cuts = [0];
  let y = 0;
  sliceH = Math.max(1, Math.floor(sliceH));
  while (total - y > sliceH) {
    let cut = y + sliceH;
    if (isUniform) {
      for (let r = cut; r > cut - window && r > y + 1; r--) {
        if (isUniform(r)) {
          cut = r;
          break;
        }
      }
    }
    cuts.push(cut);
    y = cut;
  }
  cuts.push(total);
  return cuts;
}

/**
 * Page geometry for an image of outW × outH px (scale = px per CSS px, for "full" size).
 * Returns { pageW, pageH, margin, k (pt per px), sliceH (px rows per page) } — use with splitPoints.
 */
export function pdfGeometry({ outW, outH, scale = 1, paper = "a4", marginTop = 0, margin = 0 }) {
  if (paper === "full") {
    const k = 0.75 / scale; // CSS px → pt (96 dpi → 72 dpi)
    const pageW = outW * k + 2 * margin;
    const sliceH = Math.floor((MAX_PDF_PT - marginTop - margin) / k);
    return { full: true, pageW, pageH: null, margin, marginTop, k, sliceH: Math.min(sliceH, outH) || 1 };
  }
  const [name, orient] = paper.split("-");
  let [pw, ph] = PAPERS[name] ?? PAPERS.a4;
  if (orient === "landscape") [pw, ph] = [ph, pw];
  const k = (pw - 2 * margin) / outW;
  const sliceH = Math.max(1, Math.floor((ph - marginTop - margin) / k));
  return { full: false, pageW: pw, pageH: ph, margin, marginTop, k, sliceH };
}

/**
 * Place every frame in the top viewport (a child iframe box ↔ a frame viewport of the same size, URL as tie
 * breaker) and pick the iframe that holds the page's scrolling content: it covers ≥ 40 % of the view and
 * hides more than twice what the top document can scroll.
 * infos: [{ frameId, top, url, vw, vh, hidden, frames: [{ x, y, w, h, src }] }] → { frameId, x, y, clip } | null
 */
export function pickScrollFrame(infos) {
  const top = infos.find((f) => f.top) ?? infos.find((f) => f.frameId === 0);
  if (!top) return null;
  const placed = new Map([[top, { x: 0, y: 0, clip: { x0: 0, y0: 0, x1: top.vw, y1: top.vh } }]]);
  const queue = [top];
  while (queue.length) {
    const p = queue.shift();
    const pp = placed.get(p);
    for (const r of p.frames ?? []) {
      const fits = infos.filter((f) => !placed.has(f) && !f.top && Math.abs(f.vw - r.w) <= 2 && Math.abs(f.vh - r.h) <= 2);
      const f = fits.find((c) => c.url === r.src) ?? fits[0];
      if (!f) continue;
      const x = pp.x + r.x;
      const y = pp.y + r.y;
      const c = pp.clip;
      placed.set(f, { x, y, clip: { x0: Math.max(c.x0, x), y0: Math.max(c.y0, y), x1: Math.min(c.x1, x + r.w), y1: Math.min(c.y1, y + r.h) } });
      queue.push(f);
    }
  }
  let best = null;
  for (const [f, at] of placed) {
    if (f === top || f.hidden < 40 || f.hidden <= 2 * (top.hidden ?? 0)) continue;
    if (at.clip.x0 > at.x + 1 || at.clip.y0 > at.y + 1) continue; // top / left cut off → frame coords wouldn't match
    const area = Math.max(0, at.clip.x1 - at.clip.x0) * Math.max(0, at.clip.y1 - at.clip.y0);
    if (area < 0.4 * top.vw * top.vh) continue;
    if (!best || area > best.area || (area === best.area && f.hidden > best.hidden)) best = { frameId: f.frameId, x: at.x, y: at.y, clip: at.clip, area, hidden: f.hidden };
  }
  return best;
}
