export default {
  id: "translate",
  title: "Dịch",
  description: "dịch từ / câu bằng Google, Bing, Yandex (không cần khoá) + đọc to — engine lấy từ Mouse Tooltip Translator.",
  // Google/Bing TTS audio plays in the shared offscreen document. Safe for furigana:
  // Chrome closes an offscreen document only when EVERY reason's lifetime enforcer is
  // inactive, and WORKERS (furigana) is always active — see UPSTREAM.md "Offscreen".
  offscreenReasons: ["AUDIO_PLAYBACK"],
  lookupParts: [
    { id: "translation", label: "Dịch" },
    { id: "translit", label: "Phiên âm" },
    { id: "dict", label: "Từ điển" },
    { id: "sentence", label: "Dịch câu" },
  ],
  defaults: {
    enabled: true,
    target: "vi", // target language (Google codes)
    target2: "", // used instead when the text is already in `target` ("" = hide the section)
    engine: "google", // google | googleGTX | googleV2 | bing | yandex
    fallback: ["bing", "googleGTX"], // tried in this order when the engine fails
    showDict: true, // dictionary entries (Google, single words)
    showTranslit: true, // romanization of the source (Google)
    ttsEngine: "google", // google | bing | browser
    ttsRate: 1,
    ttsVoices: {}, // { [lang]: voice name } for bing / browser; missing → automatic
    endpoints: {}, // { [engine]: { [key]: url } } — overrides only; defaults live in the vendored engines
  },
};
