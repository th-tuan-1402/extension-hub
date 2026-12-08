// Minimal PDF 1.4 writer (pure, unit tested): JPEG image pages (DCTDecode), optional
// Helvetica text lines and URI link annotations. No dependencies.
//
// buildPdf(pages, { title }) → Uint8Array
//   page = { width, height,                       // points (1/72 in)
//            images: [{ data: Uint8Array (JPEG), pxW, pxH, x, y, w, h }],   // top-left origin, points
//            texts:  [{ x, y, size, text }],       // y = baseline from top
//            links:  [{ x, y, w, h, uri }] }       // top-left origin, points

const enc = (s) => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
  return out;
};

/** PDF literal string: printable ASCII only, escape \ ( ). */
export function pdfString(s) {
  const ascii = String(s).replace(/[^\x20-\x7e]/g, "?");
  return `(${ascii.replace(/[\\()]/g, (c) => "\\" + c)})`;
}

const num = (n) => {
  const r = Math.round(n * 100) / 100;
  return Object.is(r, -0) ? "0" : String(r);
};

export function buildPdf(pages, { title = "", producer = "Lens Hub" } = {}) {
  const chunks = [];
  let length = 0;
  const offsets = []; // object number → byte offset
  const push = (x) => {
    const b = typeof x === "string" ? enc(x) : x;
    chunks.push(b);
    length += b.length;
  };

  // Object numbers: 1 catalog, 2 pages, 3 info, 4 font, then per page objects.
  let next = 5;
  const alloc = () => next++;
  const pageRefs = [];
  const plan = pages.map((p) => {
    const page = alloc();
    const content = alloc();
    const images = (p.images ?? []).map(() => alloc());
    const links = (p.links ?? []).map(() => alloc());
    pageRefs.push(page);
    return { p, page, content, images, links };
  });

  const obj = (n, body) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    if (typeof body === "string") push(body);
    else body();
    push("\nendobj\n");
  };
  const stream = (n, dict, data) =>
    obj(n, () => {
      push(`<< ${dict} /Length ${data.length} >>\nstream\n`);
      push(data);
      push("\nendstream");
    });

  push("%PDF-1.4\n");
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a])); // binary marker comment

  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, `<< /Type /Pages /Kids [${pageRefs.map((r) => `${r} 0 R`).join(" ")}] /Count ${pageRefs.length} >>`);
  obj(3, `<< /Producer ${pdfString(producer)}${title ? ` /Title ${pdfString(title)}` : ""} >>`);
  obj(4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");

  for (const { p, page, content, images, links } of plan) {
    const H = p.height;
    const xobj = images.map((ref, i) => `/Im${i} ${ref} 0 R`).join(" ");
    obj(
      page,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.width)} ${num(H)}] /Contents ${content} 0 R ` +
        `/Resources << /XObject << ${xobj} >> /Font << /F1 4 0 R >> >>` +
        (links.length ? ` /Annots [${links.map((r) => `${r} 0 R`).join(" ")}]` : "") +
        " >>",
    );
    let ops = "";
    (p.images ?? []).forEach((im, i) => {
      ops += `q ${num(im.w)} 0 0 ${num(im.h)} ${num(im.x)} ${num(H - im.y - im.h)} cm /Im${i} Do Q\n`;
    });
    for (const t of p.texts ?? []) {
      ops += `BT /F1 ${num(t.size)} Tf 0.35 0.35 0.35 rg ${num(t.x)} ${num(H - t.y)} Td ${pdfString(t.text)} Tj ET\n`;
    }
    stream(content, "", enc(ops));
    (p.images ?? []).forEach((im, i) => {
      stream(images[i], `/Type /XObject /Subtype /Image /Width ${im.pxW} /Height ${im.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, im.data);
    });
    (p.links ?? []).forEach((l, i) => {
      const x0 = l.x;
      const y0 = H - l.y - l.h;
      obj(
        links[i],
        `<< /Type /Annot /Subtype /Link /Rect [${num(x0)} ${num(y0)} ${num(x0 + l.w)} ${num(y0 + l.h)}] /Border [0 0 0] ` +
          `/A << /S /URI /URI ${pdfString(l.uri)} >> >>`,
      );
    });
  }

  const xref = length;
  const size = next;
  let x = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let n = 1; n < size; n++) x += `${String(offsets[n] ?? 0).padStart(10, "0")} 00000 n \n`;
  push(x);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** JPEG pixel size from its SOF marker (for sanity checks). */
export function jpegSize(bytes) {
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xff) return null;
    const m = bytes[i + 1];
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8] };
    }
    i += 2 + len;
  }
  return null;
}
