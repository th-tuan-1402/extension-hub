// Tab "Chụp màn hình": output format, PDF, file names, after-capture action, page handling, history.
import { PAPER_CHOICES } from "./plan.js";
import { buildFilename, TOKENS, DEFAULT_PATTERN } from "./filename.js";

const STYLE = `
.cap-opt input[type="text"].cap-wide { width: 340px; max-width: 100%; font: 13px ui-monospace, Consolas, monospace; }
.cap-opt input[type="number"] { width: 90px; }
.cap-opt .cap-tokens { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.cap-opt .cap-tokens button { font: 12px ui-monospace, Consolas, monospace; }
.cap-opt .cap-preview { font: 12px ui-monospace, Consolas, monospace; color: var(--muted, #6b6b6b); word-break: break-all; margin-top: 4px; }
.cap-opt .cap-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.cap-opt .cap-hist { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.cap-opt .cap-hist img { width: 96px; height: 72px; object-fit: cover; object-position: top; border-radius: 6px; border: 1px solid var(--line, #ddd); cursor: pointer; }
`;

const EDITOR = "modules/capture/editor.html";

export default {
  title: "Chụp màn hình",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const save = async (patch) => (s = await api.save(patch));
    const num = (key, min, max, attrs = {}) =>
      h("input", {
        type: "number",
        min: String(min),
        max: String(max),
        value: String(s[key]),
        dataset: { cap: key },
        ...attrs,
        onchange: (e) => {
          const n = Math.round(Number(e.target.value));
          if (!Number.isFinite(n) || n < min || n > max) e.target.value = s[key];
          else save({ [key]: n });
        },
      });
    const root = h("div", { class: "cap-opt" });
    el.append(h("style", {}, STYLE), root);

    // ---- file name with token buttons + live preview ----
    const preview = h("div", { class: "cap-preview" });
    const showPreview = () =>
      (preview.textContent = `Ví dụ: ${buildFilename(s.filename, { url: "https://example.com/docs/page", title: "Trang ví dụ", date: new Date(), mode: "full" }, s.format === "jpg" ? "jpg" : "png", { dir: s.dir })}`);
    const nameIn = ui.text(s.filename, async (v) => {
      await save({ filename: v.trim() || DEFAULT_PATTERN });
      showPreview();
    }, { class: "cap-wide", dataset: { cap: "filename" }, spellcheck: false });
    nameIn.addEventListener("input", () => {
      s = { ...s, filename: nameIn.value };
      showPreview();
    });
    const tokens = h(
      "div",
      { class: "cap-tokens" },
      ...TOKENS.map(([t, label]) =>
        h("button", {
          class: "btn",
          type: "button",
          title: label,
          onclick: async () => {
            const i = nameIn.selectionStart ?? nameIn.value.length;
            nameIn.value = nameIn.value.slice(0, i) + t + nameIn.value.slice(nameIn.selectionEnd ?? i);
            await save({ filename: nameIn.value });
            showPreview();
          },
        }, t),
      ),
    );
    const dirIn = ui.text(s.dir, async (v) => {
      await save({ dir: v.trim() });
      showPreview();
    }, { placeholder: "(thư mục Downloads)", dataset: { cap: "dir" } });
    showPreview();

    // ---- history summary ----
    const histInfo = h("span", { class: "hint" }, "…");
    const histThumbs = h("div", { class: "cap-hist" });
    const openHistory = () => chrome.tabs.create({ url: chrome.runtime.getURL(`${EDITOR}?view=history`) });
    async function loadHistory() {
      try {
        const rows = (await api.callModule("store", "list", { collection: "capture.history" })).sort((a, b) => b.createdAt - a.createdAt);
        histInfo.textContent = rows.length ? `${rows.length} ảnh đang lưu trên máy này.` : "Chưa có ảnh nào.";
        histThumbs.replaceChildren(
          ...rows.slice(0, 8).map((r) =>
            h("img", {
              src: r.thumb || "",
              alt: r.title || "ảnh chụp",
              title: `${r.title || r.url}\n${new Date(r.createdAt).toLocaleString("vi-VN")}`,
              onclick: () => chrome.tabs.create({ url: chrome.runtime.getURL(`${EDITOR}?id=${encodeURIComponent(r.id)}`) }),
            }),
          ),
        );
      } catch (e) {
        histInfo.textContent = `Không đọc được lịch sử: ${e.message}`;
      }
    }
    api.onEvent?.("store:changed", (p) => p?.collection === "capture.history" && loadHistory());

    root.append(
      ui.card(
        "Chụp màn hình",
        ui.row("Bật", "Menu nút nổi: Vùng nhìn · Cả trang · Vùng chọn · Phần tử · Lịch sử. Phím tắt đổi ở tab “Phím tắt”.", ui.switch(s.enabled !== false, (v) => save({ enabled: v }))),
        ui.row(
          "Sau khi chụp",
          "Trình chỉnh sửa: cắt, chú thích, tải PNG / JPG / PDF, chép ảnh — miễn phí.",
          ui.select(s.after, [["editor", "Mở trình chỉnh sửa"], ["download", "Tải ảnh về ngay"], ["pdf", "Tải PDF về ngay"], ["copy", "Chép vào clipboard"]], (v) => save({ after: v })),
        ),
        ui.row("Định dạng ảnh", "PNG giữ nguyên từng điểm ảnh; JPG nhẹ hơn nhiều.", ui.select(s.format, [["png", "PNG"], ["jpg", "JPG"]], async (v) => (await save({ format: v }), showPreview()))),
        ui.row("Chất lượng JPG / PDF", "50–100 (mặc định 92).", num("quality", 50, 100)),
      ),
      ui.card(
        "Trang dài & phần tử dính",
        ui.row("Ẩn phần tử dính", "Header / footer cố định, nút “lên đầu trang”… chỉ xuất hiện ở khung đầu, không lặp lại.", ui.switch(s.hideFixed, (v) => save({ hideFixed: v }))),
        ui.row("Cuộn khung bên trong", "Khi cả trang không cuộn được, chụp khung lớn nhất có thanh cuộn riêng (app dạng chat, tài liệu…).", ui.switch(s.advScroll, (v) => save({ advScroll: v }))),
        ui.row("Chiều cao tối đa (px)", "Trang dài hơn sẽ bị cắt. Ảnh cao quá 16384 px điểm ảnh được chia thành nhiều phần.", num("maxHeight", 1000, 200000)),
        ui.row("Chờ sau mỗi lần cuộn (ms)", "Tăng lên nếu ảnh tải chậm (lazy-load) bị trống.", num("delay", 0, 3000)),
      ),
      ui.card(
        "PDF",
        ui.row("Khổ giấy", "“Cỡ ảnh” = một trang dài đúng bằng ảnh (chia trang khi quá 200 inch).", ui.select(s.pdfPaper, PAPER_CHOICES, (v) => save({ pdfPaper: v }))),
        ui.row("Chia trang thông minh", "Tìm dòng trống gần chỗ cắt để không cắt ngang chữ.", ui.switch(s.pdfSmart, (v) => save({ pdfSmart: v }))),
        ui.row("Ghi URL & thời gian", "Một dòng nhỏ ở đầu mỗi trang PDF.", ui.switch(s.pdfStamp, (v) => save({ pdfStamp: v }))),
        ui.row("Link bấm được", "Link trên trang trở thành link trong PDF (chụp cả trang / phần tử / vùng chọn).", ui.switch(s.pdfLinks, (v) => save({ pdfLinks: v }))),
      ),
      ui.card(
        "Tải về",
        ui.row("Mẫu tên file", "Ký tự không hợp lệ được thay bằng “_”. Bấm một biến để chèn.", h("div", {}, nameIn, tokens, preview)),
        ui.row("Thư mục con", "Nằm trong thư mục Downloads; chỉ chữ, số, - _ /.", dirIn),
        ui.row("Hỏi nơi lưu", "Hiện hộp thoại “Lưu thành” mỗi lần tải.", ui.switch(s.saveAs, (v) => save({ saveAs: v }))),
        ui.row("Thu nhỏ khi chép (≤ 25 MP)", "Google Docs cắt ảnh dán vào nếu quá 25 triệu điểm ảnh.", ui.switch(s.fitCopies, (v) => save({ fitCopies: v }))),
      ),
      ui.card(
        "Lịch sử",
        ui.row("Giữ tối đa", "Ảnh cũ nhất tự xoá khi vượt quá. Ảnh chỉ lưu trên máy này, không bao giờ đồng bộ.", num("historySize", 1, 1000)),
        h(
          "div",
          { class: "row" },
          h("div", { class: "row-text" }, histInfo, histThumbs),
          h(
            "div",
            { class: "cap-actions" },
            h("button", { class: "btn primary", onclick: openHistory, dataset: { cap: "history" } }, "Mở lịch sử"),
            h(
              "button",
              {
                class: "btn",
                onclick: async () => {
                  if (!confirm("Xoá toàn bộ ảnh chụp đã lưu?")) return;
                  await api.call("prune", { keep: 0 });
                  loadHistory();
                },
              },
              "Xoá tất cả",
            ),
          ),
        ),
      ),
    );
    loadHistory();
  },
};
