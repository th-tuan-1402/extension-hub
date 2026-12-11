const svg = (body) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON_THREAD = svg('<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8 8c2 6 6 2 8 8"/>');

export default {
  id: "board",
  title: "Sợi chỉ & bảng",
  description: "nối highlight, trang, từ vựng, ảnh và ghi chú bằng sợi chỉ; sợi chỉ hiện ngay trên trang web, bấm để đi tới đầu kia.",
  icon: ICON_THREAD,
  // buttons in the highlight toolbar / sidebar (highlight sends lens-hub:hl-action; docs/MODULES.md › Highlight events)
  highlightActions: [{ act: "thread", label: "Cầm sợi chỉ từ highlight này (rồi bấm highlight khác để nối)", icon: ICON_THREAD }],
  shortcuts: [
    { id: "strings", label: "Bật / tắt sợi chỉ trên trang", default: "Alt+Shift+B" },
    { id: "thread", label: "Cầm sợi chỉ từ đoạn đang chọn", default: "", hint: "Tô đoạn đang chọn rồi cầm chỉ; bấm một highlight khác (trang nào cũng được) để nối." },
  ],
  defaults: {
    pageStrings: "faint", // off | faint (luôn hiện mờ) | hover (chỉ khi rê chuột vào highlight)
    openIn: "same", // same (tab hiện tại, Ctrl + bấm = tab mới) | new
    trail: true, // thanh "quay lại" sau khi đi theo sợi chỉ
    maxPerMark: 6, // số dây vẽ tối đa cho một highlight
    disabledSites: [], // mẫu trang không vẽ sợi chỉ, vd "mail.google.com"
  },
};
