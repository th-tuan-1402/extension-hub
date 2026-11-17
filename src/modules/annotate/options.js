// Tab "Chú thích": general switches, a live preview of every enabled layer, one card per language
// listing its layers (on/off, over/under, hover-only, unselectable, "only notebook words").
// Options a layer declares in meta (annotationLayers[].options — e.g. furigana's script and colors)
// are shown in its block and stored here; module-wide settings (IPA style, Mazii endpoint) stay in
// the owner module's tab.
import { layersOf, layerConfig, LANG_LABEL, DEFAULT_STATUSES } from "./layers.js";
import { buildFragment, buildCss, WRAP_TAG } from "./render.js";
import { detectLang } from "../../core/lang.js";
import { parseList } from "./exclude.js";

const SAMPLES = {
  ja: "浜松市の天気は晴れ。明日から寒くなり、憂鬱な雨が続くでしょう。勉強しましょう。",
  en: "The quick brown fox jumps over the lazy dog.",
};
const STATUSES = [
  ["new", "Mới"],
  ["learning", "Đang học"],
  ["known", "Đã thuộc"],
];

export default {
  title: "Chú thích",
  group: "page",
  order: 10,
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    const LAYERS = layersOf(api.meta);
    const langs = [...new Set(LAYERS.map((l) => l.lang))];
    const cfg = (l) => layerConfig(l, s);
    const save = async (patch) => {
      s = await api.save(patch);
      renderPreview();
    };
    const saveLayer = (id, patch) => save({ layers: { ...(s.layers ?? {}), [id]: { ...(s.layers?.[id] ?? {}), ...patch } } });

    // ---- preview: every language with an enabled layer, notebook filter ignored ----
    const style = h("style");
    const status = h("span", { class: "hint" });
    const preview = h("div", { class: "preview", dataset: { annotate: "preview" } });
    const sample = h("input", { type: "text", placeholder: "Câu thử (tiếng Nhật, tiếng Anh…)" });
    let seq = 0;
    let again = 0; // partial answers (data still loading: Hán Việt, machine-translated meanings) → render again
    let againTimer = 0;
    async function renderPreview(retry = false) {
      const my = ++seq;
      clearTimeout(againTimer);
      if (!retry) again = 0;
      let partial = false;
      style.textContent = buildCss(LAYERS.map((l) => ({ id: l.id, ...cfg(l) })));
      const own = sample.value.trim();
      const lines = own ? [[detectLang(own) ?? "ja", own]] : Object.entries(SAMPLES);
      status.textContent = "Đang chú thích…";
      const out = [];
      for (const [lang, text] of lines) {
        const ls = LAYERS.filter((l) => l.lang === lang && cfg(l).on);
        const row = h("div", { class: "an-line", dataset: { lang } }, h("span", { class: "an-lang" }, LANG_LABEL[lang] ?? lang));
        if (!ls.length) {
          row.append(h("span", { class: "hint" }, " (chưa bật lớp nào)"), " ", text);
          out.push(row);
          continue;
        }
        try {
          const res = await api.call("preview", {
            lang,
            texts: [text],
            layers: ls.map((l) => ({ id: l.id, module: l.module, method: l.method, opts: cfg(l).opts })),
          });
          if (res.partial) partial = true;
          const wrap = document.createElement(WRAP_TAG);
          wrap.append(buildFragment(document, res.units[0], ls.map((l) => ({ id: l.id, position: cfg(l).position, replace: cfg(l).replace }))));
          row.append(" ", wrap);
        } catch (e) {
          row.append(h("span", { class: "hint" }, ` Lỗi: ${e.message}`), " ", text);
        }
        out.push(row);
      }
      if (my !== seq) return;
      preview.replaceChildren(...out);
      status.textContent = "";
      if (partial && again < 4) againTimer = setTimeout(() => el.isConnected && renderPreview(true), 1500 * 2 ** again++);
    }
    let t = 0;
    sample.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(() => renderPreview(), 300);
    });

    // ---- controls ----
    const segmented = (name, value, options, onchange) =>
      h(
        "div",
        { class: "segmented", role: "radiogroup" },
        ...options.map(([v, label]) =>
          h("label", {}, h("input", { type: "radio", name, value: v, checked: v === value, onchange: () => onchange(v) }), h("span", {}, label)),
        ),
      );
    const checks = (values, options, onchange) =>
      h(
        "div",
        { class: "segmented" },
        ...options.map(([v, label]) =>
          h(
            "label",
            {},
            h("input", {
              type: "checkbox",
              checked: values.includes(v),
              dataset: { v },
              onchange: (e) => {
                const set = new Set(values);
                e.target.checked ? set.add(v) : set.delete(v);
                values = options.map(([x]) => x).filter((x) => set.has(x));
                onchange(values);
              },
            }),
            h("span", {}, label),
          ),
        ),
      );

    /** Controls of the options a layer declares in meta (stored in m:annotate.layers[id].opts). */
    function layerOptions(l, c) {
      let opts = { ...c.opts };
      const rows = [];
      const refresh = () => {
        for (const r of rows) {
          r.el.hidden = !!r.o.when && !opts[r.o.when];
          if (r.o.type === "legend") r.el.lastChild.replaceChildren(...legendChips(r.o));
        }
      };
      const set = (key, v) => {
        opts = { ...opts, [key]: v };
        refresh();
        saveLayer(l.id, { opts: { ...(s.layers?.[l.id]?.opts ?? {}), [key]: v } });
      };
      const legendChips = (o) => (o.items?.(opts) ?? []).map(([label, color]) => h("span", { class: "chip" }, h("i", { style: { background: color } }), label));
      for (const o of l.options ?? []) {
        let el;
        if (o.type === "legend") el = h("div", { class: "row" }, h("div", { class: "legend" }));
        else {
          const name = `opt-${l.id}-${o.key}`;
          const control =
            o.type === "switch"
              ? ui.switch(!!opts[o.key], (v) => set(o.key, v))
              : o.type === "select"
                ? ui.select(opts[o.key], o.choices ?? [], (v) => set(o.key, v))
                : segmented(name, opts[o.key], o.choices ?? [], (v) => set(o.key, v));
          el = ui.row(o.label ?? o.key, o.hint ?? null, control);
          el.dataset.opt = o.key;
        }
        rows.push({ o, el });
      }
      refresh();
      return rows.map((r) => r.el);
    }

    function layerBlock(l) {
      const c = cfg(l);
      const body = h("div", { class: "an-layer-body" });
      const statusLine = h("p", { class: "hint", dataset: { out: "status" } });
      if (l.status) {
        api
          .callModule(l.module, l.status)
          .then((r) => (statusLine.textContent = r?.text ? r.text : r?.ok ? (r.cached ? `Sẵn sàng · đã lưu ${r.cached} chữ` : "Sẵn sàng") : `Không hoạt động: ${r?.reason ?? "?"}`))
          .catch((e) => (statusLine.textContent = `Không hoạt động: ${e.message}`));
      }
      const statusRow = ui.row(
        "Trạng thái trong sổ từ",
        null,
        checks(c.statuses ?? DEFAULT_STATUSES, STATUSES, (v) => saveLayer(l.id, { statuses: v })),
      );
      statusRow.hidden = !c.notebook;
      body.append(...layerOptions(l, c));
      body.append(
        ui.row("Vị trí", null, segmented(`pos-${l.id}`, c.position, [["over", "Trên chữ"], ["under", "Dưới chữ"]], (v) => saveLayer(l.id, { position: v }))),
        ...(l.replaceable
          ? [ui.row(
              "Thay từ gốc bằng nghĩa",
              "Trong câu hiện nghĩa (tô nền) thay cho từ; từ gốc hiện nhỏ ở chỗ của nghĩa. Bật thêm “Chỉ hiện khi rê chuột” thì câu giữ từ gốc (tô nền nhạt), rê chuột vào từ mới đổi sang nghĩa. Copy / tra từ vẫn lấy từ gốc.",
              h("input", { class: "switch", type: "checkbox", checked: c.replace, dataset: { field: "replace" }, onchange: (e) => saveLayer(l.id, { replace: e.target.checked }) }),
            )]
          : []),
        ui.row("Chỉ hiện khi rê chuột", "Ẩn chú thích, rê chuột vào từ mới hiện — để tự kiểm tra.", ui.switch(c.hoverOnly, (v) => saveLayer(l.id, { hoverOnly: v }))),
        ui.row("Không chọn / copy chú thích", "Bôi đen và copy chỉ lấy chữ gốc.", ui.switch(c.unselectable, (v) => saveLayer(l.id, { unselectable: v }))),
        ui.row(
          "Chỉ từ trong sổ từ",
          "Bớt rối mắt: chỉ chú thích những từ đã lưu ở module Sổ từ với các trạng thái chọn dưới đây.",
          ui.switch(c.notebook, (v) => {
            statusRow.hidden = !v;
            saveLayer(l.id, { notebook: v });
          }),
        ),
        statusRow,
      );
      body.hidden = !c.on;
      return h(
        "div",
        { class: "an-layer", dataset: { layer: l.id } },
        ui.row(
          l.label,
          [l.hint, `Lớp của module ${l.moduleTitle}.`].filter(Boolean).join(" "),
          ui.switch(c.on, (v) => {
            body.hidden = !v;
            saveLayer(l.id, { on: v });
          }),
        ),
        statusLine,
        body,
      );
    }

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

    const exclude = h("textarea", {
      rows: 4,
      spellcheck: false,
      placeholder: "example.com\nexample.com/docs/*",
      dataset: { field: "exclude" },
      style: { width: "100%", boxSizing: "border-box", font: "13px ui-monospace,monospace" },
      onchange: (e) => {
        const list = parseList(e.target.value);
        e.target.value = list.join("\n");
        save({ exclude: list });
      },
    });
    exclude.value = (s.exclude ?? []).join("\n");

    el.append(
      h("style", {}, ".an-line{display:block}.an-lang{font:12px system-ui,sans-serif;color:var(--muted);margin-right:6px}.an-layer+.an-layer{border-top:1px solid var(--line);margin-top:8px;padding-top:4px}.an-layer-body{padding-left:14px}"),
      style,
      h("div", { class: "card preview-card" }, h("div", { class: "card-head" }, h("h2", {}, "Xem trước"), status), preview, h("label", { class: "sample" }, h("span", {}, "Câu thử"), sample)),
      ui.card(
        "Chung",
        ui.row("Tự động bật trên mọi trang", "Tắt thì bật/tắt từng tab bằng nút nổi “Chú thích trên tab này” hoặc Alt+Shift+F — áp dụng cho cả iframe trong tab.", ui.switch(s.autoStart, (v) => save({ autoStart: v }))),
        ui.row("Nhận diện ngôn ngữ", "Ngôn ngữ của từng đoạn: thuộc tính lang → chữ viết → bộ nhận diện của Chrome cho đoạn chữ Latin / chỉ chữ Hán không rõ.", ui.switch(s.detectLanguage !== false, (v) => save({ detectLanguage: v }))),
        ui.row(
          "Hiện ngôn ngữ nhận diện (gỡ lỗi)",
          "Viền mỗi đoạn theo ngôn ngữ đã nhận: xanh lá = Việt, xanh dương = Anh, đỏ = Nhật, cam = Trung, tím = Hàn. Rê chuột lên đoạn để xem lý do (dấu tiếng Việt, thuộc tính lang, cả trang là tiếng Việt, bộ nhận diện của Chrome…).",
          h("input", { class: "switch", type: "checkbox", checked: !!s.showLang, "data-field": "showLang", onchange: (e) => save({ showLang: e.target.checked }) }),
        ),
        ui.row(
          "Bỏ qua chữ trong nút, tab, menu",
          "Chú thích làm nút cao lên và vỡ bố cục. Chữ dùng làm icon (font icon, chữ ẩn sau icon ::before / ::after) luôn được bỏ qua.",
          h("input", { class: "switch", type: "checkbox", checked: s.skipControls !== false, "data-field": "skipControls", onchange: (e) => save({ skipControls: e.target.checked }) }),
        ),
        h(
          "div",
          { class: "an-exclude" },
          ui.row(
            "Trang không chú thích",
            "Mỗi dòng một mục: example.com (cả trang web, kể cả tên miền con) · example.com/docs (đúng trang đó) · example.com/docs/* (mọi trang dưới /docs/). Thêm / bỏ nhanh: chuột phải trên trang › Lens Hub › “Không chú thích trang web này / trang này”. Trên trang bị loại trừ vẫn bật được bằng nút nổi hoặc Alt+Shift+F.",
            null,
          ),
          exclude,
        ),
        ui.row("Số đoạn văn bản tối đa mỗi khung", "Giới hạn cho mỗi trang / iframe để trang rất dài không chậm.", maxEntries),
      ),
      ...langs.map((lang) =>
        h(
          "div",
          { class: "card", dataset: { lang } },
          h("h2", {}, LANG_LABEL[lang] ?? lang),
          h("p", { class: "hint" }, "Hai lớp cùng bật: lớp đầu trên chữ, lớp sau dưới chữ; lớp thứ ba trở đi hiện khi rê chuột."),
          ...LAYERS.filter((l) => l.lang === lang).map(layerBlock),
        ),
      ),
    );
    if (!LAYERS.length) el.append(ui.card("Lớp chú thích", h("p", { class: "hint" }, "Chưa có module nào cung cấp lớp chú thích (Furigana, Mazii, Phiên âm IPA).")));
    renderPreview();
  },
};
