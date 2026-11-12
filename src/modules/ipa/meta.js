export default {
  id: "ipa",
  title: "Phiên âm IPA",
  description: "phiên âm IPA tiếng Anh (Mỹ) cho từ / cụm ngắn trong popup tra từ — ~126 nghìn từ offline (CMUdict), tra online khi thiếu, nút đọc.",
  lookupParts: [{ id: "ipa", label: "IPA" }],
  defaults: {
    enabled: true,
    lengthMarks: false, // iː uː ɑː ɔː ɝː (dictionary style) instead of i u ɑ ɔ ɝ
    rhotic: "r", // "r" (learner dictionaries) | "ɹ" (strict IPA)
    showVariants: true, // up to 3 pronunciations per word
    derive: true, // guess unknown inflections from a known stem (-s, -ed, -ing, -ly…), marked ≈
    maxWords: 5, // selections with more words get no IPA section
    online: true, // words missing offline → online dictionary
    onlineUrl: "https://api.dictionaryapi.dev/api/v2/entries/en/{word}",
    webUrl: "https://en.wiktionary.org/wiki/{word}", // link shown on errors
    ttsRate: 0.9,
  },
};
