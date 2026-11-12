// Options shell: tab "Chung" (core) + one tab per module that exports options + "Giới thiệu".
// Module contract: options.js exports default { title, render(el, api) } or null.
import { OPTIONS } from "./registry.options.js";
import { META } from "./registry.meta.js";
import { getSettings, setSettings, getSecret, setSecret } from "./settings.js";
import { call } from "./rpc.js";
import { h } from "./dom.js";
import { normalizeCombo, comboOf } from "./shortcuts.js";
import { defaultPlacement, placementOf, GROUP_FROM } from "./menu-layout.js";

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
    meta: META,
    onEvent: (type, fn) =>
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg?.hub === "event" && msg.type === type) fn(msg.payload);
        return false;
      }),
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
      ui.row(
        "Phím kèm khi bôi đen",
        "Chỉ mở popup nếu giữ phím này lúc thả chuột. Ngoài ra có phím tắt “Tra từ vùng đang chọn” trong tab Phím tắt.",
        ui.select(s.selectKey ?? "none", [["none", "Không cần"], ["shift", "Shift"], ["alt", "Alt"], ["ctrl", "Ctrl"]], (v) => api.save({ selectKey: v })),
      ),
    ),
    await partsCard(),
    await moduleCard(),
    ui.card(
      "Nút nổi",
      ui.row("Hiện nút nổi", "Ẩn đi thì bấm nút Lens Hub trên thanh công cụ để mở menu.", ui.switch(s.showFab, (v) => api.save({ showFab: v }))),
      ui.row("Vị trí", "Kéo nút trên trang để đổi chỗ.", h("button", { class: "btn", onclick: () => api.save({ fabPos: null }) }, "Về mặc định")),
    ),
    await menuCard(),
  );
}

// ---------- popup content parts (in tab "Chung"; same list as the chips in the popup) ----------

async function partsCard() {
  const api = apiFor("core");
  let hidden = new Set((await api.getSettings()).hiddenParts ?? []);
  const rows = [];
  for (const m of Object.values(META)) {
    if (!m.lookupParts?.length) continue;
    rows.push(
      ui.row(
        m.title,
        null,
        h(
          "div",
          { class: "parts-row" },
          ...m.lookupParts.map((p) => {
            const id = `${m.id}:${p.id}`;
            return h(
              "label",
              { class: "part-opt" },
              h("input", {
                type: "checkbox",
                checked: !hidden.has(id),
                dataset: { part: id },
                onchange: async (e) => {
                  e.target.checked ? hidden.delete(id) : hidden.add(id);
                  await api.save({ hiddenParts: [...hidden] });
                },
              }),
              p.label,
            );
          }),
        ),
      ),
    );
  }
  return ui.card("Nội dung trong popup", h("p", { class: "hint" }, "Bỏ chọn để ẩn. Cũng bật / tắt nhanh được bằng các chip ở đầu popup."), ...rows);
}

// ---------- floating menu layout (in tab "Chung") ----------

async function menuCard() {
  const api = apiFor("core");
  const box = h("div");
  const catalog = (await chrome.storage.local.get("core:menuCatalog"))["core:menuCatalog"] ?? [];
  async function draw() {
    const menu = (await api.getSettings()).menu ?? {};
    const count = {};
    for (const it of catalog) count[it.module] = (count[it.module] ?? 0) + 1;
    const byModule = {};
    for (const it of catalog) (byModule[it.module] ??= []).push(it);
    const label = { main: "Menu chính", group: "Gom theo module", hidden: "Ẩn" };
    box.replaceChildren(
      ...Object.entries(byModule).map(([mod, list]) =>
        h(
          "div",
          { class: "menu-mod" },
          h("h3", {}, META[mod]?.title ?? mod),
          ...list
            .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
            .map((it) => {
              const key = `${mod}:${it.id}`;
              const fixed = key === "core:options";
              const def = defaultPlacement(it, count);
              const cur = placementOf(it, menu, count);
              const select = h(
                "select",
                {
                  dataset: { menuItem: key },
                  disabled: fixed,
                  onchange: async (e) => {
                    const next = { ...menu };
                    if (e.target.value === def) delete next[key];
                    else next[key] = e.target.value;
                    await api.save({ menu: next });
                    draw();
                  },
                },
                ...(mod === "core" ? ["main", "hidden"] : ["main", "group", "hidden"]).map((v) =>
                  h("option", { value: v, selected: v === cur }, `${label[v]}${v === def ? " (mặc định)" : ""}`),
                ),
              );
              return ui.row(it.label, fixed ? "Luôn ở menu chính." : null, select);
            }),
        ),
      ),
    );
  }
  await draw();
  return ui.card(
    "Menu nổi",
    h("p", { class: "hint" }, `Chọn vị trí từng nút: ngay trên menu chính, gom vào nút của module (bấm vào sẽ mở một cung phía trên menu), hoặc ẩn. Mặc định: module có từ ${GROUP_FROM} nút trở lên được gom. Nút đã ở menu chính sẽ không lặp lại trong nhóm.`),
    catalog.length ? box : h("p", { class: "hint" }, "Mở một trang web bất kỳ một lần để danh sách nút hiện ở đây."),
    h("div", { class: "row" }, h("span"), h("button", { class: "btn", onclick: async () => (await api.save({ menu: {} }), draw()) }, "Về mặc định")),
  );
}

