// Draws the toolbar icons (no image deps): a rounded tile with a "ruby" glyph —
// a thin bar (furigana) over two blocks (kanji). Writes icons/{active,inactive}-{16,32,48,128}.png.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const SIZES = [16, 32, 48, 128];
const STATES = { active: [200, 55, 45], inactive: [150, 155, 160] };

// Shapes on a 128-unit canvas: [x, y, w, h, radius, color]
function shapes(bg) {
  const W = [255, 255, 255];
  return [
    [4, 4, 120, 120, 26, bg],
    [30, 30, 68, 12, 6, W], // furigana bar
    [22, 56, 38, 46, 6, W], // kanji block 1
    [68, 56, 38, 46, 6, W], // kanji block 2
  ];
}

function inRounded(px, py, [x, y, w, h, r]) {
  if (px < x || py < y || px > x + w || py > y + h) return false;
  const cx = Math.min(Math.max(px, x + r), x + w - r);
  const cy = Math.min(Math.max(py, y + r), y + h - r);
  return (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
}

function render(size, bg) {
  const ss = 4; // supersampling per axis
  const px = new Uint8Array(size * size * 4);
  const list = shapes(bg);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = ((x + (sx + 0.5) / ss) * 128) / size;
          const v = ((y + (sy + 0.5) / ss) * 128) / size;
          let hit = null;
          for (const s of list) if (inRounded(u, v, s)) hit = s[5]; // last shape wins
          if (hit) { r += hit[0]; g += hit[1]; b += hit[2]; a += 255; }
        }
      }
      const n = ss * ss;
      const covered = a / 255;
      const i = (y * size + x) * 4;
      px[i] = covered ? r / covered : 0;
      px[i + 1] = covered ? g / covered : 0;
      px[i + 2] = covered ? b / covered : 0;
      px[i + 3] = a / n;
    }
  }
  return px;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("icons", { recursive: true });
for (const [state, color] of Object.entries(STATES)) {
  for (const size of SIZES) writeFileSync(`icons/${state}-${size}.png`, png(size, render(size, color)));
}
console.log("icons written");
