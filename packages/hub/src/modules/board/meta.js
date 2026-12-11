const svg = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON_THREAD = svg('<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8 8c2 6 6 2 8 8"/>');
export const ICON_PIN = svg('<path d="M9 3h6l-1 6 4 3H6l4-3z"/><path d="M12 12v9"/>');
export const ICON_BOARD = svg('<rect x="3" y="4" width="18" height="15" rx="1.5"/><circle cx="8" cy="9" r="1.3"/><circle cx="16" cy="13" r="1.3"/><path d="M8 9l8 4"/>');

export default {
  id: "board",
  title: "Sợi chỉ & bảng",
  description: "nối highlight, trang, từ vựng, ảnh và ghi chú bằng sợi chỉ; sợi chỉ hiện ngay trên trang web, bấm để đi tới đầu kia.",
  icon: ICON_THREAD,
  // buttons in the highlight toolbar / sidebar (highlight sends lens-hub:hl-action; docs/MODULES.md › Highlight events)
  highlightActions: [
    { act: "thread", label: "Cầm sợi chỉ từ highlight này (rồi bấm highlight khác để nối)", icon: ICON_THREAD },
    { act: "pin", label: "Ghim vào bảng đang mở", icon: ICON_PIN },
  ],
  shortcuts: [
    { id: "strings", label: "Bật / tắt sợi chỉ trên trang", default: "Alt+Shift+B" },
    { id: "thread", label: "Cầm sợi chỉ từ đoạn đang chọn", default: "", hint: "Tô đoạn đang chọn rồi cầm chỉ; bấm một highlight khác (trang nào cũng được) để nối." },
    { id: "pin", label: "Ghim đoạn đang chọn vào bảng", default: "Alt+B", hint: "Tô đoạn đang chọn (hoặc lấy highlight đang rê chuột) rồi ghim vào bảng đang mở." },
    { id: "board", label: "Mở bảng", default: "" },
  ],
  defaults: {
    pageStrings: "faint", // off | faint (luôn hiện mờ) | hover (chỉ khi rê chuột vào highlight)
    openIn: "same", // same (tab hiện tại, Ctrl + bấm = tab mới) | new
    trail: true, // thanh "quay lại" sau khi đi theo sợi chỉ
    maxPerMark: 6, // số dây vẽ tối đa cho một highlight
    disabledSites: [], // mẫu trang không vẽ sợi chỉ, vd "mail.google.com"
    suggest: true, // gợi ý "liên quan khác" (cùng thẻ, cùng từ, cùng bảng) trong popup; rê lâu trên highlight chưa nối cũng hiện
  },
};
