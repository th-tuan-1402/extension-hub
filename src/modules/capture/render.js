// Paint pipeline shared by the editor view and every export (also runs in the service worker
// on OffscreenCanvas). All op coordinates are in BASE image px (the stitched capture).
//
// base = { parts: [{ img, y, w, h }], W, H, scale, url, title, createdAt }
// doc  = { ops: [...], crop: null | { x, y, w, h }, frame: { pad, padColor, radius, stamp: "none"|"top"|"bottom" } }
// Output space = the final image: crop + padding + optional URL/date band.

export const FONT = 'system-ui, "Segoe UI", "Noto Sans", sans-serif';
export const mkCanvas = (w, h) => new OffscreenCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));

export const emptyDoc = () => ({ ops: [], crop: null, frame: { pad: 0, padColor: "#ffffff", radius: 0, stamp: "none" } });

export function layout(doc, base) {
  const src = doc.crop ?? { x: 0, y: 0, w: base.W, h: base.H };
  const f = { ...emptyDoc().frame, ...(doc.frame ?? {}) };
  const s = base.scale || 1;
  const pad = Math.round((f.pad || 0) * s);
  const band = f.stamp && f.stamp !== "none" ? Math.round(26 * s) : 0;
  const bandTop = f.stamp === "top";
  return {
    src,
    f,
    pad,
    band,
    bandTop,
    outW: src.w + 2 * pad,
    outH: src.h + 2 * pad + band,
    imgX: pad,
    imgY: pad + (bandTop ? band : 0),
  };
}

const fmtDate = (t) => {
  const d = new Date(t || Date.now());
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const stampText = (base) => `${base.url || ""}   ·   ${fmtDate(base.createdAt)}`;

/** Draw base rows [sy, sy+sh) × [sx, sx+sw) (base px) into dest rect. */
export function drawBase(ctx, base, sx, sy, sw, sh, dx, dy, dw, dh) {
  const kx = dw / sw;
  const ky = dh / sh;
  for (const p of base.parts) {
    const y0 = Math.max(sy, p.y);
    const y1 = Math.min(sy + sh, p.y + p.h);
    if (y1 <= y0) continue;
    const x0 = Math.max(0, sx);
    const x1 = Math.min(p.w, sx + sw);
    if (x1 <= x0) continue;
    ctx.drawImage(p.img, x0, y0 - p.y, x1 - x0, y1 - y0, dx + (x0 - sx) * kx, dy + (y0 - sy) * ky, (x1 - x0) * kx, (y1 - y0) * ky);
  }
}

const norm = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });

// ---------- text measuring (shared canvas) ----------
let measureCtx = null;
const textFont = (op) => `${op.italic ? "italic " : ""}${op.bold ? "bold " : ""}${op.size}px ${FONT}`;
export function textBox(op) {
  measureCtx ??= mkCanvas(4, 4).getContext("2d");
  measureCtx.font = textFont(op);
  const lines = String(op.text ?? "").split("\n");
  const lh = op.size * 1.25;
  const w = Math.max(op.size * 0.5, ...lines.map((l) => measureCtx.measureText(l).width));
  const padX = op.bg ? op.size * 0.35 : 0;
  return { x: op.x - padX, y: op.y - (op.bg ? op.size * 0.2 : 0), w: w + 2 * padX, h: lines.length * lh + (op.bg ? op.size * 0.4 : 0), lines, lh, padX };
}

/** Bounding box of an op in base px. */
export function opBounds(op) {
  switch (op.type) {
    case "pen":
    case "marker": {
      const xs = op.points.map((p) => p.x);
      const ys = op.points.map((p) => p.y);
      const m = op.width / 2;
      return { x: Math.min(...xs) - m, y: Math.min(...ys) - m, w: Math.max(...xs) - Math.min(...xs) + 2 * m, h: Math.max(...ys) - Math.min(...ys) + 2 * m };
    }
    case "text":
      return textBox(op);
    case "emoji":
      return { x: op.x - op.size / 2, y: op.y - op.size / 2, w: op.size, h: op.size };
    case "step":
      return { x: op.x - op.size / 2, y: op.y - op.size / 2, w: op.size, h: op.size };
    default:
      return norm(op.a, op.b);
  }
}

const segDist = (p, a, b) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

