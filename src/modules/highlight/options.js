// Page "Highlight": behaviour, palette, sidebar, disabled websites, export. Also page "AI tóm tắt" and a stats section in the store page.
import meta from "./meta.js";
import { FORMATS } from "./export.js";

const D = meta.defaults;
const STYLE = `
.hl-opt .pal { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.hl-opt .sw { display: inline-flex; align-items: center; gap: 2px; border: 1px solid var(--line); border-radius: 999px; padding: 2px 4px 2px 2px; }
.hl-opt .sw input[type="color"] { width: 28px; height: 28px; border: 0; padding: 0; background: none; cursor: pointer; }
.hl-opt .sw button { border: 0; background: none; color: var(--muted); cursor: pointer; font-size: 15px; }
.hl-opt input[type="text"].wide, .hl-opt input[type="password"], .hl-opt textarea {
  width: 320px; max-width: 100%; font: 13px ui-monospace, Consolas, monospace; padding: 6px 8px;
  border: 1px solid var(--line); border-radius: 6px; background: transparent; color: inherit; }
.hl-opt textarea { height: 80px; resize: vertical; }
.hl-opt .out { font-size: 13px; white-space: pre-wrap; margin-left: 8px; }
.hl-opt .out.ok { color: #2e7d32; } .hl-opt .out.bad { color: #c62828; }
.hl-opt .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
.hl-opt .stat { background: var(--bg); border-radius: 10px; padding: 10px 12px; }
.hl-opt .stat b { display: block; font-size: 20px; }
`;

async function setup(el, api) {
  const st = { s: await api.getSettings(), root: api.h("div", { class: "hl-opt" }) };
  st.save = async (patch) => (st.s = await api.save(patch));
  el.append(api.h("style", {}, STYLE), st.root);
  return st;
}

