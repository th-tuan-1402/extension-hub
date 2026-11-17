// Tab "Ôn tập": session size, new words per day, FSRS retention, which words, status sync, badge.
import META from "./meta.js";

const D = META.defaults;

export default {
  title: "Ôn tập",
  group: "learn",
  order: 20,
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const save = async (patch) => {
      s = await api.save(patch);
      api.call("refreshBadge").catch(() => {});
    };
    const num = (key, min, max) =>
      h("input", {
        type: "number",
        min,
        max,
        value: s[key],
        style: { width: "90px" },
        dataset: { field: key },
        onchange: (e) => {
          const v = Math.max(min, Math.min(max, Math.round(Number(e.target.value) || D[key])));
          e.target.value = v;
          save({ [key]: v });
        },
      });
    const list = (key, placeholder) =>
      ui.text((s[key] ?? []).join(", "), (v) => save({ [key]: v.split(",").map((x) => x.trim()).filter(Boolean) }), { placeholder, dataset: { field: key }, style: { width: "220px" } });

    const status = h("p", { class: "hint", "data-review": "status" }, "…");
    api
      .call("counts")
      .then((c) => (status.textContent = `Sổ từ có ${c.total} từ · đến hạn ${c.due} · chưa học ${c.fresh} (hôm nay còn nhận ${c.newLeft} từ mới).`))
      .catch((e) => (status.textContent = `Không đọc được số liệu: ${e.message}`));

    el.append(
      ui.card(
        "Phiên ôn",
        status,
        ui.row("Mở trang ôn tập", "Cũng mở được từ menu nổi (nút Ôn tập) hoặc phím tắt tự đặt.", h("button", { class: "btn", "data-act": "open-review", onclick: () => api.call("open", {}) }, "Ôn ngay")),
        ui.row(
          "Kiểu ôn mặc định",
          "Trộn = mỗi thẻ một kiểu (chọn nghĩa, gõ từ, nghe). Từ mới luôn hiện dạng lật thẻ lần đầu.",
          ui.select(s.mode, [["mix", "Trộn"], ["flip", "Lật thẻ"], ["choice", "Chọn nghĩa"], ["type", "Gõ từ"], ["listen", "Nghe và gõ"]], (v) => save({ mode: v })),
        ),
        ui.row("Số thẻ mỗi phiên", "Từ đến hạn trước, rồi tới từ mới.", num("sessionSize", 5, 200)),
        ui.row("Từ mới mỗi ngày", "Số từ chưa ôn lần nào được đưa vào mỗi ngày (theo thứ tự lưu).", num("newPerDay", 0, 200)),
        ui.row("Đọc to khi lật thẻ", "Dùng giọng đọc của module Dịch (hoặc giọng của trình duyệt).", ui.switch(s.autoSpeak, (v) => save({ autoSpeak: v }))),
      ),
      ui.card(
        "Lịch ôn (FSRS)",
        ui.row(
          "Tỉ lệ nhớ mong muốn",
          "Xác suất còn nhớ từ ở lần ôn tới. Cao hơn = ôn dày hơn.",
          ui.select(String(s.retention), [["0.8", "80%"], ["0.85", "85%"], ["0.9", "90% (khuyên dùng)"], ["0.95", "95%"]], (v) => save({ retention: Number(v) })),
        ),
        ui.row(
          "Khoảng cách dài nhất",
          null,
          ui.select(String(s.maxDays), [["180", "6 tháng"], ["365", "1 năm"], ["1095", "3 năm"], ["3650", "10 năm"]], (v) => save({ maxDays: Number(v) })),
        ),
        h(
          "p",
          { class: "hint" },
          "5 cấp ghi nhớ theo độ bền trí nhớ (stability) của FSRS: 1 Chưa nhớ (chưa ôn / vừa quên) · 2 Mới học (< 3 ngày) · 3 Nhớ tạm (< 10 ngày) · 4 Ghi nhớ (< 30 ngày) · 5 Thành thạo.",
        ),
      ),
      ui.card(
        "Từ được ôn",
        ui.row("Chỉ các ngôn ngữ", "Mã ngôn ngữ, cách nhau bằng dấu phẩy (ja, en…). Để trống = mọi ngôn ngữ.", list("langs", "ja, en")),
        ui.row("Chỉ các thẻ (tag)", "Để trống = mọi thẻ.", list("tags", "jlpt-n3, toeic")),
        ui.row("Ôn cả từ đã thuộc", "Từ được đánh dấu “Đã thuộc” khi chưa ôn lần nào thì mặc định bỏ qua.", ui.switch(s.includeKnown, (v) => save({ includeKnown: v }))),
        ui.row(
          "Cập nhật trạng thái sổ từ",
          "Ôn lần đầu → Đang học; lên cấp 5 → Đã thuộc; quên một từ đã thuộc → Đang học.",
          ui.switch(s.syncStatus, (v) => save({ syncStatus: v })),
        ),
        ui.row("Số từ đến hạn trên nút Lens Hub", null, ui.switch(s.badge, (v) => save({ badge: v }))),
        ui.row(
          "Đồng bộ tiến độ ôn",
          "Lịch ôn của từng từ đi theo kênh đồng bộ của sổ từ. Lịch sử từng lượt ôn luôn chỉ ở máy này.",
          ui.switch(s.syncProgress, (v) => save({ syncProgress: v })),
        ),
      ),
    );
  },
};