/** Is point p (base px) on op? tol in base px. */
export function hitTest(op, p, tol = 6) {
  const t = tol + (op.width ?? 0) / 2;
  switch (op.type) {
    case "line":
    case "arrow":
      return segDist(p, op.a, op.b) <= t;
    case "pen":
    case "marker":
      for (let i = 1; i < op.points.length; i++) if (segDist(p, op.points[i - 1], op.points[i]) <= t) return true;
      return op.points.length === 1 && Math.hypot(p.x - op.points[0].x, p.y - op.points[0].y) <= t;
    case "rect":
    case "ellipse":
      if (!op.fill) {
        const r = norm(op.a, op.b);
        const inOuter = p.x >= r.x - t && p.x <= r.x + r.w + t && p.y >= r.y - t && p.y <= r.y + r.h + t;
        const inInner = p.x > r.x + t && p.x < r.x + r.w - t && p.y > r.y + t && p.y < r.y + r.h - t;
        return inOuter && !inInner;
      }
    // falls through
    default: {
      const b = opBounds(op);
      return p.x >= b.x - tol && p.x <= b.x + b.w + tol && p.y >= b.y - tol && p.y <= b.y + b.h + tol;
    }
  }
}

export function moveOp(op, dx, dy) {
  const mv = (p) => ({ x: p.x + dx, y: p.y + dy });
  if (op.a) return { ...op, a: mv(op.a), b: mv(op.b) };
  if (op.points) return { ...op, points: op.points.map(mv) };
  return { ...op, x: op.x + dx, y: op.y + dy };
}

// ---------- effects (blur / pixelate) — cached per op geometry ----------

function effectCanvas(op, base, cache) {
  const r = norm(op.a, op.b);
  const key = `${op.type}:${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.w)},${Math.round(r.h)}:${op.width}`;
  if (cache?.has(key)) return { c: cache.get(key), r };
  if (r.w < 1 || r.h < 1) return null;
  let c;
  if (op.type === "pixelate") {
    const block = Math.max(4, (op.width || 4) * 3);
    c = mkCanvas(r.w / block, r.h / block);
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "medium";
    drawBase(g, base, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  } else {
    const k = Math.min(1, 1024 / Math.max(r.w, r.h));
    const radius = Math.max(2, (op.width || 4) * 2.5) * k;
    const m = Math.ceil(radius * 2);
    c = mkCanvas(r.w * k + 2 * m, r.h * k + 2 * m);
    const g = c.getContext("2d");
    g.filter = `blur(${radius}px)`;
    // draw with a margin so edges don't fade to transparent
    drawBase(g, base, r.x - m / k, r.y - m / k, r.w + (2 * m) / k, r.h + (2 * m) / k, 0, 0, c.width, c.height);
    const crop = mkCanvas(r.w * k, r.h * k);
    crop.getContext("2d").drawImage(c, m, m, r.w * k, r.h * k, 0, 0, crop.width, crop.height);
    c = crop;
  }
  cache?.set(key, c);
  return { c, r };
}

// ---------- ops ----------

function arrowHead(ctx, a, b, w) {
  const L = Math.max(10, w * 4.2);
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const s = 0.5;
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - L * Math.cos(ang - s), b.y - L * Math.sin(ang - s));
  ctx.lineTo(b.x - L * Math.cos(ang + s), b.y - L * Math.sin(ang + s));
  ctx.closePath();
  ctx.fill();
  return { x: b.x - L * 0.8 * Math.cos(ang), y: b.y - L * 0.8 * Math.sin(ang) };
}

const isLight = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return false;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 170;
};

export function drawOp(ctx, op, base, cache) {
  ctx.save();
  ctx.strokeStyle = ctx.fillStyle = op.color ?? "#e5483c";
  ctx.lineWidth = op.width ?? 4;
  ctx.lineCap = ctx.lineJoin = "round";
  switch (op.type) {
    case "rect": {
      const r = norm(op.a, op.b);
      if (op.fill) ctx.fillRect(r.x, r.y, r.w, r.h);
      else ctx.strokeRect(r.x, r.y, r.w, r.h);
      break;
    }
    case "ellipse": {
      const r = norm(op.a, op.b);
      ctx.beginPath();
      ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
      op.fill ? ctx.fill() : ctx.stroke();
      break;
    }
    case "line":
    case "arrow": {
      let end = op.b;
      if (op.type === "arrow" && Math.hypot(op.b.x - op.a.x, op.b.y - op.a.y) > 2) end = arrowHead(ctx, op.a, op.b, ctx.lineWidth);
      ctx.beginPath();
      ctx.moveTo(op.a.x, op.a.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      break;
    }
    case "pen":
    case "marker": {
      if (op.type === "marker") {
        ctx.globalAlpha = 0.4;
        ctx.globalCompositeOperation = "multiply";
        ctx.lineCap = "butt";
      }
      ctx.beginPath();
      op.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      if (op.points.length === 1) ctx.lineTo(op.points[0].x + 0.1, op.points[0].y);
      ctx.stroke();
      break;
    }
    case "blur":
    case "pixelate": {
      const e = effectCanvas(op, base, cache);
      if (e) {
        ctx.imageSmoothingEnabled = op.type === "blur";
        ctx.drawImage(e.c, e.r.x, e.r.y, e.r.w, e.r.h);
      }
      break;
    }
    case "text": {
      const b = textBox(op);
      ctx.font = textFont(op);
      ctx.textBaseline = "top";
      if (op.bg) {
        ctx.beginPath();
        ctx.roundRect(b.x, b.y, b.w, b.h, op.size * 0.2);
        ctx.fill();
        ctx.fillStyle = isLight(op.color) ? "#111" : "#fff";
      }
      b.lines.forEach((l, i) => ctx.fillText(l, op.x, op.y + i * b.lh + op.size * 0.08));
      break;
    }
    case "emoji":
      ctx.font = `${op.size}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(op.text, op.x, op.y);
      break;
    case "step": {
      ctx.beginPath();
      ctx.arc(op.x, op.y, op.size / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isLight(op.color) ? "#111" : "#fff";
      ctx.font = `bold ${Math.round(op.size * 0.55)}px ${FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(op.n), op.x, op.y + op.size * 0.03);
      break;
    }
  }
  ctx.restore();
}

