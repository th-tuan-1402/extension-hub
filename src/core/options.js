// Options shell: tab "Chung" (core) + one tab per module that exports options + "Giới thiệu".
// Module contract: options.js exports default { title, render(el, api) } or null.
import { OPTIONS } from "./registry.options.js";
import { META } from "./registry.meta.js";
import { getSettings, setSettings, getSecret, setSecret } from "./settings.js";
import { call } from "./rpc.js";
import { h } from "./dom.js";

const $ = (id) => document.getElementById(id);

let savedTimer = 0;
function flashSaved(text = "Đã lưu") {
  $("saved").textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($("saved").textContent = ""), 1500);
}

function apiFor(id) {
  return {
    id,
    getSettings: () => getSettings(id),
    save: async (patch) => {
      const s = await setSettings(id, patch);
      flashSaved();
      return s;
    },
    getSecret: () => getSecret(id),
    setSecret: async (patch) => {
      const s = await setSecret(id, patch);
      flashSaved();
      return s;
    },
    call: (method, payload) => call(id, method, payload),
    callModule: call,
    h,
  };
}

// ---------- reusable form rows (modules may use them through api.ui) ----------

export const ui = {
  card: (title, ...rows) => h("div", { class: "card" }, title ? h("h2", {}, title) : null, ...rows),
  row: (label, hint, control) =>
    h("div", { class: "row" }, h("div", { class: "row-text" }, h("span", { class: "label" }, label), hint ? h("p", { class: "hint" }, hint) : null), control),
  switch: (checked, onchange) => h("input", { class: "switch", type: "checkbox", checked, onchange: (e) => onchange(e.target.checked) }),
  select: (value, options, onchange) =>
    h("select", { onchange: (e) => onchange(e.target.value) }, ...options.map(([v, l]) => h("option", { value: v, selected: v === value }, l))),
  text: (value, onchange, attrs = {}) => h("input", { type: "text", value: value ?? "", onchange: (e) => onchange(e.target.value), ...attrs }),
};

// ---------- core tab ----------

async function renderCore(el) {
  const api = apiFor("core");
  const s = await api.getSettings();
  el.append(
    ui.card(
      "Tra từ",
      ui.row("Bật popup tra từ", "Một popup duy nhất, gom kết quả của mọi nguồn (Mazii, dịch, IPA…).", ui.switch(s.lookupEnabled, (v) => api.save({ lookupEnabled: v }))),
      ui.row(
        "Rê chuột kèm phím",
        "Giữ phím này và rê chuột lên từ để tra.",
        ui.select(s.hoverKey, [["shift", "Shift"], ["alt", "Alt"], ["ctrl", "Ctrl"], ["none", "Không cần phím (dừng chuột)"]], (v) => api.save({ hoverKey: v })),
      ),
      ui.row("Bôi đen để tra", "Thả chuột sau khi bôi đen là tra.", ui.switch(s.selectLookup, (v) => api.save({ selectLookup: v }))),
    ),
    ui.card(
      "Nút nổi",
      ui.row("Hiện nút nổi", "Ẩn đi thì bấm nút Lens Hub trên thanh công cụ để mở menu.", ui.switch(s.showFab, (v) => api.save({ showFab: v }))),
      ui.row("Vị trí", "Kéo nút trên trang để đổi chỗ.", h("button", { class: "btn", onclick: () => api.save({ fabPos: null }) }, "Về mặc định")),
    ),
  );
}

function renderAbout(el) {
  el.append(
    ui.card(
      "Lens Hub",
      h("p", {}, "Gom các công cụ đọc & học ngôn ngữ vào một extension: một nút nổi, một popup, một chỗ cài đặt."),
      h("h3", {}, "Module"),
      h("ul", {}, ...Object.values(META).filter((m) => m.id !== "core").map((m) => h("li", {}, h("b", {}, m.title), m.description ? ` — ${m.description}` : ""))),
      h("p", {}, h("a", { href: "THIRD_PARTY_NOTICES.md", target: "_blank" }, "Giấy phép & ghi nhận")),
    ),
  );
}

// ---------- tabs ----------

const tabs = [
  { id: "core", title: "Chung", render: renderCore },
  ...Object.entries(OPTIONS)
    .filter(([, o]) => o)
    .map(([id, o]) => ({ id, title: o.title ?? META[id].title, render: (el) => o.render(el, { ...apiFor(id), ui }) })),
  { id: "about", title: "Giới thiệu", render: renderAbout },
];

const rendered = new Set();
async function show() {
  const want = location.hash.slice(1);
  const current = tabs.find((t) => t.id === want) ?? tabs[0];
  for (const t of tabs) {
    $(`tab-${t.id}`).setAttribute("aria-selected", String(t === current));
    $(`panel-${t.id}`).hidden = t !== current;
  }
  if (!rendered.has(current.id)) {
    rendered.add(current.id);
    try {
      await current.render($(`panel-${current.id}`));
    } catch (e) {
      $(`panel-${current.id}`).append(h("p", { class: "hint" }, `Lỗi: ${e.message}`));
    }
  }
}

$("version").textContent = `v${chrome.runtime.getManifest().version}`;
for (const t of tabs) {
  $("tabs").append(h("a", { role: "tab", id: `tab-${t.id}`, href: `#${t.id}` }, t.title));
  $("panels").append(h("section", { class: "panel", id: `panel-${t.id}`, role: "tabpanel", hidden: true }));
}
addEventListener("hashchange", show);
show();
