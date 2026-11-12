// Export (no paywall): PNG / JPG files, PDF (own writer), clipboard PNG.
// Works in the editor page and in the service worker (OffscreenCanvas only).
import { layout, renderRows, stampText } from "./render.js";
import { buildPdf } from "./pdf.js";
import { MAX_PART_PX, pdfGeometry, splitPoints } from "./plan.js";

export const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg" };

/** One Blob per ≤ 16384-px slice of the output (a single file for normal pages). */
export async function exportImages(doc, base, { format = "png", quality = 92, cache = null, maxPx = MAX_PART_PX } = {}) {
  const L = layout(doc, base);
  const type = MIME[format] ?? "image/png";
  const bg = type === "image/jpeg" ? "#ffffff" : null;
  const out = [];
  for (let y = 0; y < L.outH; y += maxPx) {
    const c = renderRows(doc, base, y, Math.min(L.outH, y + maxPx), { cache, background: bg });
    out.push(await c.convertToBlob({ type, quality: quality / 100 }));
  }
  return out;
}

/** PNG for the clipboard; shrunk to ≤ maxPixels (Google Docs paste limit 25 MP) when fit. */
export async function exportClipboard(doc, base, { fit = true, maxPixels = 25_000_000, cache = null } = {}) {
  const L = layout(doc, base);
  let k = 1;
  if (fit && L.outW * L.outH > maxPixels) k = Math.sqrt(maxPixels / (L.outW * L.outH));
  // canvas side limit
  k = Math.min(k, MAX_PART_PX * 2 / L.outH, MAX_PART_PX * 2 / L.outW);
  const c = renderRows(doc, base, 0, L.outH, { k, cache });
  return c.convertToBlob({ type: "image/png" });
}

/** Row-uniformity probe for smart page splitting (renders small strips on demand). */
function uniformProbe(doc, base, L, cache, windowRows) {
  let strip = null; // { y0, y1, data, w }
  const probeW = Math.min(L.outW, 2048);
  const k = probeW / L.outW;
  return (y) => {
    if (!strip || y < strip.y0 || y >= strip.y1) {
      const y1 = Math.min(L.outH, y + 1);
      const y0 = Math.max(0, y1 - windowRows - 1);
      const c = renderRows(doc, base, y0, y1, { k, cache, background: "#ffffff" });
      const g = c.getContext("2d", { willReadFrequently: true });
      strip = { y0, y1, w: c.width, h: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
    }
    const row = Math.min(strip.h - 1, Math.floor((y - strip.y0) * k));
    const d = strip.data;
    const o = row * strip.w * 4;
    for (let x = 1; x < strip.w; x++) {
      const i = o + x * 4;
      if (Math.abs(d[i] - d[o]) > 10 || Math.abs(d[i + 1] - d[o + 1]) > 10 || Math.abs(d[i + 2] - d[o + 2]) > 10) return false;
    }
    return true;
  };
}

/**
 * PDF: JPEG pages. opts: paper (a4 | a4-landscape | letter… | full), smart, stamp (URL + date line),
 * links (record.links in region CSS px), quality.
 */
export async function exportPdf(doc, base, { paper = "a4", smart = true, stamp = false, links = [], quality = 88, title = "", cache = null } = {}) {
  const L = layout(doc, base);
  const marginTop = stamp ? 22 : 0;
  const G = pdfGeometry({ outW: L.outW, outH: L.outH, scale: base.scale || 1, paper, marginTop });
  const probe = smart ? uniformProbe(doc, base, L, cache, Math.floor(G.sliceH * 0.2)) : null;
  const cuts = splitPoints(L.outH, G.sliceH, probe);
  // links: CSS px in the capture region → base px → output px
  const s = base.scale || 1;
  const outLinks = (links ?? [])
    .map((l) => ({ x: l.x * s - L.src.x + L.imgX, y: l.y * s - L.src.y + L.imgY, w: l.w * s, h: l.h * s, uri: l.href }))
    .filter((l) => l.uri && /^(https?|mailto|ftp):/i.test(l.uri));
  const line = stamp ? stampText(base) : "";
  const pages = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const y0 = cuts[i];
    const y1 = cuts[i + 1];
    const c = renderRows(doc, base, y0, y1, { cache, background: "#ffffff" });
    const blob = await c.convertToBlob({ type: "image/jpeg", quality: quality / 100 });
    const data = new Uint8Array(await blob.arrayBuffer());
    const hPt = (y1 - y0) * G.k;
    const pageH = G.full ? hPt + marginTop : G.pageH;
    const top = marginTop;
    pages.push({
      width: G.pageW,
      height: pageH,
      images: [{ data, pxW: c.width, pxH: c.height, x: G.margin, y: top, w: L.outW * G.k, h: hPt }],
      texts: stamp ? [{ x: 10, y: 14, size: 7, text: line }] : [],
      links: outLinks
        .filter((l) => l.y < y1 && l.y + l.h > y0 && l.w > 0 && l.h > 0)
        .map((l) => {
          const ly0 = Math.max(l.y, y0);
          const ly1 = Math.min(l.y + l.h, y1);
          return { x: G.margin + l.x * G.k, y: top + (ly0 - y0) * G.k, w: l.w * G.k, h: (ly1 - ly0) * G.k, uri: l.uri };
        }),
    });
  }
  return new Blob([buildPdf(pages, { title })], { type: "application/pdf" });
}

export async function blobToDataUrl(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(s)}`;
}

export function dataUrlToBlob(url) {
  const i = url.indexOf(",");
  const meta = url.slice(5, i);
  const bin = atob(url.slice(i + 1));
  const out = new Uint8Array(bin.length);
  for (let j = 0; j < bin.length; j++) out[j] = bin.charCodeAt(j);
  return new Blob([out], { type: meta.split(";")[0] });
}

/** base from stored image parts (data URLs) — editor and SW. */
export async function loadBase(record, images) {
  const sorted = [...images].sort((a, b) => a.index - b.index);
  const parts = [];
  let y = 0;
  let W = 0;
  for (const im of sorted) {
    const img = await createImageBitmap(dataUrlToBlob(im.dataUrl));
    parts.push({ img, y, w: img.width, h: img.height });
    y += img.height;
    W = Math.max(W, img.width);
  }
  return { parts, W, H: y, scale: record.scale || 1, url: record.url, title: record.title, createdAt: record.createdAt };
}
