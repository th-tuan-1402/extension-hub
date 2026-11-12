export default {
  id: "highlight",
  title: "Highlight",
  description: "tô sáng, ghi chú, bookmark & tag trên web (cả iframe), sidebar, thư viện, xuất file, tóm tắt AI — thay Web Highlights.",
  defaults: {
    enabled: true,
    colors: ["#ffe066", "#a6f4a6", "#9fd3ff", "#ffb3d9", "#ffc285", "#d0b3ff"], // bảng màu (hex)
    showToolbar: true, // bôi đen → hiện thanh công cụ highlight
    selectKey: "none", // none | shift | alt | ctrl — phím phải giữ khi thả chuột để hiện thanh công cụ
    quickDefault: false, // tab mới mở ở chế độ highlight nhanh
    sidebarSide: "right", // right | left
    sidebarMode: "overlay", // overlay | push (đẩy trang sang bên)
    noteIcon: true, // dấu ✎ sau highlight có ghi chú
    contextMenu: true, // mục chuột phải: highlight đoạn chọn / ảnh, lưu trang
    disabledSites: [], // mẫu URL tắt highlight, vd "notion.so/*"
    exportFormat: "markdown", // markdown | json | html | csv
    exportNotes: true, // kèm ghi chú khi xuất
    // AI (OpenAI-compatible chat completions). API key nằm trong secret, không đồng bộ.
    aiBaseUrl: "https://api.openai.com/v1",
    aiPath: "/chat/completions",
    aiModel: "gpt-4o-mini",
    aiHeaders: "", // JSON header thêm, vd {"HTTP-Referer":"…"}
    aiLanguage: "Tiếng Việt", // ngôn ngữ của bản tóm tắt
    aiPrompt: "", // trống = lời nhắc mặc định
    aiMaxChars: 24000, // cắt nội dung trang gửi đi
  },
  shortcuts: [
    { id: "same", label: "Highlight (định dạng gần nhất)", default: "Alt+A", hint: "Tô đoạn đang chọn bằng màu / kiểu vừa dùng." },
    { id: "pick", label: "Highlight — chọn màu", default: "Alt+S", hint: "Hiện thanh màu cho đoạn đang chọn." },
    { id: "quick", label: "Bật/tắt highlight nhanh", default: "Alt+Q", hint: "Mỗi lần bôi đen là tô luôn (theo tab)." },
    { id: "sidebar", label: "Bật/tắt sidebar highlight", default: "Alt+W" },
    { id: "bookmark", label: "Lưu / bỏ lưu trang (bookmark)", default: "" },
    { id: "library", label: "Mở thư viện highlight", default: "" },
  ],
};
