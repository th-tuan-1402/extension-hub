// DOM building + CSS shared by the content script and the options preview.
// Segments come from the tokenizer: [text] or [text, reading, grade, jlpt].
// Everything is built with createElement/textContent — page text is never parsed as HTML.

export const WRAP_TAG = "furi-w"; // wraps the furiganated copy of one text node
export const BASE_TAG = "furi-b"; // kanji under the ruby (colorable on its own)

/** Colors easy → hard. Index: 0 N5/grade 1-2 … 4 N1/jinmeiyō. */
export const THEMES = {
  rainbow: { label: "Cầu vồng", colors: ["#2e9d4a", "#1f7fd1", "#7b4fd6", "#e08a00", "#d93636"] },
  ocean: { label: "Đại dương", colors: ["#3fa7c9", "#2a86c0", "#2563b0", "#2b43a0", "#3b2a8c"] },
  ember: { label: "Than hồng", colors: ["#c9a000", "#e08a00", "#dc6414", "#cc3a1f", "#a3122a"] },
  forest: { label: "Rừng", colors: ["#7fae2e", "#3f9b3a", "#1d8a5a", "#14736f", "#155a73"] },
  mono: { label: "Đơn sắc", colors: ["#7a7a7a", "#666", "#525252", "#3d3d3d", "#262626"] },
};

/** Level value on the ruby → color index, per "color by" mode. */
export const LEVELS = {
  jlpt: { attr: "j", map: { 5: 0, 4: 1, 3: 2, 2: 3, 1: 4 }, legend: ["N5", "N4", "N3", "N2", "N1"] },
  grade: {
    attr: "g",
    map: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 2, 6: 2, 8: 3, 9: 4, 10: 4 },
    legend: ["Lớp 1–2", "Lớp 3–4", "Lớp 5–6", "Trung học", "Nhân danh"],
  },
};

/** Build a fragment with <ruby> for every segment that has a reading. */
export function buildFragment(doc, segs) {
  const frag = doc.createDocumentFragment();
  for (const s of segs) {
    if (s.length === 1) {
      frag.append(s[0]);
      continue;
    }
    const ruby = doc.createElement("ruby");
    ruby.className = "fl-r";
    if (s[2]) ruby.setAttribute("data-g", s[2]);
    if (s[3]) ruby.setAttribute("data-j", s[3]);
    const base = doc.createElement(BASE_TAG);
    base.textContent = s[0];
    const rt = doc.createElement("rt");
    rt.className = "fl-rt";
    rt.textContent = s[1];
    ruby.append(base, rt);
    frag.append(ruby);
  }
  return frag;
}

/** CSS for the furiganated nodes, derived from the settings. */
export function buildCss(st) {
  const r = `${WRAP_TAG} ruby.fl-r`;
  const css = [
    `${WRAP_TAG},${BASE_TAG}{all:unset}`, // inline, immune to page rules like `* {display:block}`
    `${r}{ruby-position:over;ruby-align:center}`,
    `${r}>rt.fl-rt{font-size:.5em;line-height:1;font-weight:normal;font-style:normal;text-transform:none;letter-spacing:0}`,
  ];
  if (st.unselectable) css.push(`${r}>rt.fl-rt{user-select:none;-webkit-user-select:none}`);
  if (st.hoverOnly) {
    css.push(`${r}>rt.fl-rt{visibility:hidden}`, `${r}:hover>rt.fl-rt{visibility:visible}`);
  }
  if (st.colorEnabled) {
    const lv = LEVELS[st.colorBy] ?? LEVELS.jlpt;
    const colors = (THEMES[st.colorTheme] ?? THEMES.rainbow).colors;
    const target = st.colorWhat === "base" ? `>${BASE_TAG}` : ">rt.fl-rt";
    for (const [value, idx] of Object.entries(lv.map)) {
      css.push(`${r}[data-${lv.attr}="${value}"]${target}{color:${colors[idx]}}`);
    }
  }
  return css.join("\n");
}
