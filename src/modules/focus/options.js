// Tab "Tập trung": Pomodoro lengths, block list + schedule windows, sound default, reader / ruler defaults.
import META from "./meta.js";
import { parseList } from "./block.js";

const D = META.defaults;
const DAYS = [[1, "T2"], [2, "T3"], [3, "T4"], [4, "T5"], [5, "T6"], [6, "T7"], [0, "CN"]];

export default {
  title: "Tập trung",
  group: "learn",
  order: 30,
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const save = async (patch) => (s = await api.save(patch));
    const num = (key, min, max, step = 1, get = (o) => o[key], put = (v) => ({ [key]: v })) =>
      h("input", {
        type: "number",
        min,
        max,
        step,
        value: get(s),
        style: { width: "90px" },
        dataset: { field: key },
        onchange: (e) => {
          const v = Math.max(min, Math.min(max, Number(e.target.value) || get(D)));
          e.target.value = v;
          save(put(v));
        },
      });

    // ---- block list ----
    const listBox = h("textarea", {
      rows: 6,
      style: { width: "100%" },
      "data-field": "blockList",
      placeholder: "facebook.com\nyoutube.com/shorts",
      onchange: (e) => {
        const entries = parseList(e.target.value);
        listHint.textContent = `${entries.length} trang sẽ bị chặn.`;
        save({ blockList: entries.map((x) => x.key) });
      },
    }, (s.blockList ?? []).join("\n"));
    const listHint = h("p", { class: "hint" }, `${parseList(s.blockList).length} trang sẽ bị chặn.`);

    // ---- schedule windows ----
    const winBox = h("div", { "data-field": "windows" });
    const drawWindows = () => {
      const list = s.windows ?? [];
      const set = (i, patch) => {
        const next = list.map((w, j) => (j === i ? { ...w, ...patch } : w));
        save({ windows: next }).then(drawWindows);
      };
      winBox.replaceChildren(
        ...list.map((w, i) =>
          h(
            "div",
            { class: "row", dataset: { window: String(i) } },
            h(
              "div",
              { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" } },
              ...DAYS.map(([d, l]) =>
                h("label", { style: { display: "inline-flex", gap: "3px", alignItems: "center", fontSize: "12.5px" } },
                  h("input", { type: "checkbox", checked: (w.days ?? []).includes(d), onchange: (e) => set(i, { days: e.target.checked ? [...new Set([...(w.days ?? []), d])] : (w.days ?? []).filter((x) => x !== d) }) }),
                  l),
              ),
              h("input", { type: "time", value: w.from ?? "09:00", "aria-label": "Từ", onchange: (e) => set(i, { from: e.target.value }) }),
              "→",
              h("input", { type: "time", value: w.to ?? "11:30", "aria-label": "Đến", onchange: (e) => set(i, { to: e.target.value }) }),
            ),
            h("button", { class: "btn", onclick: () => save({ windows: list.filter((_, j) => j !== i) }).then(drawWindows) }, "Xoá"),
          ),
        ),
        h("button", { class: "btn", "data-act": "add-window", onclick: () => save({ windows: [...list, { days: [1, 2, 3, 4, 5], from: "09:00", to: "11:30" }] }).then(drawWindows) }, "＋ Thêm khung giờ"),
      );
    };
    drawWindows();

    const r = s.reader ?? D.reader;
    const ru = s.ruler ?? D.ruler;
    el.append(
      ui.card(
        "Pomodoro & cây",
        ui.row("Mở trang Tập trung", "Đồng hồ, chọn cây, âm thanh nền, khu vườn.", h("button", { class: "btn", "data-act": "open-focus", onclick: () => api.call("openPage") }, "Mở")),
        ui.row("Tập trung (phút)", null, num("work", 1, 180)),
        ui.row("Nghỉ ngắn (phút)", null, num("short", 1, 60)),
        ui.row("Nghỉ dài (phút)", "Sau khi cây lớn hết.", num("long", 1, 90)),
        ui.row("Số phiên để cây trưởng thành", "Cây lớn thêm một bậc sau mỗi phiên tập trung.", num("cyclesPerTree", 1, 12)),
        ui.row("Tự nghỉ khi hết giờ tập trung", null, ui.switch(s.autoBreak, (v) => save({ autoBreak: v }))),
        ui.row("Tự tập trung tiếp khi hết giờ nghỉ", null, ui.switch(s.autoWork, (v) => save({ autoWork: v }))),
        ui.row("Thông báo hết giờ", null, ui.switch(s.notify, (v) => save({ notify: v }))),
        ui.row("Chuông nhẹ hết giờ", null, ui.switch(s.chime, (v) => save({ chime: v }))),
        ui.row("Đồng hồ nhỏ trên trang", "Góc trên bên phải mỗi trang trong lúc có phiên.", ui.switch(s.pill, (v) => save({ pill: v }))),
      ),
      ui.card(
        "Chặn trang",
        ui.row("Chặn khi đang tập trung", "Chỉ trong lúc tập trung, không chặn lúc nghỉ.", ui.switch(s.block, (v) => save({ block: v }))),
        h("p", { class: "hint" }, "Mỗi dòng một trang: tên miền (chặn cả tên miền con) hoặc tên miền + đường dẫn, vd youtube.com/shorts."),
        listBox,
        listHint,
        h("h3", {}, "Lịch chặn"),
        h("p", { class: "hint" }, "Ngoài phiên tập trung, chặn các trang trên trong những khung giờ này. Giờ kết thúc nhỏ hơn giờ bắt đầu = qua nửa đêm."),
        winBox,
        ui.row("Chờ trước khi “vẫn vào” (giây)", null, num("waitSeconds", 0, 300)),
        ui.row("“Vẫn vào” được (phút)", null, num("allowMinutes", 1, 120)),
        ui.row("Ôn một từ trên trang bị chặn", "Lấy từ đến hạn ở module Ôn tập.", ui.switch(s.reviewOnBlock, (v) => save({ reviewOnBlock: v }))),
      ),
      ui.card(
        "Âm thanh nền",
        ui.row(
          "Khi nào phát",
          "Chọn âm và âm lượng ở trang Tập trung.",
          ui.select(s.soundWhen, [["focus", "Tự phát khi đang tập trung"], ["manual", "Chỉ khi bấm Phát"]], (v) => save({ soundWhen: v })),
        ),
      ),
      ui.card(
        "Đọc tập trung",
        ui.row("Chế độ đọc: cỡ chữ", "Đổi nhanh bằng thanh công cụ trong chế độ đọc (A− / A+).", num("readerSize", 13, 32, 1, (o) => (o.reader ?? D.reader).size, (v) => ({ reader: { ...r, ...(s.reader ?? {}), size: v } }))),
        ui.row(
          "Chế độ đọc: màu nền",
          null,
          ui.select(r.theme, [["auto", "Tự động"], ["light", "Sáng"], ["sepia", "Giấy cũ"], ["dark", "Tối"]], (v) => save({ reader: { ...(s.reader ?? D.reader), theme: v } })),
        ),
        ui.row(
          "Thước đọc: kiểu",
          "Dòng = dải sáng theo con trỏ; Đoạn = làm nổi cả đoạn đang trỏ.",
          ui.select(ru.mode, [["line", "Dòng"], ["paragraph", "Đoạn"]], (v) => save({ ruler: { ...(s.ruler ?? D.ruler), mode: v } })),
        ),
        ui.row("Thước đọc: số dòng sáng", null, num("rulerLines", 1, 10, 1, (o) => (o.ruler ?? D.ruler).lines, (v) => ({ ruler: { ...(s.ruler ?? D.ruler), lines: v } }))),
        ui.row("Thước đọc: độ tối phần còn lại", "0.15 – 0.9", num("rulerDim", 0.15, 0.9, 0.05, (o) => (o.ruler ?? D.ruler).dim, (v) => ({ ruler: { ...(s.ruler ?? D.ruler), dim: v } }))),
      ),
    );
  },
};
