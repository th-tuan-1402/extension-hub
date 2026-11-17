// "Nghĩa" layers drawn by the annotate module (contract: docs/MODULES.md › Annotation layers) — one per
// language; handler meaningLayer (background.js), helpers meaning.js. Options stored by the annotate module.
const TARGETS = [["", "Như nghĩa đã lưu (ngôn ngữ đích của trang Dịch)"], ["vi", "Tiếng Việt"], ["en", "Tiếng Anh"], ["ja", "Tiếng Nhật"], ["zh-CN", "Tiếng Trung"], ["ko", "Tiếng Hàn"]];
const meaningLayer = (lang, chars, extra = []) => ({
  id: `${lang}.meaning`,
  lang,
  label: "Nghĩa",
  method: "meaningLayer",
  status: "meaningStatus",
  replaceable: true, // option "Thay từ gốc bằng nghĩa" (annotate)
  defaultOn: false,
  position: "under",
  filter: { notebook: true, statuses: ["new", "learning"] },
  chars,
  order: 40,
  hint: "Nghĩa ngắn của từ: nghĩa đã lưu trong sổ từ, thiếu thì dịch máy từng từ (module Dịch, lưu lại trên máy).",
  options: [
    { key: "source", label: "Lấy nghĩa từ", type: "choice", default: "auto", choices: [["auto", "Sổ từ, thiếu thì dịch máy"], ["notebook", "Chỉ sổ từ"], ["mt", "Chỉ dịch máy"]] },
    { key: "to", label: "Nghĩa bằng", hint: "Khác ngôn ngữ đích của trang Dịch thì luôn dịch máy (nghĩa đã lưu thường là tiếng Việt).", type: "select", default: "", choices: TARGETS },
    { key: "maxLen", label: "Độ dài", type: "choice", default: "24", choices: [["14", "Ngắn"], ["24", "Vừa"], ["48", "Dài"]] },
    ...extra,
  ],
});
const HAN = "\\p{Script=Han}";

export default {
  id: "vocab",
  title: "Sổ từ",
  description: "lưu từ / cụm từ đã tra kèm nguồn (trang, câu, thời điểm); đánh dấu những từ đó khi gặp lại trên trang (chú thích chỉ cho từ trong sổ: trang Chú thích); xuất CSV / Anki.",
  lookupParts: [
    { id: "save", label: "Lưu / trạng thái" },
    { id: "info", label: "Nghĩa đã lưu" },
  ],
  shortcuts: [
    { id: "saveSelection", label: "Lưu từ đang chọn vào sổ từ", default: "", hint: "Bôi đen một từ / cụm từ rồi bấm: lưu với trạng thái “Mới”." },
    { id: "panel", label: "Mở “Từ trên trang này”", default: "" },
    { id: "notebook", label: "Mở sổ từ", default: "" },
  ],
  annotationLayers: [
    meaningLayer("ja", `[${HAN}\\p{Script=Hiragana}\\p{Script=Katakana}]`),
    meaningLayer("en", "[A-Za-z]", [
      { key: "skipCommon", label: "Không dịch từ thông dụng", hint: "Bỏ qua ~1000 từ tiếng Anh hay gặp nhất (the, have, make…) khi dịch máy; từ trong sổ từ vẫn hiện.", type: "switch", default: true },
    ]),
    meaningLayer("zh", `[${HAN}]`),
    meaningLayer("ko", "[\\p{Script=Hangul}]"),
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
