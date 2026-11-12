// Tab "Furigana": every option of the original Furiganator + live preview.
import { buildFragment, buildCss, THEMES, LEVELS, WRAP_TAG } from "./render.js";

const SAMPLE = "浜松市の天気は晴れ。明日から寒くなり、憂鬱な雨が続くでしょう。";

export default {
  title: "Furigana",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();

    // ---- preview ----
    const style = h("style");
    const status = h("span", { class: "hint" });
    const preview = h("div", { class: "preview", lang: "ja" });
    const sample = h("input", { type: "text", lang: "ja", placeholder: SAMPLE });
    let lastKey = "";
    let lastSegs = null;
    async function renderPreview() {
      style.textContent = buildCss(s);
      const text = sample.value.trim() || SAMPLE;
      const key = `${s.mode}|${text}`;
      if (key !== lastKey) {
        status.textContent = lastSegs ? "" : "Đang nạp từ điển…";
        try {
          lastSegs = (await api.call("tokenize", { texts: [text], mode: s.mode })).segs[0];
          lastKey = key;
          status.textContent = "";
        } catch (e) {
          status.textContent = `Lỗi: ${e.message}`;
          return;
        }
      }
      const wrap = document.createElement(WRAP_TAG);
      wrap.append(buildFragment(document, lastSegs));
      preview.replaceChildren(wrap);
    }
    let t = 0;
    sample.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(renderPreview, 250);
    });

    // ---- legend ----
    const legend = h("div", { class: "legend" });
    function renderLegend() {
      const lv = LEVELS[s.colorBy] ?? LEVELS.jlpt;
      const colors = (THEMES[s.colorTheme] ?? THEMES.rainbow).colors;
      legend.replaceChildren(...lv.legend.map((label, i) => h("span", { class: "chip" }, h("i", { style: { background: colors[i] } }), label)));
    }

    const colorBox = h("div");
    async function save(patch) {
      s = await api.save(patch);
      colorBox.hidden = !s.colorEnabled;
      renderLegend();
      renderPreview();
    }

    const segmented = (name, value, options) =>
      h(
        "div",
        { class: "segmented", role: "radiogroup" },
        ...options.map(([v, label]) =>
          h("label", {}, h("input", { type: "radio", name, value: v, checked: v === value, onchange: () => save({ [name]: v }) }), h("span", {}, label)),
        ),
      );

    colorBox.append(
      ui.row("Theo", null, segmented("colorBy", s.colorBy, [["jlpt", "JLPT"], ["grade", "Lớp học (Nhật)"]])),
      ui.row("Tô", null, segmented("colorWhat", s.colorWhat, [["rt", "Furigana"], ["base", "Chữ Hán"]])),
      ui.row("Bảng màu", null, ui.select(s.colorTheme, Object.entries(THEMES).map(([v, th]) => [v, th.label]), (v) => save({ colorTheme: v }))),
      legend,
    );
    colorBox.hidden = !s.colorEnabled;

    const maxEntries = h("input", {
      type: "number",
      min: "100",
      max: "100000",
      step: "500",
      value: String(s.maxEntries),
      onchange: (e) => {
        const n = Math.round(Number(e.target.value));
        if (!Number.isFinite(n) || n < 100) e.target.value = s.maxEntries;
        else save({ maxEntries: n });
      },
    });

    el.append(
      style,
      h("div", { class: "card preview-card" }, h("div", { class: "card-head" }, h("h2", {}, "Xem trước"), status), preview, h("label", { class: "sample" }, h("span", {}, "Câu thử"), sample)),
      ui.card(
        "Hiển thị",
        ui.row("Tự động bật trên mọi trang", "Tắt thì bật/tắt từng tab bằng nút nổi hoặc Alt+Shift+F — áp dụng cho cả iframe trong tab.", ui.switch(s.autoStart, (v) => save({ autoStart: v }))),
        ui.row("Kiểu furigana", null, segmented("mode", s.mode, [["hiragana", "ひらがな"], ["katakana", "カタカナ"], ["romaji", "Romaji"]])),
        ui.row("Không chọn / copy furigana", "Bôi đen và copy chỉ lấy chữ gốc.", ui.switch(s.unselectable, (v) => save({ unselectable: v }))),
        ui.row("Chỉ hiện khi rê chuột", "Ẩn furigana, rê chuột vào từ mới hiện — để tự kiểm tra.", ui.switch(s.hoverOnly, (v) => save({ hoverOnly: v }))),
        ui.row("Số đoạn văn bản tối đa mỗi khung", "Giới hạn cho mỗi trang / iframe để trang rất dài không chậm.", maxEntries),
      ),
      ui.card(
        null,
        ui.row("Tô màu theo cấp độ", "Mỗi từ mang cấp độ của chữ Hán khó nhất trong từ.", ui.switch(s.colorEnabled, (v) => save({ colorEnabled: v }))),
        colorBox,
      ),
    );
    renderLegend();
    renderPreview();
  },
};
