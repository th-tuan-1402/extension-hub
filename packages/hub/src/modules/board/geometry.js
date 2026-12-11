// Geometry of the strings (pure, unit-tested): sagging curves, arrow heads, pins stacked along an edge.

const r1 = (n) => Math.round(n * 10) / 10;

/** Control point of a string between two points: it sags under its own weight (more when longer). */
export function sagControl(x1, y1, x2, y2, k = 0.18, max = 90) {
  const d = Math.hypot(x2 - x1, y2 - y1);
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 + Math.min(max, d * k) };
}

/** SVG path of a sagging string. */
export function sagPath(x1, y1, x2, y2, k, max) {
  const c = sagControl(x1, y1, x2, y2, k, max);
  return `M${r1(x1)} ${r1(y1)} Q${r1(c.x)} ${r1(c.y)} ${r1(x2)} ${r1(y2)}`;
}

/** Arrow head at (x2, y2) pointing along the curve's end tangent (control point → end). */
export function arrowPath(x1, y1, x2, y2, size = 9, k, max) {
  const c = sagControl(x1, y1, x2, y2, k, max);
  let dx = x2 - c.x;
  let dy = y2 - c.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  const bx = x2 - dx * size;
  const by = y2 - dy * size;
  const px = -dy * size * 0.55;
  const py = dx * size * 0.55;
  return `M${r1(x2)} ${r1(y2)} L${r1(bx + px)} ${r1(by + py)} L${r1(bx - px)} ${r1(by - py)} Z`;
}

/** Is a client rect (at least partly) inside the viewport? */
export const inView = (r, vw, vh) => !!r && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw && (r.width > 0 || r.height > 0);

/**
 * Stack items along a vertical edge: each wants a `y` (its center); they keep their order, never overlap
 * (`gap` = distance between centers) and stay inside [top, bottom]. → Map key → y
 */
export function stack(wants, { top = 0, bottom = Infinity, gap = 30 } = {}) {
  const list = [...wants].sort((a, b) => a.y - b.y || String(a.key).localeCompare(String(b.key)));
  const ys = [];
  for (let i = 0; i < list.length; i++) ys[i] = Math.max(list[i].y, top, i ? ys[i - 1] + gap : -Infinity);
  // pushed past the bottom: slide back up, keeping the gaps
  for (let i = list.length - 1; i >= 0; i--) {
    const limit = i === list.length - 1 ? bottom : ys[i + 1] - gap;
    if (ys[i] > limit) ys[i] = limit;
  }
  // too many to fit: the top wins (the rest stay on screen, overlapping at the bottom edge)
  for (let i = 0; i < list.length; i++) if (ys[i] < top) ys[i] = i ? Math.max(top, ys[i - 1] + gap) : top;
  return new Map(list.map((w, i) => [w.key, ys[i]]));
}

/**
 * Where a string to an element outside the viewport ends: on the top or bottom edge, above / below it.
 * → { side: "top" | "bottom", x, y } | null (in view)
 */
export function edgeTarget(r, vw, vh, margin = 16) {
  if (!r) return null;
  const x = Math.min(vw - margin, Math.max(margin, r.left + Math.min(r.width, 40) / 2));
  if (r.bottom <= 0) return { side: "top", x, y: margin };
  if (r.top >= vh) return { side: "bottom", x, y: vh - margin };
  return null;
}

/** Point of a rect (a highlight's first line box) a string leaves from: its center. */
export const centerOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
