// Colors of the reading layer (JLPT / school grade). Pure, used by background.js and meta.js (theme list).
// The DOM of annotated text (ruby, CSS) lives in the annotate module (src/modules/annotate/render.js).

/** Colors easy → hard. Index: 0 N5/grade 1-2 … 4 N1/jinmeiyō. */
export const THEMES = {
  rainbow: { label: "Cầu vồng", colors: ["#2e9d4a", "#1f7fd1", "#7b4fd6", "#e08a00", "#d93636"] },
  ocean: { label: "Đại dương", colors: ["#3fa7c9", "#2a86c0", "#2563b0", "#2b43a0", "#3b2a8c"] },
  ember: { label: "Than hồng", colors: ["#c9a000", "#e08a00", "#dc6414", "#cc3a1f", "#a3122a"] },
  forest: { label: "Rừng", colors: ["#7fae2e", "#3f9b3a", "#1d8a5a", "#14736f", "#155a73"] },
  mono: { label: "Đơn sắc", colors: ["#7a7a7a", "#666", "#525252", "#3d3d3d", "#262626"] },
};

/** Level value of a word → color index, per "color by" mode. */
export const LEVELS = {
  jlpt: { attr: "j", map: { 5: 0, 4: 1, 3: 2, 2: 3, 1: 4 }, legend: ["N5", "N4", "N3", "N2", "N1"] },
  grade: {
    attr: "g",
    map: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 2, 6: 2, 8: 3, 9: 4, 10: 4 },
    legend: ["Lớp 1–2", "Lớp 3–4", "Lớp 5–6", "Trung học", "Nhân danh"],
  },
};

/** Color of a segment { g, j } under the settings, or null (coloring off / unknown level). */
export function levelColor(st, seg) {
  if (!st?.colorEnabled) return null;
  const lv = LEVELS[st.colorBy] ?? LEVELS.jlpt;
  const idx = lv.map[seg?.[lv.attr]];
  if (idx == null) return null;
  return (THEMES[st.colorTheme] ?? THEMES.rainbow).colors[idx];
}

/** Layer segments → the same with `color` (on the reading) or `baseColor` (on the kanji). g / j dropped. */
export function colorize(segs, st) {
  return segs.map(({ g, j, ...s }) => {
    if (!s.ann) return s;
    const c = levelColor(st, { g, j });
    if (c) s[st.colorWhat === "base" ? "baseColor" : "color"] = c;
    return s;
  });
}