/**
 * Paint the whole output into ctx (whose transform maps output space → canvas).
 * clip = visible output rect (skip what's outside); defaults to everything.
 */
export function paint(ctx, doc, base, { clip = null, cache = null, skip = null } = {}) {
  const L = layout(doc, base);
  const c = clip ?? { x: 0, y: 0, w: L.outW, h: L.outH };
  if (L.pad || L.band || L.f.radius) {
    ctx.fillStyle = L.f.padColor || "#ffffff";
    ctx.fillRect(0, 0, L.outW, L.outH);
  }
  if (L.band) {
    const by = L.bandTop ? L.pad : L.imgY + L.src.h;
    ctx.save();
    ctx.fillStyle = "#f1f3f4";
    ctx.fillRect(L.pad, by, L.src.w, L.band);
    ctx.fillStyle = "#3c4043";
    ctx.font = `${Math.round(L.band * 0.48)}px ${FONT}`;
    ctx.textBaseline = "middle";
    ctx.beginPath();
    ctx.rect(L.pad, by, L.src.w, L.band);
    ctx.clip();
    ctx.fillText(stampText(base), L.pad + L.band * 0.4, by + L.band / 2);
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  if (L.f.radius) ctx.roundRect(L.imgX, L.imgY, L.src.w, L.src.h, L.f.radius * (base.scale || 1));
  else ctx.rect(L.imgX, L.imgY, L.src.w, L.src.h);
  ctx.clip();
  ctx.translate(L.imgX - L.src.x, L.imgY - L.src.y);
  // visible base rect
  const vx = Math.max(L.src.x, c.x - L.imgX + L.src.x);
  const vy = Math.max(L.src.y, c.y - L.imgY + L.src.y);
  const vx1 = Math.min(L.src.x + L.src.w, c.x + c.w - L.imgX + L.src.x);
  const vy1 = Math.min(L.src.y + L.src.h, c.y + c.h - L.imgY + L.src.y);
  if (vx1 > vx && vy1 > vy) drawBase(ctx, base, vx, vy, vx1 - vx, vy1 - vy, vx, vy, vx1 - vx, vy1 - vy);

  const ops = doc.ops.filter((o) => o !== skip);
  for (const op of ops) if (op.type === "blur" || op.type === "pixelate") drawOp(ctx, op, base, cache);
  const spots = ops.filter((o) => o.type === "spotlight");
  if (spots.length) {
    ctx.save();
    ctx.fillStyle = "rgb(0 0 0 / .55)";
    ctx.beginPath();
    ctx.rect(L.src.x, L.src.y, L.src.w, L.src.h);
    for (const s of spots) {
      const r = norm(s.a, s.b);
      // counter-clockwise hole
      ctx.moveTo(r.x, r.y);
      ctx.lineTo(r.x, r.y + r.h);
      ctx.lineTo(r.x + r.w, r.y + r.h);
      ctx.lineTo(r.x + r.w, r.y);
      ctx.closePath();
    }
    ctx.fill("nonzero");
    ctx.restore();
  }
  for (const op of ops) if (op.type !== "blur" && op.type !== "pixelate" && op.type !== "spotlight") drawOp(ctx, op, base, cache);
  ctx.restore();
  return L;
}

/** Render output rows [y0, y1) at factor k (≤ 1 to shrink) into a new OffscreenCanvas. */
export function renderRows(doc, base, y0, y1, { k = 1, cache = null, background = null } = {}) {
  const L = layout(doc, base);
  const c = mkCanvas(L.outW * k, (y1 - y0) * k);
  const g = c.getContext("2d");
  if (background) {
    g.fillStyle = background;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.setTransform(k, 0, 0, k, 0, -y0 * k);
  paint(g, doc, base, { clip: { x: 0, y: y0, w: L.outW, h: y1 - y0 }, cache });
  return c;
}
