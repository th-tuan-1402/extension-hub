// Options page "Sợi chỉ & bảng" (group Trên trang): strings on web pages, where a click goes, the trail, sites.
import META from "./meta.js";
import { KINDS } from "./model.js";

const D = META.defaults;

export default {
  title: "Sợi chỉ & bảng",
  group: "page",
  order: 25,
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const save = async (patch) => (s = await api.save(patch));

    const sites = h("textarea", { rows: 4, style: { width: "100%" }, placeholder: "mail.google.com\nnotion.so/*", "aria-label": "Trang không hiện sợi chỉ", dataset: { field: "disabledSites" } });
    sites.value = (s.disabledSites ?? []).join("\n");
    sites.addEventListener("change", () => save({ disabledSites: sites.value.split(/\n+/).map((x) => x.trim()).filter(Boolean) }));

    const max = h("input", {
      type: "number",
      min: 1,
      max: 20,
      value: s.maxPerMark ?? D.maxPerMark,
      style: { width: "80px" },
      dataset: { field: "maxPerMark" },
      onchange: (e) => {
        const v = Math.max(1, Math.min(20, Number(e.target.value) || D.maxPerMark));
        e.target.value = v;
        save({ maxPerMark: v });
      },
    });

    const legend = h(
      "div",
      { style: { display: "flex", gap: "10px", flexWrap: "wrap" } },
      ...KINDS.map((k) => h("span", { style: { display: "inline-flex", gap: "5px", alignItems: "center", fontSize: "12.5px" } }, h("span", { style: { width: "18px", height: "3px", background: k.color, borderRadius: "2px" } }), k.label)),
    );

    const stats = h("p", { class: "hint", dataset: { field: "stats" } }, "…");
    api
      .callModule("store", "collections")
      .then((c) => {
        const n = (k) => (c?.[k]?.total ?? 0) - (c?.[k]?.deleted ?? 0);
        stats.textContent = `${n("board.links")} sợi chỉ · ${n("board.boards")} bảng · ${n("board.pins")} thẻ trên bảng (trên máy này).`;
      })
      .catch(() => (stats.textContent = ""));

    el.append(
      ui.card(
        "Sợi chỉ trên trang web",
        h("p", { class: "hint" }, "Highlight đã nối với thứ khác (highlight, trang, từ vựng, ghi chú) có các sợi chỉ mờ. Rê chuột vào highlight: sợi chỉ rõ lên và popup cho xem đầu kia; bấm sợi chỉ / ghim ở lề / dòng trong popup để đi tới."),
        ui.row(
          "Hiện sợi chỉ",
          "Bật / tắt nhanh: nút Sợi chỉ trong menu nổi hoặc Alt+Shift+B.",
          ui.select(s.pageStrings ?? D.pageStrings, [["faint", "Luôn hiện mờ"], ["hover", "Chỉ khi rê chuột vào highlight"], ["off", "Tắt"]], (v) => save({ pageStrings: v })),
        ),
        ui.row("Bấm vào sợi chỉ thì", "Ctrl + bấm (hoặc bấm chuột giữa) luôn mở tab mới.", ui.select(s.openIn ?? D.openIn, [["same", "Đi trong tab hiện tại"], ["new", "Mở tab mới"]], (v) => save({ openIn: v }))),
        ui.row(
          "Gợi ý liên quan",
          "Popup sợi chỉ kèm “liên quan khác”: highlight / từ có cùng thẻ (#tag), cùng từ đã lưu, cùng bảng. Rê chuột lâu trên highlight chưa nối cũng hiện gợi ý.",
          ui.switch(s.suggest !== false, (v) => save({ suggest: v })),
        ),
        ui.row("Thanh “Quay lại”", "Sau khi đi theo sợi chỉ, hiện thanh nhỏ ở đầu trang để quay về đoạn trước (giữ chuỗi A › B › C của tab).", ui.switch(s.trail !== false, (v) => save({ trail: v }))),
        ui.row("Số sợi chỉ tối đa mỗi highlight", "Vẽ trên trang; popup vẫn liệt kê đủ.", max),
        ui.row("Màu theo loại", null, legend),
      ),
      ui.card(
        "Nối sợi chỉ",
        h(
          "p",
          { class: "hint" },
          "Cùng trang: rê chuột vào highlight, kéo núm tròn đỏ sang highlight khác (thả ra chỗ trống để tìm “Nối với…”). " +
            "Khác trang: bấm nút 🧵 trên thanh highlight (hoặc “Cầm chỉ” trong popup), sang trang khác rồi bấm vào highlight cần nối. Esc để buông.",
        ),
        stats,
      ),
      ui.card(
        "Bảng",
        ui.row(
          "Bảng ghim",
          "Mỗi bảng là một vụ / chủ đề: thẻ highlight, trang, từ vựng, ảnh chụp, ghi chú và khung, nối bằng sợi chỉ. Ghim từ trang web: nút ghim trên thanh highlight hoặc Alt+B.",
          h("button", { class: "btn", type: "button", dataset: { act: "openBoard" }, onclick: () => api.call("openBoard") }, "Mở bảng"),
        ),
      ),
      ui.card("Trang không hiện sợi chỉ", h("p", { class: "hint" }, "Mỗi dòng một mẫu, * là ký tự đại diện (vd notion.so/*)."), sites),
    );
  },
};
