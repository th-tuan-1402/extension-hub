export default {
  id: "annotate",
  title: "Chú thích",
  description: "chú thích trên chữ theo ngôn ngữ của từng đoạn: furigana, Hán Việt (Nhật), IPA (Anh)… nhiều lớp cùng lúc, kể cả trong iframe / shadow DOM.",
  defaults: {
    enabled: true,
    autoStart: true, // chú thích mọi trang khi tải (tắt → bật từng tab bằng menu / Alt+Shift+F)
    maxEntries: 5000, // số đoạn văn bản được chú thích tối đa mỗi khung trang
    detectLanguage: true, // đoạn chữ Latin / chỉ chữ Hán không rõ ngôn ngữ → chrome.i18n.detectLanguage
    showLang: false, // gỡ lỗi: viền mỗi đoạn theo ngôn ngữ nhận được, rê chuột xem lý do
    skipControls: true, // không chú thích chữ trong nút / tab / menu (giữ bố cục); icon và chữ ẩn luôn bỏ qua
    exclude: [], // trang / trang web không tự chú thích (exclude.js: "a.com", "a.com/docs", "a.com/docs/*"); menu chuột phải thêm / bỏ
    // { [layerId]: { on, position: "over"|"under", hoverOnly, unselectable, notebook, statuses[] } } — chỉ phần khác mặc định của lớp
    layers: {},
    migrated: 0, // 1 = đã chuyển cài đặt cũ của furigana / sổ từ
  },
};