// ---------- module manager (in tab "Chung") ----------

async function moduleCard() {
  const rows = [];
  for (const m of Object.values(META)) {
    if (m.id === "core") continue;
    const s = await getSettings(m.id);
    const api = apiFor(m.id);
    rows.push(
      ui.row(
        h("span", {}, m.title, m.description === "(not built)" ? h("span", { class: "hint" }, " (chưa build)") : null),
        m.description && m.description !== "(not built)" ? m.description : null,
        h("input", {
          class: "switch",
          type: "checkbox",
          checked: s.enabled !== false,
          dataset: { module: m.id },
          "aria-label": `Bật module ${m.title}`,
          onchange: async (e) => {
            await api.save({ enabled: e.target.checked });
            const tab = document.getElementById(`tab-${m.id}`);
            if (tab) tab.classList.toggle("off", !e.target.checked);
          },
        }),
      ),
    );
  }
  return ui.card("Module", h("p", { class: "hint" }, "Bật / tắt từng module như trình quản lý extension — áp dụng ngay trên các tab đang mở."), ...rows);
}

// ---------- shortcuts tab ----------

async function renderShortcuts(el) {
  let core = await getSettings("core");
  const list = Object.values(META).flatMap((m) => (m.shortcuts ?? []).map((sc) => ({ ...sc, module: m, key: `${m.id}:${sc.id}` })));
  const body = h("div");

  function draw() {
    const overrides = core.shortcuts ?? {};
    const counts = {};
    for (const it of list) {
      const c = normalizeCombo(it.key in overrides ? overrides[it.key] : it.default);
      if (c) counts[c] = (counts[c] ?? 0) + 1;
    }
    const groups = {};
    for (const it of list) (groups[it.module.id] ??= []).push(it);
    body.replaceChildren(
      ...Object.values(groups).map((items) =>
        ui.card(
          items[0].module.title,
          ...items.map((it) => {
            const current = normalizeCombo(it.key in overrides ? overrides[it.key] : it.default);
            const clash = current && counts[current] > 1;
            const input = h("input", {
              type: "text",
              class: `combo${clash ? " clash" : ""}`,
              readonly: true,
              value: current || "",
              placeholder: "— tắt —",
              title: "Bấm vào rồi nhấn tổ hợp phím mới; Backspace để tắt",
              dataset: { shortcut: it.key },
              onkeydown: async (e) => {
                if (e.key === "Tab") return;
                e.preventDefault();
                if (e.key === "Escape") return input.blur();
                const combo = e.key === "Backspace" || e.key === "Delete" ? "" : comboOf(e);
                if (e.key !== "Backspace" && e.key !== "Delete" && !combo) return; // modifiers alone
                // needs a modifier (or F1–F12) so plain typing never triggers it
                if (combo && !combo.includes("+") && !/^F\d+$/.test(combo)) return;
                core = await setSettings("core", { shortcuts: { ...overrides, [it.key]: combo } });
                flashSaved();
                draw();
              },
            });
            const reset = h(
              "button",
              {
                class: "btn",
                disabled: !(it.key in overrides),
                onclick: async () => {
                  const next = { ...overrides };
                  delete next[it.key];
                  core = await setSettings("core", { shortcuts: next });
                  flashSaved();
                  draw();
                },
              },
              "Mặc định",
            );
            return ui.row(it.label, clash ? `Trùng phím với mục khác.${it.hint ? " " + it.hint : ""}` : (it.hint ?? `Mặc định: ${it.default || "không có"}`), h("div", { class: "combo-row" }, input, reset));
          }),
        ),
      ),
    );
  }
  draw();

  // Chrome-level commands (work even when the page has no focus; set in chrome://extensions/shortcuts)
  const cmds = (await chrome.commands.getAll()).filter((c) => c.name !== "_execute_action" || c.shortcut);
  el.append(
    h("div", { class: "card" }, h("h2", {}, "Phím tắt trong trang"), h("p", { class: "hint" }, "Bấm vào ô rồi nhấn tổ hợp phím mới (cần Ctrl / Alt / Shift kèm theo, hoặc F1–F12). Backspace để tắt. Hoạt động khi trang web đang được focus.")),
    body,
    ui.card(
      "Phím tắt của Chrome",
      h("p", { class: "hint" }, "Chạy cả khi trang chưa được focus. Chrome chỉ cho đổi trong trang quản lý phím tắt của trình duyệt."),
      ...cmds.map((c) => ui.row(c.description || c.name, null, h("code", {}, c.shortcut || "— chưa đặt —"))),
      h("div", { class: "row" }, h("span"), h("button", { class: "btn", onclick: () => chrome.tabs.create({ url: "chrome://extensions/shortcuts" }) }, "Mở trang phím tắt của Chrome")),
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
  { id: "shortcuts", title: "Phím tắt", render: renderShortcuts },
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
