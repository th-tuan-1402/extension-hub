export default {
  id: "vocab",
  title: "Sổ từ",
  description: "lưu từ / cụm từ đã tra kèm nguồn (trang, câu, thời điểm); đánh dấu những từ đó khi gặp lại trên trang (chú thích chỉ cho từ trong sổ: tab Chú thích); xuất CSV / Anki.",
  lookupParts: [
    { id: "save", label: "Lưu / trạng thái" },
    { id: "info", label: "Nghĩa đã lưu" },
  ],
  shortcuts: [
    { id: "saveSelection", label: "Lưu từ đang chọn vào sổ từ", default: "", hint: "Bôi đen một từ / cụm từ rồi bấm: lưu với trạng thái “Mới”." },
    { id: "panel", label: "Mở “Từ trên trang này”", default: "" },
    { id: "notebook", label: "Mở sổ từ", default: "" },
  ],
  defaults: {
    enabled: true,
    mark: true, // đánh dấu từ đã lưu khi gặp trên trang
    markLangs: ["ja", "en", "zh", "ko", "vi", "other"], // ngôn ngữ được đánh dấu ("other" = ngôn ngữ chữ Latin khác)
    markStatuses: ["new", "learning", "known"], // trạng thái được gạch chân
    // Chú thích (cách đọc / IPA / Hán Việt) cho từ trong sổ: module Chú thích, bộ lọc "chỉ từ trong sổ từ" của từng lớp.
    colors: { new: "#e0453a", learning: "#e89a1a", known: "#3a9d5d" },
    maxMarks: 300, // số chỗ đánh dấu tối đa mỗi khung trang
    maxScanChars: 200000, // chỉ quét chừng này ký tự đầu của mỗi khung trang
    recordSightings: true, // ghi lại trang / câu mỗi lần gặp từ (chỉ trên máy này)
    sightScope: "rules", // rules = chỉ trang khớp luật thu thập · all = mọi trang (trang bấm "Lưu" luôn được ghi)
    // Thu thập từ tự động theo URL (regex)
    rules: [], // [{ id, name, enabled, patterns[] (any matches), excludes[] (any matches → skip), flags, tags[], langs[], mode: "suggest"|"auto", status, maxPerPage, minLen }]
    collectLangs: ["ja", "en"], // ngôn ngữ cần thu thập (luật có langs riêng thì dùng của luật)
    jaLevel: 3, // chỉ lấy từ tiếng Nhật có chữ Hán từ mức JLPT này trở lên (5 = N5 = lấy hết … 1 = chỉ N1)
    collectKatakana: true, // lấy cả từ katakana (từ mượn) ≥ 3 ký tự
    enSkipCommon: true, // bỏ từ tiếng Anh thông dụng (danh sách data/en-common.txt)
    // AnkiConnect (tắt mặc định)
    ankiEnabled: false,
    ankiUrl: "http://127.0.0.1:8765",
    ankiDeck: "Lens Hub",
    ankiModel: "Basic",
    ankiFront: "Front",
    ankiBack: "Back",
  },
};