export default {
  title: "Highlight",
  group: "page",
  order: 20,
  // the AI endpoint gets its own page (other modules may use it later); the data stats join the store page
  pages: [{ id: "ai", title: "AI tóm tắt", group: "data", order: 30, render: renderAi }],
  sections: [{ page: "store", slot: "data", render: renderData }],
  async render(el, api) {
    const { h, ui } = api;
    const st = await setup(el, api);
    let s = st.s;
    const save = async (patch) => (s = await st.save(patch));
    const root = st.root;

    // ---- palette ----
    const pal = h("div", { class: "pal" });
    const drawPal = () =>
      pal.replaceChildren(
        ...[
        ...s.colors.map((c, i) =>
          h(
            "span",
            { class: "sw" },
            h("input", {
              type: "color",
              value: c,
              "aria-label": `Màu ${i + 1}`,
              onchange: (e) => save({ colors: s.colors.map((x, j) => (j === i ? e.target.value : x)) }).then(drawPal),
            }),
            s.colors.length > 1 ? h("button", { title: "Bỏ màu này", "aria-label": "Bỏ màu", onclick: () => save({ colors: s.colors.filter((_, j) => j !== i) }).then(drawPal) }, "×") : null,
          ),
        ),
        s.colors.length < 10 ? h("button", { class: "btn", onclick: () => save({ colors: [...s.colors, "#ffd6a5"] }).then(drawPal) }, "+ Thêm màu") : null,
        h("button", { class: "btn", onclick: () => save({ colors: D.colors }).then(drawPal) }, "Mặc định"),
        ].filter(Boolean),
      );
    drawPal();

    // ---- disabled sites ----
    const sites = h("textarea", { placeholder: "notion.so/*\nmail.google.com\n*.bank.com/*", "aria-label": "Trang tắt highlight" });
    sites.value = (s.disabledSites ?? []).join("\n");
    sites.addEventListener("change", () =>
      save({
        disabledSites: sites.value
          .split(/\n+/)
          .map((x) => x.trim())
          .filter(Boolean),
      }),
    );

    root.append(
      ui.card(
        "Khi bôi đen",
        ui.row("Hiện thanh highlight", "Thanh màu nằm phía trên đoạn chọn (popup tra từ nằm phía dưới). Tắt đi vẫn tô được bằng Alt+A / Alt+S / chuột phải.", ui.switch(s.showToolbar, (v) => save({ showToolbar: v }))),
        ui.row(
          "Hiện thanh công cụ khi bôi đen",
          "Chọn phím phải giữ lúc thả chuột (hoặc thả phím mũi tên khi chọn bằng bàn phím). Chế độ highlight nhanh không cần phím.",
          ui.select(s.selectKey ?? "none", [["none", "Luôn luôn"], ["shift", "Giữ Shift"], ["alt", "Giữ Alt"], ["ctrl", "Giữ Ctrl"]], (v) => save({ selectKey: v })),
        ),
        ui.row("Highlight nhanh khi mở tab", "Bật sẵn chế độ \"bôi đen là tô\" cho tab mới (Alt+Q bật/tắt theo tab).", ui.switch(s.quickDefault, (v) => save({ quickDefault: v }))),
        ui.row("Dấu ✎ sau highlight có ghi chú", null, ui.switch(s.noteIcon, (v) => save({ noteIcon: v }))),
        ui.row("Mục chuột phải", "Highlight đoạn chọn / ảnh, lưu trang.", ui.switch(s.contextMenu, (v) => save({ contextMenu: v }))),
      ),
      ui.card("Bảng màu", h("p", { class: "hint" }, "Màu đầu tiên là mặc định. Highlight đã tạo giữ nguyên màu của nó."), pal),
      ui.card(
        "Sidebar",
        ui.row("Vị trí", null, ui.select(s.sidebarSide, [["right", "Bên phải"], ["left", "Bên trái"]], (v) => save({ sidebarSide: v }))),
        ui.row("Cách hiện", null, ui.select(s.sidebarMode, [["overlay", "Đè lên trang"], ["push", "Đẩy trang sang bên"]], (v) => save({ sidebarMode: v }))),
      ),
      ui.card("Tắt trên các trang", h("p", { class: "hint" }, "Mỗi dòng một mẫu, * là ký tự đại diện (vd notion.so/*). Áp dụng ngay trên tab đang mở."), sites),
      ui.card(
        "Xuất dữ liệu",
        ui.row("Định dạng mặc định", null, ui.select(s.exportFormat, Object.entries(FORMATS).map(([v, f]) => [v, f.label]), (v) => save({ exportFormat: v }))),
        ui.row("Kèm ghi chú", null, ui.switch(s.exportNotes, (v) => save({ exportNotes: v }))),
        ui.row("Thư viện", "Tìm, lọc theo màu / tag / trang / ngày, xuất & nhập JSON.", h("button", { class: "btn", onclick: () => api.call("openLibrary") }, "Mở thư viện")),
      ),
      h("p", { class: "hint" }, "AI tóm tắt: trang “AI tóm tắt” (nhóm Dữ liệu). Số highlight trên máy: trang “Lưu trữ & đồng bộ”."),
    );
  },
};

