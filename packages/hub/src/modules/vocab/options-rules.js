// Options: auto-collection rules editor (add / edit / reorder / enable / duplicate / delete, regex
// validation, "Thử URL"), global collection settings, ignore list management.
import { STATUSES, STATUS_LABEL, LANG_LABEL } from "./model.js";
import { COLLECT_LANGS, MODES, newRule, validateRule, matchRules, excludedRules, patternList } from "./collect.js";

const JA_LEVELS = [
  [5, "Lấy hết (từ N5)"],
  [4, "Từ N4 trở lên"],
  [3, "Từ N3 trở lên"],
  [2, "Từ N2 trở lên"],
  [1, "Chỉ N1 / ngoài JLPT"],
];

export function rulesCard(api, get, save) {
  const { h, ui } = api;
  let rules = (get().rules ?? []).map((r) => newRule(r));
  const list = h("div", { class: "rules", dataset: { rules: "" } });
  const tryOut = h("p", { class: "hint", dataset: { try: "result" }, "aria-live": "polite" });
  const tryInput = h("input", { type: "text", placeholder: "https://…", "aria-label": "URL để thử", dataset: { try: "url" }, style: "width:100%", oninput: () => runTry() });

  const persist = () => save({ rules: rules.map((r) => ({ ...r })) });

  function runTry() {
    const url = tryInput.value.trim();
    if (!url) return (tryOut.textContent = "");
    const hit = matchRules(url, rules);
    const out = excludedRules(url, rules);
    const bad = rules.filter((r) => r.enabled !== false && !validateRule(r).ok);
    tryOut.textContent =
      (hit.length ? `Khớp: ${hit.map((r) => r.name).join(", ")} (luật đầu tiên quyết định chế độ / trạng thái)` : "Không luật nào khớp.") +
      (out.length ? ` · Bị loại trừ: ${out.map((r) => r.name).join(", ")}` : "") +
      (bad.length ? ` · Bỏ qua luật lỗi: ${bad.map((r) => r.name).join(", ")}` : "");
  }

  const langChecks = (r) =>
    h(
      "div",
      { class: "segmented", dataset: { key: "langs" } },
      ...COLLECT_LANGS.map((l) =>
        // .segmented styles `input:checked + span` — the text must be the span right after the input
        h(
          "label",
          {},
          h("input", {
            type: "checkbox",
            checked: (r.langs ?? []).includes(l),
            dataset: { v: l },
            onchange: (e) => {
              const set = new Set(r.langs ?? []);
              e.target.checked ? set.add(l) : set.delete(l);
              r.langs = COLLECT_LANGS.filter((x) => set.has(x));
              persist();
            },
          }),
          h("span", {}, LANG_LABEL[l] ?? l),
        ),
      ),
    );

  function ruleNode(r, i) {
    const err = h("p", { class: "hint err", dataset: { err: "" }, style: "color:#c8372d;margin:2px 0 0" });
    const showErr = () => {
      const v = validateRule(r);
      err.textContent = v.ok ? "" : v.error;
      err.hidden = v.ok;
    };
    const text = (key, attrs = {}, parse = (v) => v) =>
      h("input", {
        type: "text",
        value: Array.isArray(r[key]) ? r[key].join(", ") : String(r[key] ?? ""),
        dataset: { field: key },
        ...attrs,
        oninput: (e) => {
          r[key] = parse(e.target.value);
          if (key === "pattern" || key === "flags") showErr();
          runTry();
        },
        onchange: () => persist(),
      });
    // one regex per line; stored as an array
    const lines = (key, placeholder) =>
      h(
        "textarea",
        {
          rows: Math.max(2, Math.min(8, (r[key] ?? []).length + 1)),
          dataset: { field: key },
          placeholder,
          spellcheck: false,
          style: "width:420px;max-width:100%;font-family:ui-monospace, Consolas, monospace;font-size:12.5px;resize:vertical",
          oninput: (e) => {
            r[key] = patternList(e.target.value);
            showErr();
            runTry();
          },
          onchange: () => persist(),
        },
        (r[key] ?? []).join("\n"), // a textarea's initial value is its text content
      );
    const num = (key, min, max) => text(key, { type: "number", min, max, style: "width:80px" }, (v) => Math.min(max, Math.max(min, Number(v) || min)));
    const move = (d) => {
      const j = i + d;
      if (j < 0 || j >= rules.length) return;
      [rules[i], rules[j]] = [rules[j], rules[i]];
      persist();
      draw();
    };
    const btn = (label, act, fn, title) => h("button", { class: "btn", dataset: { act }, title: title ?? label, onclick: fn }, label);
    showErr();
    return h(
      "fieldset",
      { class: "card rule", dataset: { id: r.id }, style: "margin:10px 0;padding:10px 12px" },
      h(
        "legend",
        { class: "legend" },
        h("input", { type: "checkbox", class: "switch", checked: r.enabled !== false, dataset: { field: "enabled" }, title: "Bật / tắt luật", onchange: (e) => ((r.enabled = e.target.checked), persist(), runTry()) }),
        " ",
        text("name", { style: "width:220px", "aria-label": "Tên luật" }),
      ),
      ui.row(
        "Mẫu URL (regex JavaScript)",
        h("span", {}, "Mỗi dòng một mẫu, khớp một mẫu bất kỳ là áp dụng. Ví dụ ", h("code", {}, "^https://(www\\.)?nhk\\.or\\.jp/"), "."),
        h("div", {}, lines("patterns", "^https://example\\.com/news/\n^https://blog\\.example\\.com/"), err),
      ),
      ui.row(
        "URL loại trừ",
        "Mỗi dòng một regex; URL khớp dòng nào thì luật không áp dụng, dù khớp mẫu ở trên.",
        lines("excludes", "/login\n\\?page=\\d+"),
      ),
      ui.row("Cờ regex", "Dùng cho cả mẫu URL và loại trừ: i (không phân biệt hoa thường), u, s, m.", text("flags", { style: "width:50px" })),
      ui.row("Thẻ gắn cho từ", "Cách nhau bởi dấu phẩy. Từ đã có trong sổ cũng được gắn thêm.", text("tags", { style: "width:260px" }, (v) => v.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean))),
      ui.row("Ngôn ngữ", "Không chọn = dùng “Ngôn ngữ cần thu thập” chung.", langChecks(r)),
      ui.row(
        "Chế độ",
        "Gợi ý: hiện trong panel “Từ mới” để chọn. Tự thêm: thêm thẳng vào sổ (có Hoàn tác).",
        ui.select(r.mode, Object.entries(MODES), (v) => ((r.mode = v), persist())),
      ),
      ui.row("Trạng thái khi thêm", null, ui.select(r.status, STATUSES.map((st) => [st, STATUS_LABEL[st]]), (v) => ((r.status = v), persist()))),
      ui.row("Tối đa từ mỗi trang", null, num("maxPerPage", 1, 500)),
      ui.row("Độ dài tối thiểu (chữ Latin)", null, num("minLen", 1, 30)),
      h(
        "div",
        { class: "row", style: "justify-content:flex-end;gap:6px" },
        btn("↑", "up", () => move(-1), "Lên (ưu tiên hơn)"),
        btn("↓", "down", () => move(1), "Xuống"),
        btn("Nhân bản", "dup", () => {
          rules.splice(i + 1, 0, newRule({ ...r, id: undefined, name: `${r.name} (bản sao)`, tags: [...(r.tags ?? [])], langs: [...(r.langs ?? [])] }));
          persist();
          draw();
        }),
        btn("Xoá", "delete", () => {
          if (!confirm(`Xoá luật “${r.name}”?`)) return;
          rules.splice(i, 1);
          persist();
          draw();
        }),
      ),
    );
  }

  function draw() {
    list.replaceChildren(...(rules.length ? rules.map(ruleNode) : [h("p", { class: "hint" }, "Chưa có luật nào.")]));
    runTry();
  }
  draw();

  const s = get();
  const globalLangs = h(
    "div",
    { class: "segmented", dataset: { key: "collectLangs" } },
    ...COLLECT_LANGS.map((l) =>
      h(
        "label",
        {},
        h("input", {
          type: "checkbox",
          checked: (get().collectLangs ?? []).includes(l),
          dataset: { v: l },
          onchange: (e) => {
            const set = new Set(get().collectLangs ?? []);
            e.target.checked ? set.add(l) : set.delete(l);
            save({ collectLangs: COLLECT_LANGS.filter((x) => set.has(x)) });
          },
        }),
        h("span", {}, LANG_LABEL[l] ?? l),
      ),
    ),
  );

  return ui.card(
    "Thu thập từ tự động theo URL",
    h("p", { class: "hint" }, "Trang có URL khớp một luật: lấy các từ MỚI (chưa có trong sổ, chưa bỏ qua, không quá phổ biến) theo ngôn ngữ đã chọn. Từ đã có trong sổ chỉ được gắn thêm thẻ của luật."),
    ui.row("Ngôn ngữ cần thu thập", "Nhật: tách từ bằng kuromoji · Anh / Việt / Latin: tách theo khoảng trắng · Hàn: theo khoảng trắng, bỏ trợ từ cuối · Trung: cụm chữ Hán 2–4 ký tự.", globalLangs),
    ui.row("Độ khó tiếng Nhật", "Theo chữ Hán khó nhất của từ (mức JLPT; chữ ngoài JLPT tính là N1).", ui.select(String(s.jaLevel ?? 3), JA_LEVELS.map(([v, l]) => [String(v), l]), (v) => save({ jaLevel: Number(v) }))),
    ui.row("Lấy từ katakana", "Từ mượn ≥ 3 ký tự (không xét độ khó).", ui.switch(s.collectKatakana !== false, (v) => save({ collectKatakana: v }))),
    ui.row("Bỏ từ tiếng Anh thông dụng", "Danh sách ~1 100 từ cơ bản (kể cả dạng chia).", ui.switch(s.enSkipCommon !== false, (v) => save({ enSkipCommon: v }))),
    list,
    h(
      "div",
      { class: "row" },
      h(
        "button",
        {
          class: "btn primary",
          dataset: { act: "add-rule" },
          onclick: () => {
            rules.push(newRule({ name: `Luật ${rules.length + 1}` }));
            persist();
            draw();
          },
        },
        "＋ Thêm luật",
      ),
    ),
    ui.row("Thử URL", tryOut, tryInput),
  );
}

export function ignoredCard(api) {
  const { h, ui } = api;
  const body = h("div", { dataset: { ignored: "" } });
  async function draw() {
    let list = [];
    try {
      list = await api.call("ignoredList");
    } catch {}
    list.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    body.replaceChildren(
      h("p", { class: "hint" }, `${list.length} từ đang bị bỏ qua (chỉ trên máy này).`),
      h(
        "div",
        { class: "segmented", style: "flex-wrap:wrap" },
        ...list.slice(0, 300).map((r) =>
          h("span", { class: "chip", dataset: { id: r.id } }, r.text, " ", h("button", { class: "btn", style: "padding:0 6px", title: "Gợi ý lại từ này", onclick: async () => (await api.call("unignore", { ids: [r.id] }), draw()) }, "×")),
        ),
      ),
      list.length
        ? h("button", { class: "btn", dataset: { act: "clear-ignored" }, onclick: async () => confirm(`Bỏ hết ${list.length} từ khỏi danh sách bỏ qua?`) && (await api.call("unignore", { ids: list.map((r) => r.id) }), draw()) }, "Xoá hết")
        : null,
    );
  }
  draw();
  return ui.card("Từ đã bỏ qua", body);
}
