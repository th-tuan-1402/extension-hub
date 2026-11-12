// Tab "Phiên âm IPA": display style, online fallback (+ health check), test box.
import { renderIpa, CSS } from "./render.js";
import META from "./meta.js";

const D = META.defaults;

export default {
  title: "Phiên âm IPA",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const save = async (patch) => {
      s = await api.save(patch);
      runTest();
    };

    // ---- test box ----
    const out = h("div", { class: "ipa-out" });
    const input = h("input", { type: "text", "data-ipa": "test", placeholder: "Gõ một từ hoặc cụm từ, ví dụ: pronunciation", value: "pronunciation", style: { width: "100%" } });
    let seq = 0;
    async function runTest() {
      const my = ++seq;
      const text = input.value.trim();
      if (!text) return out.replaceChildren();
      try {
        const res = await api.call("test", { text });
        if (my === seq) out.replaceChildren(renderIpa(res, { speak: (t) => api.call("speak", { text: t }) }));
      } catch (e) {
        if (my === seq) out.replaceChildren(h("p", { class: "ipa-err" }, `Lỗi: ${e.message}`));
      }
    }
    let t = 0;
    input.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(runTest, 250);
    });

    // ---- online fallback ----
    const health = h("span", { class: "hint", "data-ipa": "health" });
    const urlInput = ui.text(s.onlineUrl, (v) => save({ onlineUrl: v.trim() || D.onlineUrl }), { style: { width: "100%" }, "data-ipa": "online-url" });
    const webInput = ui.text(s.webUrl, (v) => save({ webUrl: v.trim() || D.webUrl }), { style: { width: "100%" } });
    const check = h(
      "button",
      {
        class: "btn",
        type: "button",
        "data-ipa": "check",
        onclick: async () => {
          health.textContent = "Đang kiểm tra…";
          try {
            const r = await api.call("health", { url: urlInput.value.trim() });
            health.textContent = r.ok ? `Kết nối tốt (${r.ms} ms) — hello = /${r.ipa[0]}/` : `Kết nối được nhưng không đọc được phiên âm (${r.ms} ms).`;
          } catch (e) {
            health.textContent = `Không kết nối được: ${e.message}`;
          }
        },
      },
      "Kiểm tra kết nối",
    );
    const reset = h(
      "button",
      {
        class: "btn",
        type: "button",
        onclick: async () => {
          urlInput.value = D.onlineUrl;
          webInput.value = D.webUrl;
          await api.call("clearCache");
          save({ onlineUrl: D.onlineUrl, webUrl: D.webUrl });
        },
      },
      "Về mặc định",
    );

    const num = (value, min, max, step, key) =>
      h("input", {
        type: "number",
        min: String(min),
        max: String(max),
        step: String(step),
        value: String(value),
        onchange: (e) => {
          const n = Number(e.target.value);
          if (!Number.isFinite(n) || n < min || n > max) e.target.value = s[key];
          else save({ [key]: n });
        },
      });

    let info = "";
    try {
      const i = await api.call("info");
      info = `${i.words.toLocaleString("vi-VN")} từ, ${i.prons.toLocaleString("vi-VN")} cách đọc — CMU Pronouncing Dictionary (${i.source}), giọng Mỹ, có sẵn offline.`;
    } catch (e) {
      info = `Không đọc được dữ liệu: ${e.message}`;
    }

    el.append(
      h("style", {}, `.ipa-out { --chip: var(--bg); min-height: 28px; margin-top: 8px; } ${CSS}`),
      ui.card(
        "Phiên âm IPA",
        ui.row("Bật", "Hiện mục IPA trong popup khi rê chuột (kèm phím) hoặc bôi đen từ tiếng Anh.", ui.switch(s.enabled, (v) => save({ enabled: v }))),
        h("p", { class: "hint", "data-ipa": "info" }, info),
      ),
      h("div", { class: "card" }, h("h2", {}, "Thử"), input, out),
      ui.card(
        "Hiển thị",
        ui.row("Dấu trường âm ː", "Kiểu từ điển Cambridge/Oxford: iː uː ɑː ɔː ɝː. Tắt: kiểu Wiktionary (i u ɑ ɔ ɝ).", ui.switch(s.lengthMarks, (v) => save({ lengthMarks: v }))),
        ui.row("Âm R", null, ui.select(s.rhotic, [["r", "r (từ điển cho người học)"], ["ɹ", "ɹ (IPA chuẩn)"]], (v) => save({ rhotic: v }))),
        ui.row("Hiện nhiều cách đọc", "Tối đa 3 cách đọc, ví dụ either /ˈiðɚ/ /ˈaɪðɚ/.", ui.switch(s.showVariants, (v) => save({ showVariants: v }))),
        ui.row("Đoán dạng biến đổi", "Từ không có trong từ điển: suy từ gốc + đuôi -s, -ed, -ing, -ly, -er, -est, -ness… (đánh dấu ≈).", ui.switch(s.derive, (v) => save({ derive: v }))),
        ui.row("Số từ tối đa khi bôi đen", "Bôi đen nhiều hơn số này thì không hiện IPA.", num(s.maxWords, 1, 20, 1, "maxWords")),
        ui.row("Tốc độ đọc", "Nút ▶ Nghe dùng giọng đọc (TTS) tiếng Anh-Mỹ của máy.", ui.select(String(s.ttsRate), [["0.7", "Chậm"], ["0.9", "Hơi chậm"], ["1", "Bình thường"], ["1.2", "Nhanh"]], (v) => save({ ttsRate: Number(v) }))),
      ),
      ui.card(
        "Tra online khi thiếu",
        ui.row("Tra online", "Chỉ gửi những từ không có trong dữ liệu offline (tên riêng, từ mới…) tới từ điển online.", ui.switch(s.online, (v) => save({ online: v }))),
        ui.row("Địa chỉ API", "{word} = từ cần tra. Mặc định: dictionaryapi.dev (JSON có phonetics[].text).", null),
        urlInput,
        ui.row("Trang web khi lỗi", "Link hiện trong popup khi tra online lỗi.", null),
        webInput,
        h("div", { class: "row" }, h("div", { class: "row-text" }, health), h("div", {}, reset, " ", check)),
      ),
    );
    runTest();
  },
};
