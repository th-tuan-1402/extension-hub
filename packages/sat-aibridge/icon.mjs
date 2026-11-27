// Icon of the "Cầu nối AI" satellite (source of icons/*.png; rendered by scripts/make-icons.mjs).
// Still the Lens Hub pig, recoloured with AI accents (violet → cyan instead of pink / gold) and a generic sci-fi HUD
// monocle over its right eye: a translucent cyan lens, a reticle round the pupil, a small bar readout and an arm to
// the ear. Not taken from any franchise. 16 / 32 px use the simplified face; 48 / 128 px the whole pig.
import { pigSvg, pigMiniSvg } from "../hub/src/core/mascot.js";

const RECOLOR = {
  // skin: pink → violet (with a cyan highlight in the body gradient)
  "#ffe0e7": "#cffafe", "#ffb6c6": "#a78bfa", "#f28ea8": "#7c3aed", "#f7a3b7": "#a78bfa", "#f08ba5": "#7c3aed",
  "#ef7f9b": "#6d28d9", "#ff8fab": "#f0abfc", "#ffb0c0": "#c4b5fd", "#e57a93": "#6d28d9", "#b8456a": "#3b0764",
  "#d9718c": "#5b21b6", "#f598b0": "#8b5cf6", "#ffb3c4": "#a78bfa", "#ff98b0": "#c4b5fd", "#d9617f": "#6d28d9",
  "#a83a5e": "#3b0764",
  // the gold nugget → a cyan data crystal
  "#fff3b0": "#cffafe", "#ffd23f": "#67e8f9", "#f2a10c": "#06b6d4", "#c47508": "#0e7490", "#b06a06": "#155e75",
  "#fff6c4": "#ecfeff", "#ffd84d": "#a5f3fc", "#e89800": "#0891b2", "#c97c00": "#0e7490", "#fff7cf": "#ecfeff",
  "#e7a400": "#06b6d4", "#fff0a0": "#cffafe", "#ffc928": "#22d3ee", "#d38a00": "#0e7490", "#a86200": "#155e75",
};
const recolor = (svg) => svg.replace(/#[0-9a-f]{6}\b/gi, (c) => RECOLOR[c.toLowerCase()] ?? c);

// viewBox 120: right eye at (73, 45)
const scouter = `<g class="scouter">
    <path d="M84.5 40 L95 30.5" fill="none" stroke="#0e7490" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="95.5" cy="30" r="3.4" fill="#155e75" stroke="#ecfeff" stroke-width=".8"/>
    <rect x="62.5" y="36" width="22" height="18" rx="3.5" fill="#22d3ee" fill-opacity=".42" stroke="#0e7490" stroke-width="1.8"/>
    <circle cx="73" cy="45" r="5.6" fill="none" stroke="#f0abfc" stroke-width=".9"/>
    <path d="M73 38.6 v2.2 M73 49.2 v2.2 M66.6 45 h2.2 M77.2 45 h2.2" stroke="#f0abfc" stroke-width=".9" stroke-linecap="round"/>
    <path d="M65 39.4 h5 M65 41.6 h3.2" stroke="#ecfeff" stroke-width="1" stroke-linecap="round"/>
    <path d="M78 51.2 h1.4 M80.4 51.2 h1.4 M82.8 50 v1.2" stroke="#ecfeff" stroke-width="1" stroke-linecap="round"/>
  </g>`;
// viewBox 32: right eye at (20, 14) — fewer, bolder strokes so it still reads at 16 px
const scouterMini = `<path d="M24.6 12.4 L28.2 8.8" stroke="#0e7490" stroke-width="1.3" stroke-linecap="round"/>
  <circle cx="28.4" cy="8.6" r="1.2" fill="#155e75"/>
  <rect x="16.6" y="10.6" width="8" height="6.6" rx="1.4" fill="#22d3ee" fill-opacity=".6" stroke="#0e7490" stroke-width="1"/>
  <path d="M17.8 12 h2.6" stroke="#ecfeff" stroke-width=".8" stroke-linecap="round"/>`;

/** SVG of the satellite icon for a pixel size (uid keeps gradient ids unique). */
export function iconSvg(uid, px) {
  if (px <= 32) {
    const grad = `<linearGradient id="ai-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b197fc"/><stop offset="1" stop-color="#67e8f9"/></linearGradient>`;
    return recolor(pigMiniSvg(uid))
      .replace("<defs>", `<defs>${grad}`)
      .replace('<circle cx="16" cy="16.5" r="10.2" fill="#a78bfa"/>', `<circle cx="16" cy="16.5" r="10.2" fill="url(#ai-${uid})"/>`)
      .replace('aria-label="Icon Lens Hub"', 'aria-label="Icon Lens Hub · Cầu nối AI"')
      .replace("</svg>", `${scouterMini}\n</svg>`);
  }
  return recolor(pigSvg(uid, "static"))
    .replace('aria-label="Heo đội chong chóng tre ôm cục vàng"', 'aria-label="Heo AI đeo kính đo chỉ số"')
    .replace(/<\/g>\s*<\/svg>$/, `${scouter}\n  </g>\n</svg>`);
}
