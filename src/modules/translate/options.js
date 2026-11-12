// Tab "Dịch": languages, engine + fallback order, TTS, endpoints editor, connection checks.
const LANGS = [
  ["vi", "Tiếng Việt"], ["en", "Tiếng Anh"], ["ja", "Tiếng Nhật"], ["zh-CN", "Tiếng Trung (giản thể)"],
  ["zh-TW", "Tiếng Trung (phồn thể)"], ["ko", "Tiếng Hàn"], ["fr", "Tiếng Pháp"], ["de", "Tiếng Đức"],
  ["es", "Tiếng Tây Ban Nha"], ["it", "Tiếng Ý"], ["pt", "Tiếng Bồ Đào Nha"], ["ru", "Tiếng Nga"],
  ["th", "Tiếng Thái"], ["id", "Tiếng Indonesia"],
];
const TTS_ENGINES = [["google", "Google"], ["bing", "Bing (giọng neural)"], ["browser", "Trình duyệt / hệ điều hành"]];
const SAMPLE = { ja: "こんにちは、今日はいい天気ですね。", en: "Hello, nice weather today.", vi: "Xin chào, hôm nay trời đẹp quá.", "zh-CN": "你好，今天天气很好。", ko: "안녕하세요, 오늘 날씨가 좋네요." };
const ENDPOINT_GROUPS = { googleTts: "Google TTS" };

