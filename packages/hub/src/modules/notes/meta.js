export default {
  id: "notes",
  title: "Xuất ghi chú",
  description: "xuất highlight và sổ từ thành trang Markdown sang SilverBullet (một chiều, định kỳ hoặc khi bấm)",
  shortcuts: [{ id: "export", label: "Xuất ghi chú sang SilverBullet", default: "", hint: "Chỉ ghi các trang có thay đổi." }],
  // as a satellite: hub events it listens to (auto export after a data change), and the chrome.storage.local keys a
  // hub before the split kept for it (which pages were written: docs/adr/0001 §4c)
  subscribe: ["store:changed"],
  handoff: { local: ["notes:state", "notes:last"] },
  defaults: {
    enabled: true,
    baseUrl: "", // https://notes.example.com — token nằm trong secret (không đồng bộ)
    fsPath: "/.fs", // API file của SilverBullet
    headers: "", // JSON header thêm, vd {"CF-Access-Client-Id":"…"}
    allowHttp: false, // cho phép gửi token qua http:// (ngoài localhost)
    root: "LensHub", // thư mục gốc trong space — module chỉ ghi / xoá trang dưới thư mục này
    highlights: true,
    vocab: true,
    tagPrefix: "", // tiền tố cho thẻ của bạn khi thành hashtag, vd "lh/"
    autoExport: true, // xuất sau khi dữ liệu thay đổi (chờ debounceSec giây yên)
    debounceSec: 20,
    periodic: 60, // phút giữa hai lần xuất định kỳ; 0 = tắt
    deleteOrphans: true, // xoá trang mà dữ liệu gốc đã xoá (chỉ khi trang chưa bị sửa)
  },
};
