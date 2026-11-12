// Tab "Mazii": lookup display, dictionary, endpoint/headers editor, secret header, login, health check.
import meta from "./meta.js";

const ENDPOINT_KEYS = ["baseUrl", "wordPath", "kanjiPath", "webUrl", "headers", "secretHeader", "cookieName", "sendAuth", "authHeader"];

const STYLE = `
.mz-opt input[type="text"].mz-wide, .mz-opt input[type="password"], .mz-opt textarea {
  width: 300px; max-width: 100%; box-sizing: border-box; font: 13px ui-monospace, Consolas, monospace;
  padding: 6px 8px; border: 1px solid var(--line, #ccc); border-radius: 6px; background: transparent; color: inherit;
}
.mz-opt textarea { height: 70px; resize: vertical; }
.mz-opt .mz-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 10px; }
.mz-opt .mz-out { font-size: 13px; white-space: pre-wrap; }
.mz-opt .mz-out.ok { color: #2e7d32; }
.mz-opt .mz-out.bad { color: #c62828; }
.mz-opt .mz-inline { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.mz-opt .mz-info { position: relative; display: inline-flex; vertical-align: middle; margin-left: 6px; outline: none; }
.mz-opt .mz-info-i {
  width: 16px; height: 16px; border-radius: 50%; display: grid; place-items: center; cursor: help;
  font: italic 600 11px/1 Georgia, serif; color: var(--surface, #fff); background: var(--muted, #6b6b6b);
}
.mz-opt .mz-info:hover .mz-info-i, .mz-opt .mz-info:focus-visible .mz-info-i { background: var(--focus, #1f6fd1); }
.mz-opt .mz-tip {
  display: none; position: absolute; z-index: 10; top: 100%; left: -8px; width: min(420px, 80vw);
  border-top: 8px solid transparent; /* hover bridge between icon and popup */
  background-clip: padding-box; font-weight: normal; font-size: 13px; line-height: 1.5;
}
.mz-opt .mz-tip-box {
  background: var(--surface, #fff); color: var(--text, #1f1f1f); border: 1px solid var(--line, #ddd);
  border-radius: 10px; box-shadow: 0 10px 28px rgb(0 0 0 / .18); padding: 10px 14px;
}
.mz-opt .mz-info:hover .mz-tip, .mz-opt .mz-info:focus-within .mz-tip { display: block; }
.mz-opt .mz-info.up .mz-tip { top: auto; bottom: 100%; border-top: 0; border-bottom: 8px solid transparent; }
.mz-opt .mz-tip b { font-weight: 600; }
.mz-opt .mz-tip ol { margin: 6px 0; padding-left: 20px; }
.mz-opt .mz-tip li { margin: 3px 0; }
.mz-opt .mz-tip code {
  font: 12px ui-monospace, Consolas, monospace; background: var(--bg, #f4f2ed); padding: 1px 4px;
  border-radius: 4px; word-break: break-all; user-select: all;
}
.mz-opt .mz-tip .mz-tip-note { color: var(--muted, #6b6b6b); margin: 6px 0 0; }
`;

// Where Chrome keeps the installed Mazii extension (version folder changes on update).
const MAZII_EXT_DIR = "%LOCALAPPDATA%\\Google\\Chrome\\User Data\\Default\\Extensions\\lkjffochdceoneajnigkbdddjdekhojj\\<phiên bản>\\js\\background.js";

