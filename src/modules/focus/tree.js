// Procedural trees (original SVG drawn in code, no assets): each species is a set of parts that
// appear one after another as the tree grows (g = 0..1). A part grows by scaling from its base point
// between its thresholds t0..t1; the sprout fades out once the trunk is up. CSS (focus.css) adds the
// sway, the falling petals / leaves of a fully grown tree and the withered look.
export const SPECIES = [
  { id: "pine", name: "Thông" },
  { id: "cherry", name: "Anh đào" },
  { id: "maple", name: "Phong" },
  { id: "bamboo", name: "Tre" },
  { id: "cactus", name: "Xương rồng" },
];

function rng(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r1 = (x) => Math.round(x * 10) / 10;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (x) => x * x * (3 - 2 * x);

/** Scale (k) and opacity (o) of a part at growth g. f0 = growth at which it starts fading out. */
export function partState(t0, t1, g, f0 = null) {
  const k = t1 <= t0 ? (g >= t0 ? 1 : 0) : smooth(clamp01((g - t0) / (t1 - t0)));
  let o = k > 0 ? 1 : 0;
  if (f0 != null) o *= 1 - clamp01((g - f0) / 0.1);
  return { k: Math.round(k * 1000) / 1000, o: Math.round(o * 1000) / 1000 };
}

const part = (inner, t0, t1, ox, oy, f0 = null) =>
  `<g class="p" data-t0="${t0}" data-t1="${t1}" data-ox="${r1(ox)}" data-oy="${r1(oy)}"${f0 != null ? ` data-f0="${f0}"` : ""}>${inner}</g>`;

const GROUND = 196;

function sprout() {
  return part(
    `<path d="M100 ${GROUND} C100 186 100 182 100 178" stroke="#5a9a3c" stroke-width="3" fill="none" stroke-linecap="round"/>` +
      `<ellipse cx="93" cy="177" rx="8" ry="4" fill="#79b955" transform="rotate(-25 93 177)"/>` +
      `<ellipse cx="107" cy="176" rx="8" ry="4" fill="#8cc865" transform="rotate(25 107 176)"/>`,
    0,
    0.06,
    100,
    GROUND,
    0.22,
  );
}

function pine() {
  let s = part(`<rect x="95" y="118" width="10" height="${GROUND - 118}" rx="2" fill="#7a5230"/>`, 0.04, 0.32, 100, GROUND);
  const greens = ["#2f6b3a", "#367a42", "#3f8a4b", "#4a9a56"];
  const tiers = [];
  for (let i = 0; i < 4; i++) {
    const base = 168 - i * 27;
    const w = 128 - i * 26;
    const tip = base - 50;
    const t0 = 0.14 + i * 0.19;
    tiers.push(
      part(
        `<polygon points="${100 - w / 2},${base} ${100 + w / 2},${base} 100,${tip}" fill="${greens[i]}"/>` +
          `<polygon points="${100 - w / 2},${base} 100,${base} 100,${tip}" fill="#000" opacity=".08"/>`,
        t0,
        Math.min(1, t0 + 0.22),
        100,
        base,
      ),
    );
  }
  s += `<g class="sway">${tiers.join("")}`;
  const cones = [[78, 160], [121, 135], [88, 110], [112, 162]]
    .map(([x, y]) => `<ellipse cx="${x}" cy="${y}" rx="3.5" ry="5" fill="#8a5a2b"/>`)
    .join("");
  s += part(cones, 0.92, 1, 100, 140) + "</g>";
  return s;
}

function broadleaf(rand, { trunk, leaf, bloom, bloomT = 0.68, flowers = null, falling }) {
  let s = part(
    `<path d="M95 ${GROUND} C97 172 91 152 98 128 L105 128 C101 152 108 172 107 ${GROUND} Z" fill="${trunk}"/>`,
    0.04,
    0.3,
    101,
    GROUND,
  );
  s += part(
    `<path d="M100 140 C92 128 82 120 68 112" stroke="${trunk}" stroke-width="5" fill="none" stroke-linecap="round"/>` +
      `<path d="M103 134 C112 122 122 114 136 106" stroke="${trunk}" stroke-width="5" fill="none" stroke-linecap="round"/>` +
      `<path d="M101 128 C101 116 100 104 101 92" stroke="${trunk}" stroke-width="4" fill="none" stroke-linecap="round"/>`,
    0.24,
    0.42,
    101,
    138,
  );
  const blobs = [[100, 86, 30], [72, 104, 24], [130, 100, 26], [84, 78, 22], [118, 74, 22], [60, 92, 16], [142, 86, 17], [100, 112, 20]];
  let crown = "";
  blobs.forEach(([x, y, r], i) => {
    const t0 = 0.34 + (i / blobs.length) * 0.26;
    crown += part(`<circle cx="${x}" cy="${y}" r="${r}" fill="${leaf[i % leaf.length]}"/>`, t0, t0 + 0.14, x, y + r * 0.6);
  });
  blobs.forEach(([x, y, r], i) => {
    const t0 = bloomT + (i / blobs.length) * 0.18;
    const dx = (rand() - 0.5) * 6;
    crown += part(`<circle cx="${r1(x + dx)}" cy="${y - 2}" r="${r * 0.92}" fill="${bloom[i % bloom.length]}"/>`, t0, Math.min(1, t0 + 0.12), x, y);
  });
  if (flowers) {
    for (let i = 0; i < 16; i++) {
      const a = rand() * Math.PI * 2;
      const d = Math.sqrt(rand()) * 38;
      const x = 100 + Math.cos(a) * d * 1.25;
      const y = 92 + Math.sin(a) * d * 0.8;
      const t0 = 0.86 + rand() * 0.1;
      crown += part(
        `<g transform="translate(${r1(x)} ${r1(y)})">${[0, 72, 144, 216, 288].map((deg) => `<ellipse cx="0" cy="-3.2" rx="2.2" ry="3.2" fill="${flowers[0]}" transform="rotate(${deg})"/>`).join("")}<circle r="1.6" fill="${flowers[1]}"/></g>`,
        t0,
        Math.min(1, t0 + 0.06),
        x,
        y,
      );
    }
  }
  s += `<g class="sway">${crown}</g>`;
  // falling petals / leaves (shown by CSS once the tree is fully grown)
  let fall = "";
  for (let i = 0; i < 7; i++) {
    const x = 50 + rand() * 100;
    fall += `<ellipse class="fall" style="--d:${r1(rand() * 6)}s;--x:${r1((rand() - 0.5) * 50)}px" cx="${r1(x)}" cy="${r1(80 + rand() * 30)}" rx="2.6" ry="1.6" fill="${falling[i % falling.length]}"/>`;
  }
  return s + `<g class="falls">${fall}</g>`;
}

function bamboo(rand) {
  let s = "";
  const stalks = [[72, 128, 0.04], [93, 168, 0.12], [113, 150, 0.3], [133, 112, 0.5]];
  for (const [x, h, start] of stalks) {
    const n = Math.round(h / 22);
    const seg = h / n;
    const range = 0.42;
    let st = "";
    for (let j = 0; j < n; j++) {
      const y = GROUND - (j + 1) * seg;
      const t0 = start + (j / n) * range;
      const leaf =
        j >= n - 3 && rand() < 0.8
          ? `<ellipse cx="${x + (j % 2 ? 12 : -12)}" cy="${r1(y + 4)}" rx="12" ry="3.4" fill="${j % 2 ? "#7dbb5b" : "#6cab4c"}" transform="rotate(${j % 2 ? -22 : 22} ${x} ${r1(y + 4)})"/>`
          : "";
      st += part(
        `<rect x="${x - 4.5}" y="${r1(y)}" width="9" height="${r1(seg)}" rx="2" fill="${j % 2 ? "#6fae4f" : "#67a648"}"/>` +
          `<rect x="${x - 5.5}" y="${r1(y + seg - 2)}" width="11" height="2.4" rx="1" fill="#4b7f33"/>` +
          leaf,
        r1(t0 * 1000) / 1000,
        Math.min(1, r1((t0 + (range / n) * 1.6) * 1000) / 1000),
        x,
        y + seg,
      );
    }
    s += st;
  }
  return `<g class="sway">${s}</g>`;
}

function cactus() {
  let s = part(
    `<rect x="88" y="88" width="24" height="${GROUND - 88}" rx="12" fill="#4f9a55"/>` +
      `<path d="M95 96 V${GROUND - 2} M100 92 V${GROUND - 2} M105 96 V${GROUND - 2}" stroke="#3d8344" stroke-width="1.4"/>`,
    0.04,
    0.55,
    100,
    GROUND,
  );
  s += part(`<path d="M89 152 H74 Q68 152 68 146 V118 Q68 110 76 110 Q82 110 82 118 V140 H89 Z" fill="#56a25c"/>`, 0.45, 0.68, 89, 150);
  s += part(`<path d="M111 132 H126 Q132 132 132 126 V102 Q132 94 124 94 Q118 94 118 102 V122 H111 Z" fill="#56a25c"/>`, 0.6, 0.82, 111, 130);
  const spines = [[90, 120], [110, 150], [92, 170], [108, 108], [70, 126], [130, 112], [100, 140]]
    .map(([x, y]) => `<path d="M${x} ${y} l-3 -2 M${x} ${y} l3 -2" stroke="#e8f0d8" stroke-width="1"/>`)
    .join("");
  s += part(spines, 0.7, 0.85, 100, 150);
  s += part(
    `<g transform="translate(100 86)">${[0, 60, 120, 180, 240, 300].map((d) => `<ellipse cx="0" cy="-7" rx="4" ry="7" fill="#f06a8f" transform="rotate(${d})"/>`).join("")}<circle r="3.2" fill="#ffd166"/></g>`,
    0.88,
    1,
    100,
    88,
  );
  return s;
}

/** SVG markup of a tree (all parts present; call applyGrowth to show growth g). */
export function treeSvg(species, { seed = 7, label = "" } = {}) {
  const rand = rng(seed);
  let body;
  switch (species) {
    case "cherry":
      body = broadleaf(rand, { trunk: "#6b4a3a", leaf: ["#9ccc7a", "#8bc06a", "#a8d486"], bloom: ["#f7c1d0", "#f4a7bd", "#fbd5e0"], flowers: ["#fff0f4", "#e36b8f"], falling: ["#f6b3c6", "#fbd5e0"] });
      break;
    case "maple":
      body = broadleaf(rand, { trunk: "#5e3f2c", leaf: ["#8dbf63", "#7fb257", "#9ccc70"], bloom: ["#e8833a", "#d9622b", "#c2452d", "#f0a53a"], bloomT: 0.7, falling: ["#e8833a", "#d9622b", "#f0a53a"] });
      break;
    case "bamboo":
      body = bamboo(rand);
      break;
    case "cactus":
      body = cactus();
      break;
    default:
      body = pine();
  }
  return (
    `<svg class="tree tree-${species}" viewBox="0 0 200 220" role="img"${label ? ` aria-label="${label.replace(/"/g, "&quot;")}"` : ' aria-hidden="true"'} xmlns="http://www.w3.org/2000/svg">` +
    `<circle class="sky" cx="100" cy="118" r="98"/>` +
    `<ellipse cx="100" cy="${GROUND + 4}" rx="76" ry="11" fill="#8b6a4a"/>` +
    `<ellipse cx="100" cy="${GROUND}" rx="70" ry="7" fill="#7aa857"/>` +
    sprout() +
    body +
    `</svg>`
  );
}

/** Show growth g (0..1) on a rendered tree svg. */
export function applyGrowth(svg, g) {
  if (!svg) return;
  for (const el of svg.querySelectorAll(".p")) {
    const d = el.dataset;
    const { k, o } = partState(Number(d.t0), Number(d.t1), g, d.f0 != null ? Number(d.f0) : null);
    el.style.transformBox = "view-box";
    el.style.transformOrigin = `${d.ox}px ${d.oy}px`;
    el.style.transform = `scale(${k})`;
    el.style.opacity = String(o);
  }
  svg.classList.toggle("full", g >= 1);
}