export default {
  title: "Dịch",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const { engines, endpoints: defaults } = await api.call("engines");
    const label = Object.fromEntries(engines.map((e) => [e.id, e.label]));

    const save = async (patch) => (s = await api.save(patch));
    const result = () => h("span", { class: "hint tr-result", style: { marginLeft: "8px" } });
    const showResult = (span, r) => {
      span.textContent = r.ok
        ? `✓ ${label[r.engine] ?? r.engine} ${r.ms} ms${r.sample ? ` — “${r.sample}”` : r.detail ? ` — ${r.detail}` : ""}`
        : `✗ ${label[r.engine] ?? r.engine}: ${r.error}`;
      span.style.color = r.ok ? "" : "#c8372d";
    };

    // ---------- languages ----------
    const langCard = ui.card(
      "Dịch",
      ui.row("Bật", "Thêm mục “Dịch” vào popup tra từ (rê chuột kèm phím / bôi đen).", ui.switch(s.enabled, (v) => save({ enabled: v }))),
      ui.row("Ngôn ngữ đích", null, ui.select(s.target, LANGS, (v) => save({ target: v }))),
      ui.row("Ngôn ngữ phụ", "Dùng khi văn bản đã ở ngôn ngữ đích (vd. đang đọc trang tiếng Việt).", ui.select(s.target2, [["", "Không — ẩn mục Dịch"], ...LANGS], (v) => save({ target2: v }))),
      ui.row("Nghĩa từ điển", "Các nghĩa theo từ loại khi tra một từ (Google).", ui.switch(s.showDict, (v) => save({ showDict: v }))),
      ui.row("Phiên âm", "Romaji / phiên âm của văn bản gốc (Google).", ui.switch(s.showTranslit, (v) => save({ showTranslit: v }))),
    );

    // ---------- engine + fallback ----------
    const fbList = h("div", { class: "tr-fallback" });
    function renderFallback() {
      const others = engines.map((e) => e.id).filter((id) => id !== s.engine);
      const order = [...s.fallback.filter((id) => others.includes(id)), ...others.filter((id) => !s.fallback.includes(id))];
      const setFb = (list) => save({ fallback: list }).then(renderFallback);
      fbList.replaceChildren(
        ...order.map((id, i) =>
          h(
            "div",
            { class: "row", dataset: { engine: id } },
            h("label", {}, h("input", {
              type: "checkbox",
              checked: s.fallback.includes(id),
              onchange: (e) => setFb(order.filter((x) => (x === id ? e.target.checked : s.fallback.includes(x)))),
            }), " ", label[id]),
            h("span", {},
              h("button", { class: "btn", title: "Lên", disabled: i === 0, onclick: () => {
                const o = [...order];
                [o[i - 1], o[i]] = [o[i], o[i - 1]];
                setFb(o.filter((x) => s.fallback.includes(x)));
              } }, "↑"),
              " ",
              h("button", { class: "btn", title: "Xuống", disabled: i === order.length - 1, onclick: () => {
                const o = [...order];
                [o[i + 1], o[i]] = [o[i], o[i + 1]];
                setFb(o.filter((x) => s.fallback.includes(x)));
              } }, "↓"),
            ),
          ),
        ),
      );
    }
    const engRes = result();
    const engineCard = ui.card(
      "Engine dịch",
      ui.row("Engine chính", "Google cho nghĩa từ điển khi tra một từ.", ui.select(s.engine, engines.map((e) => [e.id, e.label]), (v) => save({ engine: v }).then(renderFallback))),
      ui.row("Dự phòng", "Khi engine chính lỗi, thử lần lượt các engine được chọn (theo thứ tự).", null),
      fbList,
      ui.row(
        "Kiểm tra kết nối",
        "Dịch thử “hello” bằng engine chính (bỏ qua bộ nhớ đệm và dự phòng).",
        h("span", {}, h("button", { class: "btn", id: "tr-health", onclick: async () => {
          engRes.textContent = "Đang kiểm tra…";
          showResult(engRes, await api.call("health", {}));
        } }, "Kiểm tra kết nối"), engRes),
      ),
    );
    renderFallback();

    // ---------- TTS ----------
    const voiceBox = h("div");
    let voiceList = null;
    async function renderVoices() {
      voiceList ??= await api.call("voices").catch(() => ({ browser: [], bing: {} }));
      if (s.ttsEngine === "google") {
        voiceBox.replaceChildren(h("p", { class: "hint" }, "Google không có lựa chọn giọng."));
        return;
      }
      const langs = [...new Set(["ja", "en", "vi", s.target, s.target2].filter(Boolean))];
      voiceBox.replaceChildren(
        ...langs.map((lang) => {
          const opts =
            s.ttsEngine === "bing"
              ? (voiceList.bing[lang] ?? voiceList.bing[lang.split("-")[0]] ?? []).map((v) => [v, v])
              : voiceList.browser.filter((v) => v.lang.toLowerCase().startsWith(lang.split("-")[0].toLowerCase())).map((v) => [v.name, `${v.name}${v.remote ? " (online)" : ""}`]);
          const cur = s.ttsVoices?.[lang] ?? "";
          return ui.row(
            `Giọng ${LANGS.find(([v]) => v === lang)?.[1] ?? lang}`,
            opts.length ? null : "Không có giọng cho ngôn ngữ này.",
            h("span", {},
              ui.select(cur, [["", "Tự động"], ...opts], (v) => save({ ttsVoices: { ...s.ttsVoices, [lang]: v || undefined } })),
              " ",
              h("button", { class: "btn", title: "Nghe thử", onclick: () => api.call("speak", { text: SAMPLE[lang] ?? SAMPLE.en, lang }).catch(() => {}) }, "▶"),
            ),
          );
        }),
      );
    }
    const rate = h("input", { type: "range", min: "0.5", max: "2", step: "0.1", value: String(s.ttsRate), onchange: (e) => save({ ttsRate: Number(e.target.value) }).then(() => (rateOut.textContent = `${s.ttsRate}×`)) });
    const rateOut = h("span", { class: "hint" }, `${s.ttsRate}×`);
    const ttsRes = result();
    const ttsCard = ui.card(
      "Đọc to",
      ui.row("Engine đọc", "Google / Bing phát âm thanh trực tuyến; lỗi thì tự chuyển sang giọng của trình duyệt.", ui.select(s.ttsEngine, TTS_ENGINES, (v) => save({ ttsEngine: v }).then(renderVoices))),
      ui.row("Tốc độ", null, h("span", {}, rate, " ", rateOut)),
      voiceBox,
      ui.row(
        "Kiểm tra kết nối",
        "Tải thử âm thanh từ engine đọc (không phát).",
        h("span", {}, h("button", { class: "btn", onclick: async () => {
          ttsRes.textContent = "Đang kiểm tra…";
          showResult(ttsRes, await api.call("health", { tts: true }));
        } }, "Kiểm tra kết nối"), ttsRes),
      ),
    );
    renderVoices();

    // ---------- endpoints ----------
    const epBox = h("div");
    function renderEndpoints() {
      const over = s.endpoints ?? {};
      epBox.replaceChildren(
        ...Object.entries(defaults).map(([id, keys]) =>
          h(
            "div",
            { class: "tr-ep", dataset: { engine: id } },
            h("h3", {}, label[id] ?? ENDPOINT_GROUPS[id] ?? id),
            ...Object.entries(keys).map(([k, def]) =>
              h(
                "label",
                { style: { display: "grid", gridTemplateColumns: "100px 1fr", gap: "8px", alignItems: "center", padding: "3px 0" } },
                h("span", { class: "hint" }, k),
                ui.text(over[id]?.[k] ?? def, (v) => {
                  const next = structuredClone(over);
                  next[id] = { ...next[id] };
                  if (!v.trim() || v.trim() === def) delete next[id][k];
                  else next[id][k] = v.trim();
                  if (!Object.keys(next[id]).length) delete next[id];
                  save({ endpoints: next }).then(renderEndpoints);
                }, { placeholder: def, dataset: { key: `${id}.${k}` }, style: { width: "100%", boxSizing: "border-box", minWidth: "0" } }),
              ),
            ),
          ),
        ),
      );
    }
    const epCard = ui.card(
      "Địa chỉ API",
      h("p", { class: "hint" }, "Khi một dịch vụ đổi địa chỉ, sửa ở đây thay vì chờ bản cập nhật. Ô trống = mặc định."),
      epBox,
      h("p", {}, h("button", { class: "btn", onclick: () => save({ endpoints: {} }).then(renderEndpoints) }, "Khôi phục mặc định")),
    );
    renderEndpoints();

    el.append(langCard, engineCard, ttsCard, epCard);
  },
};
