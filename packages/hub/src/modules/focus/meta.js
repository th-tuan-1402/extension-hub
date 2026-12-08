export default {
  id: "focus",
  title: "Tập trung",
  description:
    "hẹn giờ Pomodoro trồng cây (cây lớn sau mỗi chu kỳ, bỏ dở thì héo), chặn trang gây xao nhãng (theo phiên hoặc theo lịch), âm thanh nền (mưa, gió, lá xào xạc, tiếng ồn trắng…); đọc tập trung: chế độ đọc, thước đọc.",
  offscreenReasons: ["AUDIO_PLAYBACK"],
  shortcuts: [
    { id: "page", label: "Mở trang Tập trung", default: "" },
    { id: "toggle", label: "Bắt đầu / tạm dừng phiên tập trung", default: "" },
    { id: "reader", label: "Bật / tắt chế độ đọc", default: "Alt+Shift+R" },
    { id: "ruler", label: "Bật / tắt thước đọc", default: "Alt+Shift+L" },
  ],
  defaults: {
    enabled: true,
    // ---- Pomodoro (phút) ----
    work: 25,
    short: 5,
    long: 15,
    cyclesPerTree: 4, // số phiên tập trung để cây lớn hết; sau đó nghỉ dài
    autoBreak: true, // hết giờ tập trung → tự nghỉ
    autoWork: false, // hết giờ nghỉ → tự tập trung tiếp
    species: "pine",
    notify: true, // thông báo khi hết một chặng
    chime: true, // chuông nhẹ khi hết một chặng
    pill: true, // đồng hồ nhỏ trên trang đang mở
    // ---- chặn trang ----
    block: true, // chặn khi đang tập trung
    blockList: ["facebook.com", "youtube.com", "tiktok.com", "instagram.com", "x.com", "reddit.com"],
    windows: [], // lịch chặn: [{ days: [1..5] (0 = CN), from: "09:00", to: "11:30" }]
    allowMinutes: 5, // "vẫn vào" được bao lâu
    waitSeconds: 15, // phải chờ bao lâu trước khi bấm "vẫn vào"
    reviewOnBlock: true, // trang bị chặn hiện một thẻ ôn từ (module Ôn tập)
    // ---- âm thanh nền ----
    sounds: { rain: 0.6, leaves: 0.3 }, // âm → âm lượng 0..1
    soundVolume: 0.7,
    soundWhen: "focus", // focus = tự phát khi đang tập trung · manual = chỉ khi bấm phát
    // ---- đọc tập trung ----
    reader: { size: 19, width: 700, line: 1.75, theme: "auto", font: "serif" },
    ruler: { mode: "line", lines: 3, dim: 0.55 },
  },
};
