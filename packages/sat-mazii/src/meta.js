export default {
  id: "mazii",
  title: "Mazii",
  description: "tra từ Nhật–Việt qua API Mazii (thay extension Mazii): nghĩa, Hán Việt, ví dụ ngay trong popup.",
  // Parts of the popup section the user can show / hide (core popup chips; elements carry data-part).
  lookupParts: [
    { id: "hanviet", label: "Hán Việt" },
    { id: "meaning", label: "Nghĩa" },
    { id: "example", label: "Ví dụ" },
    { id: "kanji", label: "Chữ Hán" },
    { id: "level", label: "JLPT" },
  ],
  // Layer drawn by the annotate module (contract: docs/MODULES.md › Annotation layers).
  annotationLayers: [
    {
      id: "ja.hanviet",
      lang: "ja",
      label: "Hán Việt",
      method: "hanvietLayer",
      status: "hanvietStatus",
      defaultOn: false,
      position: "under",
      chars: "[㐀-䶿一-鿿豈-﫿々]|[\\uD840-\\uD87E][\\uDC00-\\uDFFF]",
      order: 20,
      hint: "Âm Hán Việt từng chữ Hán (API chữ Hán của Mazii, lưu lại trên máy), ghép theo từ: 勉強 → MIỄN CƯỜNG.",
    },
  ],
  // chrome.storage.local keys a hub before the split kept for this module (docs/adr/0001 §4c)
  handoff: { local: ["mazii:hanviet"] },
  defaults: {
    enabled: true,
    dict: "javi", // "ja" + target language: javi | jaen
    maxWords: 2, // entries shown per lookup
    maxMeanings: 4, // meanings per entry
    maxExamples: 1, // examples per meaning (0–2)
    showKanji: true, // Hán Việt / on / kun block for the kanji in the word
    // ---- endpoint (editable in the options tab; "Khôi phục mặc định" resets these) ----
    baseUrl: "https://mazii.net",
    wordPath: "/api/search/word/v3",
    kanjiPath: "/api/search/kanji/v3",
    webUrl: "https://mazii.net/vi-VN/search/word/{dict}/{word}", // "Mở trên Mazii" link
    headers: { "Content-Type": "application/json" }, // extra static headers
    secretHeader: "x-no-encryption", // header name; its value is a secret (chrome.storage.local)
    cookieName: "token-id", // login cookie on baseUrl
    sendAuth: false, // send the login token with searches (not needed for word/kanji search)
    authHeader: "Authorization",
  },
};
