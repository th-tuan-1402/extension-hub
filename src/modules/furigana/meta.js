export default {
  id: "furigana",
  title: "Furigana",
  description: "furigana (hiragana / katakana / romaji) trên chữ Hán, kể cả trong iframe; cung cấp tách từ tiếng Nhật cho popup tra từ.",
  offscreenReasons: ["WORKERS"],
  defaults: {
    autoStart: true, // furiganate every page on load
    mode: "hiragana", // hiragana | katakana | romaji
    unselectable: true, // furigana is skipped when selecting / copying
    hoverOnly: false, // furigana only shows while the mouse is over the word
    maxEntries: 5000, // max text nodes furiganated per frame and page load
    colorEnabled: false, // color words by level
    colorBy: "jlpt", // jlpt | grade
    colorWhat: "rt", // rt (furigana) | base (kanji)
    colorTheme: "rainbow",
  },
};