// ---------- page "AI tóm tắt" (OpenAI-compatible endpoint used by the sidebar's summary) ----------
async function renderAi(el, api) {
  const { h, ui } = api;
  const st = await setup(el, api);
  const save = (patch) => st.save(patch);
  const sec = await api.getSecret();
  const s = st.s;
  const text = (key, attrs = {}) => ui.text(s[key], (v) => save({ [key]: v.trim() }), { class: "wide", ...attrs });
  const keyInput = h("input", {
    type: "password",
    autocomplete: "off",
    spellcheck: false,
    placeholder: sec.apiKey ? "•••••• (đã lưu — dán key mới để thay)" : "sk-…",
    "aria-label": "API key",
    onchange: async (e) => {
      const v = e.target.value.trim();
      if (!v) return;
      await api.setSecret({ apiKey: v });
      e.target.value = "";
      e.target.placeholder = "•••••• (đã lưu — dán key mới để thay)";
    },
  });
  const headers = h("textarea", { placeholder: '{"HTTP-Referer": "https://…"}', "aria-label": "Header thêm (JSON)" });
  headers.value = s.aiHeaders ?? "";
  const headersOut = h("span", { class: "out" });
  headers.addEventListener("change", () => {
    const v = headers.value.trim();
    if (v) {
      try {
        const j = JSON.parse(v);
        if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("cần một object");
      } catch (e) {
        headersOut.className = "out bad";
        headersOut.textContent = `JSON không hợp lệ: ${e.message}`;
        return;
      }
    }
    headersOut.textContent = "";
    save({ aiHeaders: v });
  });
  const prompt = h("textarea", { placeholder: "Trống = lời nhắc mặc định. {lang} = ngôn ngữ ở trên.", "aria-label": "Lời nhắc hệ thống" });
  prompt.value = s.aiPrompt ?? "";
  prompt.addEventListener("change", () => save({ aiPrompt: prompt.value }));
  const testOut = h("span", { class: "out", dataset: { out: "ai" } });
  const testBtn = h(
    "button",
    {
      class: "btn",
      onclick: async () => {
        testOut.className = "out";
        testOut.textContent = "Đang thử…";
        try {
          const r = await api.call("aiTest");
          testOut.className = "out ok";
          testOut.textContent = `OK — ${r.model}, ${r.ms} ms: "${r.reply}"`;
        } catch (e) {
          testOut.className = "out bad";
          testOut.textContent = e.message;
        }
      },
    },
    "Kiểm tra kết nối",
  );
  st.root.append(
    ui.card(
      "Máy chủ AI (OpenAI-compatible)",
      h("p", { class: "hint" }, "Dùng cho nút “Tóm tắt” trong sidebar Highlight. Tắt cho tới khi có API key (hoặc đổi Base URL sang máy chủ không cần key, vd Ollama http://localhost:11434/v1). Key chỉ lưu trên máy này, không đồng bộ."),
      ui.row("Base URL", null, text("aiBaseUrl", { placeholder: D.aiBaseUrl })),
      ui.row("Đường dẫn", null, text("aiPath", { placeholder: D.aiPath })),
      ui.row("Model", null, text("aiModel", { placeholder: D.aiModel })),
      ui.row("API key", sec.apiKey ? "Đã lưu." : "Chưa có.", keyInput),
      ui.row("Header thêm (JSON)", null, h("div", {}, headers, headersOut)),
      ui.row("Ngôn ngữ tóm tắt", null, text("aiLanguage")),
      ui.row("Lời nhắc hệ thống", null, prompt),
      ui.row(
        "Giới hạn ký tự gửi đi",
        null,
        h("input", {
          type: "number",
          min: "2000",
          max: "200000",
          step: "1000",
          value: String(s.aiMaxChars),
          onchange: (e) => {
            const n = Math.round(Number(e.target.value));
            if (n >= 2000 && n <= 200000) save({ aiMaxChars: n });
            else e.target.value = st.s.aiMaxChars;
          },
        }),
      ),
      h("div", { class: "row" }, h("span"), h("div", {}, testBtn, testOut)),
    ),
  );
}

// ---------- section in the store page's "Dữ liệu trên máy này" card ----------
async function renderData(el, api) {
  const { h } = api;
  const root = h("div", { class: "hl-opt" });
  el.append(h("style", {}, STYLE), root);
  const stats = h("div", { class: "stats" }, h("span", { class: "hint" }, "Đang đếm…"));
  root.append(h("h3", {}, "Highlight"), stats);
  try {
    const [items, pages] = await Promise.all([api.callModule("store", "list", { collection: "highlight.items" }), api.callModule("store", "list", { collection: "highlight.pages" })]);
    const keys = new Set(items.map((i) => i.key));
    const stat = (n, label) => h("div", { class: "stat" }, h("b", {}, String(n)), label);
    stats.replaceChildren(
      stat(items.length, "highlight"),
      stat(keys.size, "trang có highlight"),
      stat(items.filter((i) => i.note).length + pages.filter((p) => p.note).length, "ghi chú"),
      stat(pages.filter((p) => p.bookmarked).length, "bookmark"),
      stat(items.filter((i) => i.kind === "image").length, "ảnh"),
    );
  } catch (e) {
    stats.replaceChildren(h("span", { class: "hint" }, `Không đọc được kho dữ liệu: ${e.message}`));
  }
}
