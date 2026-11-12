// Tab "Lưu trữ & đồng bộ": profile, sync channels, data on this device, export / import.
const CSS = `
.st-bar { height: 6px; border-radius: 3px; background: var(--line); overflow: hidden; margin-top: 6px; width: 220px; max-width: 100%; }
.st-bar i { display: block; height: 100%; background: var(--accent); }
.st-acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; justify-content: flex-end; }
.st-err { color: var(--accent); }
.st-form { display: grid; grid-template-columns: max-content 1fr; gap: 8px 12px; align-items: center; padding-top: 10px; }
.st-form input, .st-form select { width: 100%; }
.st-checks { display: flex; flex-wrap: wrap; gap: 6px 16px; padding: 8px 0; }
.st-checks label { display: inline-flex; gap: 6px; align-items: center; font-size: 14px; }
.st-table { width: 100%; border-collapse: collapse; font-size: 14px; margin: 8px 0; }
.st-table th, .st-table td { text-align: right; padding: 4px 6px; border-bottom: 1px solid var(--line); }
.st-table th:first-child, .st-table td:first-child { text-align: left; }
`;

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
const when = (t) => (t ? new Date(t).toLocaleString("vi-VN") : "chưa");

export default {
  title: "Lưu trữ",
  async render(el, api) {
    const { h, ui } = api;
    const channelsBox = h("div");
    const statsBox = h("div");
    const transferBox = h("div");
    let shownNames = "";
    const msg = (text, err) => h("p", { class: `hint${err ? " st-err" : ""}`, dataset: { store: "msg" } }, text);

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

    // ---------- profile + channels ----------
    async function drawChannels() {
      const info = await api.call("info");
      const out = h("div", { dataset: { store: "out" } });
      const rows = info.channels.map((ch) => {
        const prov = info.providers.find((p) => p.type === ch.type);
        const status = ch.lastError
          ? h("span", { class: "st-err" }, `Lỗi: ${ch.lastError}`)
          : `Lần cuối: ${when(ch.lastSync)}${ch.lastResult ? ` · nhận ${ch.lastResult.pulled}, gửi ${ch.lastResult.pushed}` : ""}`;
        const u = ch.usage;
        const quota = u
          ? h(
              "div",
              { dataset: { store: "quota" } },
              h("span", { class: "hint" }, `Dùng ${kb(u.ours)} · còn ${kb(u.free)} (cài đặt module chiếm ${kb(u.others)}, chừa ${kb(u.reserve)}) · ${u.ourItems}/${u.maxItems} mục`),
              h("div", { class: "st-bar" }, h("i", { style: { width: `${Math.min(100, (100 * u.ours) / Math.max(1, u.ours + u.free))}%` } })),
            )
          : null;
        return ui.row(
          h("span", {}, ch.name, h("span", { class: "hint" }, ` — ${prov?.label ?? ch.type}`)),
          h("span", { dataset: { store: `status-${ch.id}` } }, status, quota),
          h(
            "div",
            { class: "st-acts" },
            h("button", { class: "btn", onclick: (e) => run(e.target, out, () => api.call("testChannel", { id: ch.id })) }, "Kiểm tra"),
            h("button", { class: "btn", dataset: { store: `sync-${ch.id}` }, onclick: (e) => run(e.target, out, async () => (await api.call("syncNow", { id: ch.id }), drawChannels(), "")) }, "Đồng bộ"),
            h(
              "button",
              {
                class: "btn",
                onclick: (e) => {
                  if (confirm(`Gỡ kênh "${ch.name}"? Dữ liệu trên máy này vẫn giữ nguyên.`)) run(e.target, out, async () => (await api.call("removeChannel", { id: ch.id }), drawChannels(), ""));
                },
              },
              "Gỡ",
            ),
            h("input", {
              class: "switch",
              type: "checkbox",
              checked: ch.enabled,
              "aria-label": `Bật kênh ${ch.name}`,
              onchange: async (e) => (await api.call("saveChannel", { channel: { id: ch.id, type: ch.type, enabled: e.target.checked } }), drawChannels()),
            }),
          ),
        );
      });

      channelsBox.replaceChildren(
        ui.card(
          "Profile",
          ui.row(
            "Tên profile",
            "Mỗi profile có kho dữ liệu và danh sách kênh đồng bộ riêng. Danh sách kênh đi theo tài khoản Chrome; token chỉ nằm trên máy này.",
            ui.text(info.profile.name, (v) => api.call("saveProfile", { name: v }), { "aria-label": "Tên profile" }),
          ),
        ),
        ui.card(
          "Kênh đồng bộ",
          h("p", { class: "hint" }, "Dữ liệu gốc nằm trên máy này (IndexedDB); mỗi kênh là một bản sao. Bản ghi mới hơn thắng (theo thời điểm sửa)."),
          ...rows,
          info.channels.length ? null : h("p", { class: "hint" }, "Chưa có kênh nào — dữ liệu chỉ ở máy này."),
          ui.row(
            "Tự đồng bộ",
            "Vài giây sau khi có thay đổi, khi máy khác gửi lên, và định kỳ.",
            h(
              "div",
              { class: "st-acts" },
              ui.select(String(info.syncEvery), [["5", "5 phút"], ["15", "15 phút"], ["30", "30 phút"], ["60", "1 giờ"]], (v) => api.call("setSync", { syncEvery: Number(v) })),
              ui.switch(info.autoSync, (v) => api.call("setSync", { autoSync: v })),
            ),
          ),
          h(
            "div",
            { class: "row" },
            out,
            h("button", { class: "btn primary", dataset: { store: "sync-all" }, onclick: (e) => run(e.target, out, async () => (await api.call("syncNow", {}), drawChannels(), "")) }, "Đồng bộ ngay"),
          ),
          addForm(info),
        ),
      );
    }

    function addForm(info) {
      const typeSel = h("select", { "aria-label": "Loại kênh" }, ...info.providers.map((p) => h("option", { value: p.type }, p.label)));
      const fields = h("div", { class: "st-form" });
      const res = h("div");
      let inputs = {};
      const drawFields = () => {
        const p = info.providers.find((x) => x.type === typeSel.value);
        inputs = { name: h("input", { type: "text", value: p.label }) };
        fields.replaceChildren(
          h("span", { class: "hint" }, p.description ?? ""),
          h("span"),
          h("label", {}, "Tên"),
          inputs.name,
          ...p.configSchema.flatMap((f) => {
            inputs[f.key] = h("input", { type: f.type === "secret" ? "password" : f.type === "url" ? "url" : "text", placeholder: f.placeholder ?? "", dataset: { field: f.key } });
            return [h("label", {}, f.label), inputs[f.key]];
          }),
        );
      };
      typeSel.onchange = drawFields;
      drawFields();
      return h(
        "details",
        { class: "st-add" },
        h("summary", {}, "Thêm kênh…"),
        h("div", { class: "st-form" }, h("label", {}, "Loại"), typeSel),
        fields,
        h(
          "div",
          { class: "row" },
          res,
          h(
            "button",
            {
              class: "btn",
              onclick: (e) =>
                run(e.target, res, async () => {
                  const p = info.providers.find((x) => x.type === typeSel.value);
                  const config = {};
                  const secret = {};
                  for (const f of p.configSchema) (f.type === "secret" ? secret : config)[f.key] = inputs[f.key].value.trim();
                  await api.call("saveChannel", { channel: { type: p.type, name: inputs.name.value.trim() || p.label, enabled: true, config }, secret });
                  await drawChannels();
                  return "";
                }),
            },
            "Thêm kênh",
          ),
        ),
      );
    }

    // ---------- data on this device ----------
    async function drawStats() {
      const stats = await api.call("collections");
      const out = h("div");
      const names = Object.keys(stats).sort();
      statsBox.replaceChildren(
        ui.card(
          "Dữ liệu trên máy này",
          ...names.map((c) => {
            const s = stats[c];
            return ui.row(c, `${s.total - s.deleted} mục · ${s.deleted} đã xoá · ${s.excluded} chỉ trên máy · ${kb(s.bytes ?? 0)}`, h("span", { dataset: { store: `count-${c}` } }, String(s.total - s.deleted)));
          }),
          names.length ? null : h("p", { class: "hint" }, "Chưa có dữ liệu."),
          ui.row(
            "Dọn bản ghi đã xoá",
            "Bản ghi xoá được giữ lại (tombstone) để việc xoá đồng bộ sang máy khác. Dọn những cái đã quá 30 ngày.",
            h("div", { class: "st-acts" }, out, h("button", { class: "btn", onclick: (e) => run(e.target, out, async () => `Đã dọn ${await api.call("purgeTombstones", { days: 30 })} bản ghi.`) }, "Dọn")),
          ),
        ),
      );
      // export checkboxes follow the collection list, unless an import preview is open
      if (names.join() !== shownNames && !transferBox.querySelector('[data-store="preview"]')?.childElementCount) {
        shownNames = names.join();
        transferBox.replaceChildren(transferCard(names));
      }
    }

    // ---------- export / import ----------
    function transferCard(names) {
      const checks = Object.fromEntries(names.map((c) => [c, h("input", { type: "checkbox", checked: true, dataset: { col: c } })]));
      const withSettings = h("input", { type: "checkbox", dataset: { store: "export-settings" } });
      const out = h("div");
      const exportBtn = h(
        "button",
        {
          class: "btn primary",
          dataset: { store: "export" },
          onclick: (e) =>
            run(e.target, out, async () => {
              const collections = names.filter((c) => checks[c].checked);
              const doc = await api.call("exportData", { collections, settings: withSettings.checked });
              const blob = new Blob([JSON.stringify(doc, null, 1)], { type: "application/json" });
              const a = h("a", { href: URL.createObjectURL(blob), download: `lens-hub-${new Date().toISOString().slice(0, 10)}.json` });
              document.body.append(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(a.href), 10000);
              return `Đã xuất ${doc.records.length} bản ghi.`;
            }),
        },
        "Tải file JSON",
      );

      const file = h("input", { type: "file", accept: ".json,application/json", dataset: { store: "import-file" } });
      const previewBox = h("div", { dataset: { store: "preview" } });
      file.onchange = async () => {
        previewBox.replaceChildren();
        const f = file.files?.[0];
        if (!f) return;
        try {
          const data = JSON.parse(await f.text());
          const pv = await api.call("importPreview", { data });
          previewBox.replaceChildren(importPanel(data, pv));
        } catch (e) {
          previewBox.replaceChildren(msg(`Không đọc được file: ${e.message}`, true));
        }
      };

      return ui.card(
        "Export / import",
        h("p", { class: "hint" }, "File JSON: mọi bản ghi của các collection đã chọn (không gồm token / bí mật)."),
        h("div", { class: "st-checks" }, ...names.map((c) => h("label", {}, checks[c], c)), h("label", {}, withSettings, "kèm cài đặt module")),
        h("div", { class: "row" }, out, exportBtn),
        h("h3", {}, "Nhập từ file"),
        file,
        previewBox,
      );
    }

    function importPanel(data, pv) {
      const cols = Object.keys(pv.collections).sort();
      const checks = Object.fromEntries(cols.map((c) => [c, h("input", { type: "checkbox", checked: true, dataset: { col: c } })]));
      const mode = h(
        "select",
        { dataset: { store: "import-mode" }, "aria-label": "Cách nhập" },
        h("option", { value: "merge" }, "Gộp — bản mới hơn thắng"),
        h("option", { value: "replace" }, "Thay thế — collection đã chọn = đúng như file"),
      );
      const withSettings = pv.settings.length ? h("input", { type: "checkbox", dataset: { store: "import-settings" } }) : null;
      const out = h("div", { dataset: { store: "import-out" } });
      return h(
        "div",
        {},
        h("p", { class: "hint" }, `File xuất lúc ${pv.exportedAt ? when(pv.exportedAt) : "?"}${pv.profile?.name ? ` từ profile "${pv.profile.name}"` : ""}.`),
        h(
          "table",
          { class: "st-table" },
          h("tr", {}, h("th", {}, "Collection"), h("th", {}, "Trong file"), h("th", {}, "Mới"), h("th", {}, "Cập nhật"), h("th", {}, "Giữ bản máy"), h("th", {}, "Trên máy")),
          ...cols.map((c) => {
            const s = pv.collections[c];
            return h("tr", {}, h("td", {}, h("label", {}, checks[c], " ", c)), h("td", {}, s.total), h("td", {}, s.add), h("td", {}, s.update), h("td", {}, s.keep), h("td", {}, s.localTotal));
          }),
        ),
        withSettings ? h("label", { class: "hint" }, withSettings, ` khôi phục cài đặt module (${pv.settings.join(", ")})`) : null,
        h(
          "div",
          { class: "row" },
          mode,
          h(
            "button",
            {
              class: "btn primary",
              dataset: { store: "import" },
              onclick: (e) =>
                run(e.target, out, async () => {
                  const collections = cols.filter((c) => checks[c].checked);
                  if (mode.value === "replace" && !confirm("Thay thế: bản ghi trên máy không có trong file sẽ bị xoá (cả trên các kênh đồng bộ). Tiếp tục?")) return "";
                  const r = await api.call("importData", { data, mode: mode.value, collections, settings: !!withSettings?.checked });
                  await drawStats();
                  return r.mode === "replace"
                    ? `Đã thay thế: ghi ${r.written}, xoá ${r.removed}${r.settings ? `, khôi phục cài đặt ${r.settings} module` : ""}.`
                    : `Đã gộp: áp dụng ${r.applied}, bỏ qua ${r.skipped}${r.settings ? `, khôi phục cài đặt ${r.settings} module` : ""}.`;
                }),
            },
            "Nhập",
          ),
        ),
        out,
      );
    }

    el.append(h("style", {}, CSS), channelsBox, statsBox, transferBox);
    await Promise.all([drawChannels(), drawStats()]);

    // live refresh of counts (other tabs, sync)
    let t = 0;
    api.onEvent?.("store:changed", () => {
      clearTimeout(t);
      t = setTimeout(drawStats, 400);
    });
  },
};