export default {
  title: "Mazii",
  async render(el, api) {
    const { h, ui } = api;
    let s = await api.getSettings();
    let sec = await api.getSecret();
    const root = h("div", { class: "mz-opt" });
    el.append(h("style", {}, STYLE), root);

    const save = async (patch) => {
      s = await api.save(patch);
      return s;
    };
    const num = (key, min, max) =>
      h("input", {
        type: "number",
        min: String(min),
        max: String(max),
        value: String(s[key]),
        onchange: (e) => {
          const n = Math.round(Number(e.target.value));
          if (!Number.isFinite(n) || n < min || n > max) e.target.value = s[key];
          else save({ [key]: n });
        },
      });
    const secretInput = (field, placeholder) =>
      h("input", {
        type: "password",
        autocomplete: "off",
        spellcheck: false,
        placeholder: sec[field] ? "•••••• (đã lưu — dán giá trị mới để thay)" : placeholder,
        dataset: { secret: field },
        onchange: async (e) => {
          const v = e.target.value.trim();
          if (!v) return;
          sec = await api.setSecret({ [field]: v });
          e.target.value = "";
          e.target.placeholder = "•••••• (đã lưu — dán giá trị mới để thay)";
          refreshAuth();
        },
      });
    const clearSecret = (field, input) =>
      h(
        "button",
        {
          class: "btn",
          onclick: async () => {
            sec = await api.setSecret({ [field]: "" });
            input.value = "";
            input.placeholder = "(trống)";
            refreshAuth();
          },
        },
        "Xoá",
      );

    // ---- info icon + hover/focus guide ----
    const info = (label, ...body) => {
      const tip = h("span", { class: "mz-tip", role: "tooltip" }, h("div", { class: "mz-tip-box" }, ...body));
      const icon = h(
        "span",
        { class: "mz-info", tabindex: "0", "aria-label": `Hướng dẫn: ${label}` },
        h("span", { class: "mz-info-i", "aria-hidden": "true" }, "i"),
        tip,
      );
      // Open upward when there isn't room below the icon.
      const flip = () => {
        icon.classList.remove("up");
        const r = icon.getBoundingClientRect();
        const need = tip.offsetHeight || 320;
        if (innerHeight - r.bottom < need && r.top > innerHeight - r.bottom) icon.classList.add("up");
      };
      icon.addEventListener("mouseenter", flip);
      icon.addEventListener("focus", flip);
      return icon;
    };
    const labelWithInfo = (label, tip) => h("span", {}, label, tip);

    const secretGuide = info(
      "lấy header x-no-encryption",
      h("b", {}, "Lấy giá trị x-no-encryption"),
      h(
        "ol",
        {},
        h("li", {}, "Mở file của extension Mazii đang cài (dán vào thanh địa chỉ File Explorer, thay ", h("code", {}, "<phiên bản>"), " bằng thư mục có trong đó, ví dụ ", h("code", {}, "1.7.3_0"), "):", h("br"), h("code", {}, MAZII_EXT_DIR)),
        h("li", {}, "Mở bằng Notepad / VS Code, tìm (Ctrl+F) ", h("code", {}, "x-no-encryption"), " — nằm trong hàm ", h("code", {}, "requestXHTMLPost"), "."),
        h("li", {}, "Copy phần trong dấu nháy sau ", h("code", {}, "'x-no-encryption':"), " (không lấy dấu nháy)."),
        h("li", {}, "Dán vào ô bên phải rồi bấm ra ngoài để lưu, sau đó bấm ", h("b", {}, "Kiểm tra kết nối"), "."),
      ),
      h("p", { class: "mz-tip-note" }, "Khi Mazii cập nhật mà popup báo “thiếu hoặc sai header”, lấy lại giá trị ở thư mục phiên bản mới. Giá trị chỉ lưu trên máy này, không đồng bộ."),
    );

    const tokenGuide = info(
      "lấy token-id",
      h("b", {}, "Token đăng nhập (token-id)"),
      h("p", { class: "mz-tip-note" }, "Thường không cần: tra từ và chữ Hán chạy không cần đăng nhập. Token chỉ được gửi khi bật “Gửi token đăng nhập” ở mục Endpoint & header."),
      h(
        "ol",
        {},
        h("li", {}, h("b", {}, "Tự động: "), "đăng nhập mazii.net trên Chrome này — hub tự đọc cookie, dòng ", h("b", {}, "Đăng nhập"), " sẽ báo “Đã đăng nhập”."),
        h(
          "li",
          {},
          h("b", {}, "Nhập tay: "),
          "mở mazii.net (đã đăng nhập) → F12 → tab ",
          h("b", {}, "Application"),
          " → ",
          h("b", {}, "Storage › Cookies › https://mazii.net"),
          " → dòng ",
          h("code", {}, "token-id"),
          " → copy cột ",
          h("b", {}, "Value"),
          " → dán vào ô bên phải.",
        ),
      ),
      h("p", { class: "mz-tip-note" }, "Token có hạn dùng; đăng xuất / hết hạn thì lấy lại. Chỉ lưu trên máy này, không đồng bộ."),
    );

    // ---- endpoint editor ----
    const endpointBox = h("div");
    function renderEndpoint() {
      const headersArea = h("textarea", {
        spellcheck: false,
        dataset: { field: "headers" },
        onchange: (e) => {
          let obj;
          try {
            obj = JSON.parse(e.target.value || "{}");
            if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error();
          } catch {
            headersErr.textContent = "JSON không hợp lệ — ví dụ: {\"Content-Type\": \"application/json\"}";
            return;
          }
          headersErr.textContent = "";
          save({ headers: obj });
        },
      });
      headersArea.value = JSON.stringify(s.headers ?? {}, null, 1);
      const headersErr = h("p", { class: "hint mz-out bad" });
      const text = (key, hint) =>
        ui.row(key, hint, ui.text(s[key], (v) => save({ [key]: v.trim() }), { class: "mz-wide", spellcheck: false, dataset: { field: key } }));
      endpointBox.replaceChildren(
        text("baseUrl", "Gốc API, ví dụ https://mazii.net"),
        text("wordPath", "Đường dẫn tra từ (POST {dict, query, page})."),
        text("kanjiPath", "Đường dẫn tra chữ Hán."),
        text("webUrl", "Link “Mở trên Mazii”; {dict} và {word} được thay."),
        ui.row("headers", "Header tĩnh gửi kèm (JSON).", h("div", {}, headersArea, headersErr)),
        text("secretHeader", "Tên header bí mật (giá trị nhập ở thẻ “Kết nối”)."),
        text("cookieName", "Cookie đăng nhập trên Base URL."),
        ui.row("Gửi token đăng nhập", "Tra từ / chữ Hán không cần đăng nhập; chỉ bật nếu Mazii đổi yêu cầu.", ui.switch(s.sendAuth, (v) => save({ sendAuth: v }))),
        text("authHeader", "Tên header chứa token khi bật ở trên."),
      );
    }
    renderEndpoint();
    const resetBtn = h(
      "button",
      {
        class: "btn",
        onclick: async () => {
          const patch = {};
          for (const k of ENDPOINT_KEYS) patch[k] = meta.defaults[k];
          await save(patch);
          await api.call("clearCache").catch(() => {});
          renderEndpoint();
        },
      },
      "Khôi phục mặc định",
    );

    // ---- connection / login ----
    const authOut = h("span", { class: "mz-out", dataset: { out: "auth" } });
    async function refreshAuth() {
      try {
        const a = await api.call("authStatus");
        const login =
          a.source === "cookie"
            ? "Đã đăng nhập mazii.net (đọc cookie)."
            : a.source === "manual"
              ? "Dùng token nhập tay (không thấy cookie mazii.net)."
              : "Chưa đăng nhập: không thấy cookie mazii.net, chưa nhập token.";
        authOut.textContent = `${login}${a.secretSet ? "" : "\nChưa nhập giá trị header bí mật — tra từ sẽ lỗi."}`;
        authOut.className = `mz-out ${a.secretSet ? "ok" : "bad"}`;
      } catch (e) {
        authOut.textContent = `Lỗi: ${e.message}`;
        authOut.className = "mz-out bad";
      }
    }
    const secretIn = secretInput("secret", "dán giá trị header (bắt buộc)");
    const tokenIn = secretInput("token", "token-id (khi không đọc được cookie)");

    const healthOut = h("span", { class: "mz-out", dataset: { out: "health" } });
    const healthBtn = h(
      "button",
      {
        class: "btn primary",
        onclick: async () => {
          healthBtn.disabled = true;
          healthOut.className = "mz-out";
          healthOut.textContent = "Đang kiểm tra…";
          try {
            const r = await api.call("health");
            healthOut.className = `mz-out ${r.ok ? "ok" : "bad"}`;
            healthOut.textContent = r.ok ? `Kết nối tốt (${r.ms} ms): ${r.sample}` : `Lỗi: ${r.error}`;
          } catch (e) {
            healthOut.className = "mz-out bad";
            healthOut.textContent = `Lỗi: ${e.message}`;
          } finally {
            healthBtn.disabled = false;
            refreshAuth();
          }
        },
      },
      "Kiểm tra kết nối",
    );

    root.append(
      ui.card(
        "Mazii",
        ui.row("Bật", "Thêm mục Mazii vào popup tra từ (tiếng Nhật).", ui.switch(s.enabled, (v) => save({ enabled: v }))),
        ui.row(
          "Từ điển",
          null,
          ui.select(s.dict, [["javi", "Nhật → Việt (javi)"], ["jaen", "Nhật → Anh (jaen)"]], async (v) => {
            await save({ dict: v });
          }),
        ),
        ui.row("Số mục từ tối đa", "Số kết quả hiện trong popup.", num("maxWords", 1, 5)),
        ui.row("Số nghĩa mỗi mục", null, num("maxMeanings", 1, 8)),
        ui.row("Số ví dụ mỗi nghĩa", null, num("maxExamples", 0, 2)),
        ui.row("Hiện chữ Hán", "Âm Hán Việt, On/Kun và nghĩa từng chữ Hán trong từ.", ui.switch(s.showKanji, (v) => save({ showKanji: v }))),
      ),
      ui.card(
        "Kết nối",
        ui.row(
          labelWithInfo("Header bí mật", secretGuide),
          "Giá trị header x-no-encryption mà web Mazii dùng (thiếu thì API trả dữ liệu mã hoá). Lưu trên máy này, không đồng bộ.",
          h("div", { class: "mz-inline" }, secretIn, clearSecret("secret", secretIn)),
        ),
        ui.row("Đăng nhập", "Tự đọc cookie khi bạn đã đăng nhập mazii.net trong Chrome.", authOut),
        ui.row(labelWithInfo("Token nhập tay", tokenGuide), "Chỉ dùng khi không đọc được cookie. Lưu trên máy này, không đồng bộ.", h("div", { class: "mz-inline" }, tokenIn, clearSecret("token", tokenIn))),
        h("div", { class: "mz-actions" }, healthBtn, healthOut),
      ),
      ui.card("Endpoint & header", h("p", { class: "hint" }, "API web không chính thức của Mazii — nếu Mazii đổi API, sửa ở đây thay vì chờ bản mới."), endpointBox, h("div", { class: "mz-actions" }, resetBtn)),
    );
    refreshAuth();
  },
};
