// Options tab "Sổ từ": marking, colors, limits, collection rules, AnkiConnect (annotations: tab "Chú thích").
import { STATUSES, STATUS_LABEL } from "./model.js";
import { rulesCard, ignoredCard } from "./options-rules.js";

const LANGS = [
  ["ja", "Nhật"],
  ["en", "Anh"],
  ["zh", "Trung"],
  ["ko", "Hàn"],
  ["vi", "Việt"],
  ["other", "Ngôn ngữ chữ Latin khác"],
];

export default {
  title: "Sổ từ",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const save = async (patch) => (s = await api.save(patch));

    /** Checkbox group bound to an array setting. */
    const checks = (key, options) =>
      h(
        "div",
        { class: "segmented", dataset: { key } },
        ...options.map(([v, label]) =>
          // .segmented styles `input:checked + span` — the text must be the span right after the input
          h(
            "label",
            {},
            h("input", {
              type: "checkbox",
              checked: (s[key] ?? []).includes(v),
              dataset: { v },
              onchange: (e) => {
                const set = new Set(s[key] ?? []);
                e.target.checked ? set.add(v) : set.delete(v);
                save({ [key]: options.map(([x]) => x).filter((x) => set.has(x)) });
              },
            }),
            h("span", {}, label),
          ),
        ),
      );
    const color = (st) =>
      h("input", { type: "color", value: s.colors?.[st] ?? "#e0453a", "aria-label": STATUS_LABEL[st], onchange: (e) => save({ colors: { ...s.colors, [st]: e.target.value } }) });
    const num = (key, min, max) =>
      ui.text(String(s[key]), (v) => save({ [key]: Math.min(max, Math.max(min, Number(v) || min)) }), { type: "number", min, max, style: "width:110px" });

    const counts = h("span", {}, "…");
    api
      .callModule("store", "collections")
      .then((c) => {
        const it = c["vocab.items"] ?? { total: 0, deleted: 0, bytes: 0 };
        const si = c["vocab.sightings"] ?? { total: 0, deleted: 0 };
        counts.textContent = `${it.total - it.deleted} từ (≈${Math.round(it.bytes / 1024)} KB, đồng bộ) · ${si.total - si.deleted} lần gặp (chỉ máy này)`;
      })
      .catch(() => (counts.textContent = ""));

    el.append(
      ui.card(
        "Sổ từ",
        ui.row("Bật", "Lưu từ / cụm từ từ popup tra từ (mục “Sổ từ”), phím tắt hoặc menu nổi.", ui.switch(s.enabled, (v) => save({ enabled: v }))),
        ui.row("Sổ từ", counts, h("button", { class: "btn primary", onclick: () => api.call("openNotebook") }, "Mở sổ từ")),
      ),
      ui.card(
        "Đánh dấu trên trang",
        h("p", { class: "hint" }, "Chỉ những từ đã lưu được gạch chân / chú thích — đỡ rối mắt hơn phiên âm mọi từ."),
        ui.row("Đánh dấu từ đã lưu", "Gạch chấm theo màu trạng thái khi gặp lại trên trang (cả iframe).", ui.switch(s.mark, (v) => save({ mark: v }))),
        ui.row("Ngôn ngữ", null, checks("markLangs", LANGS)),
        ui.row("Trạng thái được đánh dấu", null, checks("markStatuses", STATUSES.map((st) => [st, STATUS_LABEL[st]]))),
        ui.row("Màu", "Mới · Đang học · Đã thuộc", h("div", { style: { display: "flex", gap: "8px", alignItems: "center" } }, ...STATUSES.map(color))),
        ui.row("Tối đa chỗ đánh dấu mỗi trang", "Mỗi khung trang (iframe tính riêng).", num("maxMarks", 10, 5000)),
        ui.row("Quét tối đa (ký tự)", "Trang rất dài chỉ quét phần đầu.", num("maxScanChars", 5000, 2000000)),
        ui.row(
          "Ghi lại nơi gặp từ",
          "Trang, câu, thời điểm — chỉ lưu trên máy này (không đồng bộ), tối đa 20 trang gần nhất mỗi từ. Trang bấm “Lưu” luôn được ghi là nguồn của từ.",
          ui.select(
            s.recordSightings === false ? "off" : s.sightScope === "all" ? "all" : "rules",
            [
              ["rules", "Chỉ trang khớp luật thu thập"],
              ["all", "Mọi trang"],
              ["off", "Tắt"],
            ],
            (v) => save(v === "off" ? { recordSightings: false } : { recordSightings: true, sightScope: v }),
          ),
        ),
        pruneRow(api),
      ),
      ui.card(
        "Chú thích từ đang học",
        h(
          "p",
          { class: "hint", dataset: { vocab: "annotate-hint" } },
          "Cách đọc, IPA, Hán Việt trên chữ do tab ",
          h("a", { href: "#annotate" }, "Chú thích"),
          " vẽ: mỗi lớp có tuỳ chọn “Chỉ từ trong sổ từ” với các trạng thái muốn chú thích (IPA tiếng Anh bật sẵn cho từ Mới + Đang học).",
        ),
      ),
      rulesCard(api, () => s, save),
      ignoredCard(api),
      ankiCard(api, () => s, save),
    );
  },
};

