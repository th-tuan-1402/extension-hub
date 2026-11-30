export default {
  id: "review",
  title: "Ôn tập",
  description: "ôn từ trong sổ từ theo lịch lặp lại ngắt quãng FSRS: lật thẻ, chọn nghĩa, gõ từ, nghe; 5 cấp ghi nhớ; số từ đến hạn trên nút extension.",
  actionPage: "modules/review/review.html", // the toolbar icon opens the review page
  shortcuts: [{ id: "open", label: "Mở phiên ôn tập", default: "" }],
  defaults: {
    enabled: true,
    mode: "mix", // mix | flip | choice | type | listen
    sessionSize: 30, // số thẻ tối đa mỗi phiên
    newPerDay: 15, // số từ mới được đưa vào ôn mỗi ngày
    retention: 0.9, // tỉ lệ nhớ mong muốn (FSRS desired retention)
    maxDays: 3650, // khoảng cách ôn dài nhất (ngày)
    langs: [], // [] = mọi ngôn ngữ
    tags: [], // [] = mọi thẻ
    includeKnown: false, // từ đánh dấu "Đã thuộc" khi chưa ôn lần nào: không đưa vào ôn
    syncStatus: true, // cập nhật trạng thái sổ từ theo cấp ghi nhớ (cấp 5 → Đã thuộc)
    badge: true, // số từ đến hạn trên nút Lens Hub
    syncProgress: true, // tiến độ ôn đồng bộ cùng sổ từ (lịch sử ôn chỉ ở máy này)
    autoSpeak: false, // đọc to từ khi lật thẻ
  },
};
