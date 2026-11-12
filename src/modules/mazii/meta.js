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
