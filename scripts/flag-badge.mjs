// Small flag in the top-right corner of a satellite icon (Learning-JP / Learning-EN), so the toolbar shows which
// language pack it is. Build-time only: used by packages/sat-<bundle>/icon.mjs, rendered by scripts/make-icons.mjs.
import { pigSvg, pigMiniSvg } from "../packages/hub/src/core/mascot.js";

// Flag box (3:2) per viewBox: the mini face is 32×32, the whole pig 120×120.
const BOX = { 32: { x: 17.5, y: 0.8, w: 14, h: 9.4, r: 1.2, line: 0.7 }, 120: { x: 72, y: 2, w: 46, h: 30.6, r: 3.5, line: 1.6 } };

const frame = ({ x, y, w, h, r, line }) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="none" stroke="#475569" stroke-width="${line}"/>`;

/** Japan: white field, red disc. */
function jp(b) {
  const { x, y, w, h, r } = b;
  return `<g class="flag flag-jp">
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="#ffffff"/>
    <circle cx="${x + w / 2}" cy="${y + h / 2}" r="${h * 0.3}" fill="#bc002d"/>
    ${frame(b)}
  </g>`;
}

/** United Kingdom (simplified Union Jack): blue field, white + red saltire, white + red cross. */
function en(b, uid) {
  const { x, y, w, h, r } = b;
  const id = `flag-en-${uid}`;
  const diag = `M${x} ${y} L${x + w} ${y + h} M${x + w} ${y} L${x} ${y + h}`;
  const cross = `M${x + w / 2} ${y} V${y + h} M${x} ${y + h / 2} H${x + w}`;
  return `<g class="flag flag-en">
    <clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath>
    <g clip-path="url(#${id})">
      <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#012169"/>
      <path d="${diag}" stroke="#ffffff" stroke-width="${h * 0.3}"/>
      <path d="${diag}" stroke="#c8102e" stroke-width="${h * 0.1}"/>
      <path d="${cross}" stroke="#ffffff" stroke-width="${h * 0.34}"/>
      <path d="${cross}" stroke="#c8102e" stroke-width="${h * 0.2}"/>
    </g>
    ${frame(b)}
  </g>`;
}

const FLAGS = { jp, en };

/** The Lens Hub pig with a flag ("jp" | "en") in its top-right corner; 16 / 32 px = mini face, larger = whole pig. */
export function pigWithFlag(flag, uid, px, label) {
  const mini = px <= 32;
  const svg = mini ? pigMiniSvg(uid) : pigSvg(uid, "static");
  const badge = FLAGS[flag](BOX[mini ? 32 : 120], uid);
  const i = svg.lastIndexOf("</svg>");
  return (svg.slice(0, i) + badge + "\n" + svg.slice(i)).replace(/aria-label="[^"]*"/, `aria-label="${label}"`);
}
