// Options tab "Xuất ghi chú": SilverBullet target, what to export, when, export now + last result.
const CSS = `
.nt-acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; justify-content: flex-end; }
.nt-err { color: var(--accent); }
.nt-form { display: grid; grid-template-columns: max-content 1fr; gap: 8px 12px; align-items: center; padding: 10px 0; }
.nt-form input[type=text], .nt-form input[type=url], .nt-form input[type=password] { width: 100%; }
.nt-list { margin: 6px 0 0; padding-left: 18px; font-size: 13px; }
.nt-list li { margin: 2px 0; }
.nt-list code { font-size: 12px; }
.nt-status { font-size: 14px; }
`;

const when = (t) => (t ? new Date(t).toLocaleString("vi-VN") : "chưa");
const REASON_LABEL = { manual: "bấm tay", auto: "tự động sau thay đổi", periodic: "định kỳ" };

export default {
  title: "Xuất ghi chú",
  group: "data",
  order: 20,
  async render(el, api) {
    const { h, ui } = api;
    const s = await api.getSettings();
    const st0 = await api.call("status").catch(() => ({}));
    const msg = (text, err) => h("p", { class: `hint${err ? " nt-err" : ""}` }, text);

    async function run(btn, out, fn) {
      btn.disabled = true;
      try {
        const r = await fn();
        if (out && typeof r === "string") out.replaceChildren(msg(r));
      } catch (e) {
        out?.replaceChildren(msg(e.message, true));
      } finally {
        btn.disabled = false;
      }
    }

    // ---------- target ----------
    const testOut = h("div", { dataset: { notes: "test-out" } });
    const token = h("input", {
      type: "password",
      placeholder: st0.hasToken ? "đã lưu — nhập để thay" : "token (SB_AUTH_TOKEN)",
      autocomplete: "off",
      dataset: { notes: "token" },
      "aria-label": "Token",
      onchange: async (e) => {
        await api.setSecret({ token: e.target.value.trim() });
        e.target.value = "";
        e.target.placeholder = "đã lưu — nhập để thay";
      },
    });
    const clearToken = h("button", { class: "btn", onclick: async () => (await api.setSecret({ token: "" }), (token.placeholder = "token (SB_AUTH_TOKEN)")) }, "Xoá token");

    const target = ui.card(
      "SilverBullet",
      h("p", { class: "hint" }, "Xuất một chiều: highlight và sổ từ thành trang Markdown trong space SilverBullet của bạn. Sửa trên SilverBullet không quay về tiện ích."),
      ui.row("Địa chỉ", "Ví dụ https://notes.example.com (không kèm /.fs).", ui.text(s.baseUrl, (v) => api.save({ baseUrl: v.trim() }), { type: "url", placeholder: "https://…", dataset: { notes: "url" }, "aria-label": "Địa chỉ SilverBullet" })),
      ui.row(
        "Token",
        "Token API của máy chủ (SB_AUTH_TOKEN), gửi dạng Authorization: Bearer. Chỉ lưu trên máy này, không đồng bộ. Để trống = dùng phiên đăng nhập SilverBullet của trình duyệt (cookie).",
        h("div", { class: "nt-acts" }, token, clearToken),
      ),
      ui.row("Thư mục gốc", "Module chỉ ghi / xoá trang dưới thư mục này.", ui.text(s.root, (v) => api.save({ root: v.trim() || "LensHub" }), { dataset: { notes: "root" }, "aria-label": "Thư mục gốc" })),
      h(
        "details",
        {},
        h("summary", { class: "hint" }, "Nâng cao"),
        h(
          "div",
          { class: "nt-form" },
          h("label", {}, "Đường dẫn API file"),
          ui.text(s.fsPath, (v) => api.save({ fsPath: v.trim() || "/.fs" }), { dataset: { notes: "fspath" } }),
          h("label", {}, "Header thêm (JSON)"),
          ui.text(s.headers, (v) => api.save({ headers: v.trim() }), { placeholder: '{"CF-Access-Client-Id":"…"}', dataset: { notes: "headers" } }),
          h("label", {}, "Cho phép HTTP"),
          h("span", {}, ui.switch(s.allowHttp, (v) => api.save({ allowHttp: v })), h("span", { class: "hint" }, " gửi token qua http:// không mã hoá (localhost luôn được phép)")),
        ),
      ),
      h(
        "div",
        { class: "row" },
        testOut,
        h(
          "button",
          {
            class: "btn",
            dataset: { notes: "test" },
            onclick: (e) =>
              run(e.target, testOut, async () => {
                const r = await api.call("test");
                return `Kết nối được (${r.ms} ms): ${r.pages} trang trong space, ${r.ours} trang dưới ${r.root}/.`;
              }),
          },
          "Kiểm tra kết nối",
        ),
      ),
    );

    // ---------- what / when ----------
    const what = ui.card(
      "Nội dung xuất",
      ui.row("Highlight", "Mỗi trang web một trang: <gốc>/Highlights/<site>/<tiêu đề>, kèm mục lục theo site.", ui.switch(s.highlights, (v) => api.save({ highlights: v }))),
      ui.row("Sổ từ", "Bảng theo trạng thái, theo thẻ, theo quy tắc: <gốc>/Sổ từ/…", ui.switch(s.vocab, (v) => api.save({ vocab: v }))),
      ui.row("Tiền tố thẻ", "Thẻ của bạn thành hashtag SilverBullet; thêm tiền tố để tách khỏi thẻ sẵn có (vd lh/).", ui.text(s.tagPrefix, (v) => api.save({ tagPrefix: v.trim() }), { placeholder: "(không)", dataset: { notes: "prefix" } })),
      ui.row("Xoá trang mồ côi", "Dữ liệu gốc đã xoá → xoá trang tương ứng, chỉ khi trang chưa bị sửa trên SilverBullet.", ui.switch(s.deleteOrphans, (v) => api.save({ deleteOrphans: v }))),
    );
    const timing = ui.card(
      "Khi nào xuất",
      ui.row(
        "Sau khi dữ liệu thay đổi",
        "Chờ dữ liệu yên một lúc rồi xuất các trang có thay đổi (cần một tab web đang mở).",
        h(
          "div",
          { class: "nt-acts" },
          ui.select(String(s.debounceSec), [["10", "10 giây"], ["20", "20 giây"], ["60", "1 phút"], ["300", "5 phút"]], (v) => api.save({ debounceSec: Number(v) })),
          ui.switch(s.autoExport, (v) => api.save({ autoExport: v })),
        ),
      ),
      ui.row(
        "Định kỳ",
        "Chỉ những trang có thay đổi mới được ghi.",
        ui.select(String(s.periodic), [["0", "Tắt"], ["15", "15 phút"], ["30", "30 phút"], ["60", "1 giờ"], ["180", "3 giờ"], ["1440", "1 ngày"]], (v) => api.save({ periodic: Number(v) })),
      ),
    );

    // ---------- export now + last result ----------
    const statusBox = h("div", { class: "nt-status", dataset: { notes: "status" } });
    const runOut = h("div", { dataset: { notes: "run-out" } });
    const doExport = (btn, opts) => run(btn, runOut, async () => (await api.call("exportNow", opts), ""));

    function list(title, entries, fmt) {
      if (!entries?.length) return null;
      return h("div", {}, h("span", { class: "hint" }, title), h("ul", { class: "nt-list" }, ...entries.map(fmt)));
    }

    function drawStatus(st) {
      const r = st?.last;
      if (st?.running) {
        statusBox.replaceChildren(msg("Đang xuất…"));
        return;
      }
      if (!r) {
        statusBox.replaceChildren(msg(st?.configured ? "Chưa xuất lần nào." : "Nhập địa chỉ SilverBullet rồi bấm “Kiểm tra kết nối”."));
        return;
      }
      const head = h("p", { dataset: { notes: "last" } }, `Lần cuối: ${when(r.at)} (${REASON_LABEL[r.reason] ?? r.reason})${r.target ? ` → ${r.target}` : ""}`);
      if (r.error) {
        statusBox.replaceChildren(head, h("p", { class: "nt-err", dataset: { notes: "error" } }, `Lỗi: ${r.error}`));
        return;
      }
      const c = r.counts;
      statusBox.replaceChildren(
        head,
        h(
          "p",
          { dataset: { notes: "counts" } },
          `${c.pages} trang · ghi ${c.written} (mới ${c.created}) · không đổi ${c.unchanged} · xoá ${c.deleted} · xung đột ${c.conflicts} · giữ lại ${c.kept} · lỗi ${c.errors} · ${r.ms} ms`,
        ),
        list("Xung đột — không ghi đè:", r.conflicts, (x) =>
          h(
            "li",
            { dataset: { conflict: x.path } },
            h("code", {}, x.path),
            ` — ${x.message}. `,
            x.reason === "foreign"
              ? h("span", { class: "hint" }, "Đổi tên / chuyển trang đó đi rồi xuất lại.")
              : h(
                  "button",
                  {
                    class: "btn",
                    dataset: { notes: "force" },
                    title: "Ghi lại phần của Lens Hub; nội dung bạn viết bên ngoài hai dấu lens-hub vẫn được giữ.",
                    onclick: (e) => {
                      if (confirm(`Ghi đè phần Lens Hub của trang "${x.path}"? Thay đổi bạn đã sửa trong phần đó sẽ mất.`)) doExport(e.target, { force: [x.path] });
                    },
                  },
                  "Ghi đè",
                ),
          ),
        ),
        list("Giữ lại (dữ liệu gốc đã xoá):", r.kept, (x) => h("li", {}, h("code", {}, x.path), ` — ${x.message}`)),
        list("Lỗi:", r.errors, (x) => h("li", { class: "nt-err" }, h("code", {}, x.path), ` — ${x.message}`)),
        list("Đã ghi:", r.written?.slice(0, 10), (p) => h("li", {}, h("code", {}, p))),
        list("Đã xoá:", r.deleted, (p) => h("li", {}, h("code", {}, p))),
      );
    }

    const now = ui.card(
      "Xuất",
      statusBox,
      h(
        "div",
        { class: "row" },
        runOut,
        h(
          "div",
          { class: "nt-acts" },
          h(
            "button",
            {
              class: "btn",
              dataset: { notes: "export-full" },
              title: "Kiểm tra lại mọi trang (kể cả trang đã xoá trên SilverBullet) và tìm trang cũ dưới thư mục gốc.",
              onclick: (e) => doExport(e.target, { full: true }),
            },
            "Xuất lại toàn bộ",
          ),
          h("button", { class: "btn primary", dataset: { notes: "export" }, onclick: (e) => doExport(e.target, {}) }, "Xuất ngay"),
        ),
      ),
      h("p", { class: "hint" }, "Phím tắt (không có mặc định) đặt ở trang Phím tắt; nút “Xuất SB” có trong menu nổi."),
    );

    el.append(h("style", {}, CSS), target, what, timing, now);
    drawStatus(st0);
    api.onEvent?.("notes:status", async () => drawStatus(await api.call("status").catch(() => null)));
  },
};