/** Remove sightings recorded on pages outside the collection rules (the save page is kept). */
function pruneRow(api) {
  const { h, ui } = api;
  const out = h("span", { "aria-live": "polite", dataset: { prune: "status" } });
  const btn = h(
    "button",
    {
      class: "btn",
      dataset: { act: "prune-sightings" },
      onclick: async () => {
        const { count } = await api.call("pruneSightings", { dryRun: true });
        if (!count) return (out.textContent = "Không có nơi gặp nào ngoài luật.");
        if (!confirm(`Xoá ${count} nơi gặp ở trang không khớp luật thu thập nào?`)) return;
        const r = await api.call("pruneSightings", {});
        out.textContent = `Đã xoá ${r.count} nơi gặp.`;
      },
    },
    "Dọn nơi gặp ngoài luật",
  );
  return ui.row("Nơi gặp đã ghi trước đây", out, btn);
}

function ankiCard(api, get, save) {
  const { h, ui } = api;
  const s = get();
  const status = h("span", { "aria-live": "polite", dataset: { anki: "status" } });
  const field = (key, label, hint) => ui.row(label, hint, ui.text(s[key], (v) => save({ [key]: v.trim() }), { style: "width:240px" }));
  return ui.card(
    "AnkiConnect",
    h("p", { class: "hint" }, "Gửi từ sang Anki qua add-on AnkiConnect (Anki phải đang mở). Nếu bị từ chối (403), thêm ", h("code", {}, `chrome-extension://${chrome.runtime.id}`), " vào webCorsOriginList trong cấu hình AnkiConnect."),
    ui.row("Bật gửi sang Anki", "Hiện nút “Gửi sang Anki” trong sổ từ.", ui.switch(s.ankiEnabled, (v) => save({ ankiEnabled: v }))),
    field("ankiUrl", "Địa chỉ AnkiConnect"),
    field("ankiDeck", "Bộ thẻ (deck)"),
    field("ankiModel", "Loại thẻ (note type)"),
    field("ankiFront", "Trường mặt trước"),
    field("ankiBack", "Trường mặt sau", "Mặt sau gồm cách đọc, nghĩa, câu ví dụ và link nguồn."),
    ui.row(
      "Kiểm tra kết nối",
      status,
      h(
        "button",
        {
          class: "btn",
          dataset: { act: "anki-test" },
          onclick: async () => {
            status.textContent = "Đang kiểm tra…";
            try {
              const r = await api.call("ankiTest");
              status.textContent = `OK — AnkiConnect v${r.version}, ${r.decks} bộ thẻ, ${r.ms} ms`;
            } catch (e) {
              status.textContent = `Lỗi: ${e?.message ?? e}`;
            }
          },
        },
        "Kiểm tra kết nối",
      ),
    ),
  );
}
