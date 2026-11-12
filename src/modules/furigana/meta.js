import { THEMES, LEVELS } from "./render.js";

// Kanji, iteration marks and the small ヵ/ヶ counters: text nodes without one need no reading.
const KANJI = "[㐀-䶿一-鿿豈-﫿々〆ヵヶ]|[\\uD840-\\uD87E][\\uDC00-\\uDFFF]";

export default {
  id: "furigana",
  title: "Furigana",
  description: "lớp chú thích cách đọc tiếng Nhật (hiragana / katakana / romaji, tô màu JLPT) cho module Chú thích; cung cấp tách từ tiếng Nhật cho popup tra từ và sổ từ.",
  offscreenReasons: ["WORKERS"],
  // Layers drawn by the annotate module (contract: docs/MODULES.md › Annotation layers).
  // Their options are shown and stored by the annotate module (m:annotate.layers[id].opts).
  annotationLayers: [
    {
      id: "ja.reading",
      lang: "ja",
      label: "Cách đọc (furigana)",
      method: "readingLayer",
      defaultOn: true,
      position: "over",
      chars: KANJI,
      order: 10,
      options: [
        { key: "mode", label: "Kiểu furigana", type: "choice", default: "hiragana", choices: [["hiragana", "ひらがな"], ["katakana", "カタカナ"], ["romaji", "Romaji"]] },
        { key: "colorEnabled", label: "Tô màu theo cấp độ", hint: "Mỗi từ mang cấp độ của chữ Hán khó nhất trong từ.", type: "switch", default: false },
        { key: "colorBy", label: "Theo", type: "choice", default: "jlpt", when: "colorEnabled", choices: [["jlpt", "JLPT"], ["grade", "Lớp học (Nhật)"]] },
        { key: "colorWhat", label: "Tô", type: "choice", default: "rt", when: "colorEnabled", choices: [["rt", "Furigana"], ["base", "Chữ Hán"]] },
        { key: "colorTheme", label: "Bảng màu", type: "select", default: "rainbow", when: "colorEnabled", choices: Object.entries(THEMES).map(([v, t]) => [v, t.label]) },
        { type: "legend", when: "colorEnabled", items: (o) => (LEVELS[o.colorBy] ?? LEVELS.jlpt).legend.map((l, i) => [l, (THEMES[o.colorTheme] ?? THEMES.rainbow).colors[i]]) },
      ],
    },
    { id: "ja.romaji", lang: "ja", label: "Romaji", method: "romajiLayer", defaultOn: false, position: "under", chars: KANJI, order: 30 },
  ],
  defaults: {
    enabled: true,
  },
};
