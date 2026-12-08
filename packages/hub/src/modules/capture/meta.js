export default {
  id: "capture",
  title: "Chụp màn hình",
  description: "chụp vùng nhìn / cả trang / vùng chọn / phần tử, chỉnh sửa, chú thích, tải PNG · JPG · PDF (thay GoFullPage, Screenshot)",
  offscreenReasons: ["BLOBS"], // offscreen page: blob URLs for downloads + writes to the store
  shortcuts: [
    { id: "visible", label: "Chụp vùng đang xem", default: "Alt+P" },
    { id: "full", label: "Chụp cả trang", default: "Alt+Shift+P" },
    { id: "area", label: "Chụp vùng chọn (kéo chuột)", default: "Alt+Shift+S" },
    { id: "element", label: "Chụp một phần tử", default: "Alt+Shift+E" },
    { id: "history", label: "Mở lịch sử ảnh chụp", default: "Alt+Shift+H" },
  ],
  defaults: {
    enabled: true,
    format: "png", // png | jpg
    quality: 92, // JPG quality 50–100
    after: "editor", // editor | download | pdf | copy
    hideFixed: true, // hide fixed / sticky elements after the first frame
    advScroll: true, // capture the biggest inner scroller when the document doesn't scroll
    maxHeight: 60000, // CSS px (lazy / infinite pages keep loading — this is the cap)
    delay: 150, // ms to wait after each scroll (lazy content)
    pdfPaper: "a4", // a4 | a4-landscape | letter | letter-landscape | legal | legal-landscape | full
    pdfSmart: true, // smart page splitting
    pdfStamp: false, // URL + date on each PDF page
    pdfLinks: true, // clickable links in PDF
    filename: "screencapture-{url}-{date:yyyy-MM-dd-HH_mm_ss}",
    dir: "", // sub-folder under Downloads
    saveAs: false,
    fitCopies: true, // shrink clipboard copies to ≤ 25 MP
    historySize: 50,
  },
};
