import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPdf, pdfString, jpegSize } from "./pdf.js";

// Smallest useful JPEG-shaped bytes: SOI + SOF0 (2×3 px) + EOI. The writer embeds bytes as-is.
const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x03, 0x00, 0x02, 0x03, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0xff, 0xd9]);

const latin1 = (bytes) => Buffer.from(bytes).toString("latin1");

function parse(text) {
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)[1]);
  const xref = text.slice(startxref);
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(xref);
  const entries = xref.split("\n").slice(2, 2 + Number(count));
  return { startxref, first: Number(first), count: Number(count), entries };
}

test("buildPdf: header, xref offsets point at objects, trailer", () => {
  const pages = [1, 2, 3].map((i) => ({
    width: 595.28,
    height: 841.89,
    images: [{ data: FAKE_JPEG, pxW: 2, pxH: 3, x: 0, y: 0, w: 595.28, h: 800 }],
    texts: i === 1 ? [{ x: 10, y: 14, size: 7, text: "https://example.com · 2026" }] : [],
    links: i === 2 ? [{ x: 10, y: 20, w: 100, h: 12, uri: "https://example.com/a(b)" }] : [],
  }));
  const bytes = buildPdf(pages, { title: "Trang thử" });
  const text = latin1(bytes);
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.endsWith("%%EOF\n"));
  const { startxref, first, count, entries } = parse(text);
  assert.equal(text.slice(startxref, startxref + 4), "xref");
  assert.equal(first, 0);
  assert.equal(entries[0], "0000000000 65535 f ");
  for (let n = 1; n < count; n++) {
    const off = Number(entries[n].slice(0, 10));
    assert.ok(text.startsWith(`${n} 0 obj\n`, off), `object ${n} at ${off}`);
  }
  assert.match(text, new RegExp(`/Size ${count} /Root 1 0 R`));
  assert.match(text, /\/Type \/Pages \/Kids \[[^\]]+\] \/Count 3 >>/);
  assert.equal((text.match(/\/Type \/Page\b/g) ?? []).length, 3);
  assert.equal((text.match(/\/Filter \/DCTDecode/g) ?? []).length, 3);
  assert.equal((text.match(/\/Subtype \/Link/g) ?? []).length, 1);
  assert.match(text, /\/URI \(https:\/\/example\.com\/a\\\(b\\\)\)/);
  assert.match(text, /\(https:\/\/example\.com \? 2026\) Tj/);
  // stream lengths match
  for (const m of text.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
    const start = m.index + m[0].length;
    assert.equal(text.slice(start + Number(m[1]), start + Number(m[1]) + 10), "\nendstream");
  }
});

test("buildPdf: image placement uses a bottom-left origin", () => {
  const text = latin1(buildPdf([{ width: 600, height: 800, images: [{ data: FAKE_JPEG, pxW: 2, pxH: 3, x: 0, y: 100, w: 600, h: 300 }] }]));
  assert.match(text, /q 600 0 0 300 0 400 cm \/Im0 Do Q/);
  assert.match(text, /\/Width 2 \/Height 3/);
});

test("pdfString escapes and strips non-ASCII", () => {
  assert.equal(pdfString("a(b)\\c"), "(a\\(b\\)\\\\c)");
  assert.equal(pdfString("Tiếng"), "(Ti?ng)");
});

test("jpegSize reads SOF", () => {
  assert.deepEqual(jpegSize(FAKE_JPEG), { w: 2, h: 3 });
});
