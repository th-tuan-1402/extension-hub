// Options shell: side menu of groups → pages (core pages + one per module that exports options + their extra pages).
// Module contract (docs/MODULES.md › Options): options.js exports default { title, group, order, render(el, api), pages?, sections? } or null.
import { OPTIONS } from "./registry.options.js";
import { META } from "./registry.meta.js";
import { getSettings, setSettings, getSecret, setSecret, isOptional } from "./settings.js";
import { call } from "./rpc.js";
import { h } from "./dom.js";
import { ui } from "../../../shared/src/options-ui.js";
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

export { ui }; // shared with satellite options pages: packages/shared/src/options-ui.js

// ---------- core pages: "Cách tra" (lookup), "Module", "Nút & menu nổi" ----------

async function renderLookup(el) {
  const api = apiFor("core");
  const s = await api.getSettings();
  el.append(
    ui.card(
      "Popup tra từ",
      ui.row("Bật popup tra từ", "Một popup duy nhất, gom kết quả của mọi nguồn (Mazii, dịch, IPA…).", ui.switch(s.lookupEnabled, (v) => api.save({ lookupEnabled: v }))),
      ui.row(
        "Rê chuột kèm phím",
        "Giữ phím này và rê chuột lên từ để tra.",
        ui.select(s.hoverKey, [["shift", "Shift"], ["alt", "Alt"], ["ctrl", "Ctrl"], ["none", "Không cần phím (dừng chuột)"]], (v) => api.save({ hoverKey: v })),
      ),
      ui.row("Bôi đen để tra", "Thả chuột sau khi bôi đen là tra.", ui.switch(s.selectLookup, (v) => api.save({ selectLookup: v }))),
      ui.row(
        "Phím kèm khi bôi đen",
        "Chỉ mở popup nếu giữ phím này lúc thả chuột. Ngoài ra có phím tắt “Tra từ vùng đang chọn” ở trang Phím tắt.",
        ui.select(s.selectKey ?? "none", [["none", "Không cần"], ["shift", "Shift"], ["alt", "Alt"], ["ctrl", "Ctrl"]], (v) => api.save({ selectKey: v })),
      ),
    ),
    await partsCard(),
  );
}

async function renderModules(el) {
  el.append(await moduleCard());
  const sats = await satellitesCard();
  if (sats) el.append(sats);
}

// ---------- satellite extensions (docs/adr/0001-satellite-extensions.md) ----------

/** Page of a module that runs as a satellite: its settings live in that extension's own page. */
async function renderSatellitePage(el, mod) {
  const line = h("p", { class: "hint", "data-sat-page": mod });
  let list = [];
  try {
    list = await call("core", "satellites");
  } catch {
    /* shown below as not installed */
  }
  const s = list.find((x) => x.mod === mod);
  const state = stateOf(s);
  line.textContent = `${SAT_STATE[state]}${s?.version ? ` · v${s.version}` : ""}`;
  el.append(
    ui.card(
      "Extension vệ tinh",
      h("p", { class: "hint" }, `Module này chạy trong extension riêng “${s?.name || s?.title || META[mod]?.title || mod}”. Cài đặt chi tiết nằm ở trang của extension đó; công tắc bật / tắt ở trên vẫn dùng được ở đây.`),
      line,
      h("div", { class: "row" }, h("span"), h("button", { class: "btn primary", type: "button", disabled: !s?.installed, dataset: { satOpen: mod }, onclick: () => call("core", "satelliteOptions", { mod }).catch((e) => flashSaved(e.message)) }, "Mở cài đặt")),
    ),
  );
}

const SAT_STATE = {
  open: "Đã kết nối",
  pending: "Đã cài, chưa ghép nối — mở cài đặt của nó và bấm “Chấp nhận”",
  absent: "Chưa cài",
  old: "Khác phiên bản giao thức — cần cập nhật",
};
const stateOf = (s) => (s?.paired ? "open" : s?.error === "protocol" ? "old" : s?.installed ? "pending" : "absent");
/** One row per satellite extension (a bundle may host several modules). */
async function satellitesCard() {
  const box = h("div", { "data-sats": "" });
  async function draw() {
    let list;
    try {
      list = await call("core", "satellites");
    } catch (e) {
      box.replaceChildren(h("p", { class: "hint" }, `Lỗi: ${e.message}`));
      return list;
    }
    const byExt = new Map();
    for (const s of list) if (s.installed || s.paired) (byExt.get(s.ext) ?? byExt.set(s.ext, []).get(s.ext)).push(s);
    box.replaceChildren(
      ...[...byExt.values()].map((rows) => {
        const s = rows[0];
        const mods = rows.map((r) => r.mod);
        const state = stateOf(s);
        const titles = mods.map((m) => META[m]?.title ?? m).join(", ");
        return ui.row(
          [h("img", { src: `satellites/${s.mod}.png`, width: 20, height: 20, alt: "", "data-sat-icon": s.mod, style: { verticalAlign: "-4px", marginRight: "6px" } }), (s.name || "").replace(/^Lens Hub · /, "") || titles],
          `${titles} — ${SAT_STATE[state]}${s.version ? ` · v${s.version}` : ""}`,
          h(
            "button",
            { class: "btn", type: "button", disabled: !s.installed, dataset: { satOptions: s.mod, satMods: mods.join(" "), satState: state }, onclick: () => call("core", "satelliteOptions", { mod: s.mod }).catch((e) => flashSaved(e.message)) },
            "Mở cài đặt",
          ),
        );
      }),
    );
    return list;
  }
  const list = await draw();
  if (!list?.some((s) => s.installed || s.paired)) return null; // no satellite installed: no card
  return ui.card(
    "Extension vệ tinh",
    h("p", { class: "hint" }, "Module tách thành extension riêng: cài khi cần, quyền riêng, cập nhật riêng. Cài xong, ghép nối một lần ở trang cài đặt của extension đó."),
    box,
    h("div", { class: "row" }, h("span"), h("button", { class: "btn", type: "button", "data-sats-refresh": "", onclick: draw }, "Kiểm tra lại")),
  );
}

async function renderFab(el) {
  const api = apiFor("core");
  const s = await api.getSettings();
  el.append(
    ui.card(
      "Nút nổi",
      ui.row("Hiện nút nổi", "Ẩn đi thì bấm nút Lens Hub trên thanh công cụ để mở menu.", ui.switch(s.showFab, (v) => api.save({ showFab: v }))),
      ui.row(
        "Kiểu nút",
        "Heo đội chong chóng tre ôm cục vàng: hít hít, đuôi ngoe nguẩy, vàng lấp lánh; rê chuột thì hít nhanh hơn. Máy bật “giảm chuyển động” thì heo đứng yên.",
        ui.select(s.fabStyle ?? "bare", [["bare", "Heo bay (không nền)"], ["dark", "Heo trong vòng tròn tối"]], (v) => api.save({ fabStyle: v })),
      ),
      ui.row("Vị trí", "Kéo nút trên trang để đổi chỗ.", h("button", { class: "btn", onclick: () => api.save({ fabPos: null }) }, "Về mặc định")),
    ),
    await menuCard(),
  );
}

// ---------- popup content parts (page "Cách tra"; same list as the chips in the popup) ----------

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

// ---------- floating menu layout (page "Nút & menu nổi") ----------

async function menuCard() {
  const api = apiFor("core");
  const box = h("div");
  // items of modules that are not here (a satellite not installed, a module that moved) are left out
  const catalog = ((await chrome.storage.local.get("core:menuCatalog"))["core:menuCatalog"] ?? []).filter((it) => it.module === "core" || META[it.module]);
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

// ---------- module switches: page "Module" + the switch in each module page's header ----------

const enabled = {}; // module id → on (filled at start-up)

async function setEnabled(id, on) {
  enabled[id] = on;
  await setSettings(id, { enabled: on });
  flashSaved();
  for (const el of document.querySelectorAll(`[data-module="${id}"], [data-enable="${id}"]`)) el.checked = on;
  document.getElementById(`tab-${id}`)?.classList.toggle("off", !on);
}

function enableSwitch(id, attr) {
  return h("input", {
    class: "switch",
    type: "checkbox",
    checked: enabled[id] !== false,
    dataset: { [attr]: id },
    "aria-label": `Bật module ${META[id]?.title ?? id}`,
    onchange: (e) => setEnabled(id, e.target.checked),
  });
}

/** Modules of the installed satellites (built-in modules are always on and not listed). */
async function moduleCard() {
  const rows = [];
  for (const m of Object.values(META)) {
    if (!isOptional(m.id)) continue;
    const page = pages.some((p) => p.id === m.id);
    rows.push(
      ui.row(
        h("span", {}, page ? h("a", { href: `#${m.id}` }, m.title) : m.title, m.description === "(not built)" ? h("span", { class: "hint" }, " (chưa build)") : null),
        m.description && m.description !== "(not built)" ? m.description : null,
        enableSwitch(m.id, "module"),
      ),
    );
  }
  return ui.card(
    "Module",
    h(
      "p",
      { class: "hint" },
      rows.length
        ? "Module của các extension vệ tinh đã cài: bật / tắt từng module — áp dụng ngay trên các tab đang mở. Công tắc ở đầu trang của mỗi module cũng là công tắc này. Module có sẵn trong Lens Hub luôn bật."
        : "Chưa cài extension vệ tinh nào. Module có sẵn trong Lens Hub luôn bật; module của extension vệ tinh hiện ở đây khi extension đó được cài.",
    ),
    ...rows,
  );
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

// ---------- pages, grouped in the side menu ----------
// A module's options export may declare { group, order, enableHint }, extra pages
// `pages: [{ id, title, group, order, render }]` and `sections: [{ page, slot?, render }]`
// (appended to another page, inside its [data-slot=<slot>] element when there is one).

const GROUPS = [
  ["lookup", "Tra từ"],
  ["page", "Trên trang"],
  ["learn", "Học"],
  ["data", "Dữ liệu"],
  ["general", "Chung"],
  ["other", "Khác"],
];
const ALIASES = { core: "lookup" }; // old tab "Chung"

const moduleApi = (id) => ({ ...apiFor(id), ui });
const groupOf = (g) => (GROUPS.some(([k]) => k === g) ? g : "other");
const pages = [
  { id: "lookup", title: "Cách tra", group: "lookup", order: 0, render: renderLookup },
  { id: "modules", title: "Module", group: "general", order: 10, render: renderModules },
  { id: "fab", title: "Nút & menu nổi", group: "general", order: 20, render: renderFab },
  { id: "shortcuts", title: "Phím tắt", group: "general", order: 30, render: renderShortcuts },
  { id: "about", title: "Giới thiệu", group: "general", order: 90, render: renderAbout },
];
const sections = [];
for (const [id, o] of Object.entries(OPTIONS)) {
  if (!o) continue;
  const render = o.satellite ? (el) => renderSatellitePage(el, id) : (el) => o.render(el, moduleApi(id));
  pages.push({ id, module: id, title: o.title ?? META[id].title, group: groupOf(o.group), order: o.order ?? 100, enableHint: o.enableHint, render });
  for (const p of o.pages ?? []) pages.push({ id: p.id, title: p.title, group: groupOf(p.group ?? o.group), order: p.order ?? 100, render: (el) => p.render(el, moduleApi(id)) });
  for (const s of o.sections ?? []) sections.push({ ...s, owner: id });
}
const gi = (g) => GROUPS.findIndex(([k]) => k === g);
pages.sort((a, b) => gi(a.group) - gi(b.group) || a.order - b.order);

const rendering = new Map(); // page id → promise of its first render
function ensure(p) {
  if (!rendering.has(p.id)) rendering.set(p.id, renderPage(p));
  return rendering.get(p.id);
}
async function renderPage(p) {
  const panel = $(`panel-${p.id}`);
  const body = h("div", { class: "page-body" });
  panel.append(h("div", { class: "page-head" }, h("h2", { class: "page-title" }, p.title), p.module && isOptional(p.module) ? enableSwitch(p.module, "enable") : null));
  if (p.enableHint) panel.append(h("p", { class: "hint page-hint" }, p.enableHint));
  panel.append(body);
  try {
    await p.render(body);
    for (const s of sections.filter((x) => x.page === p.id)) await s.render((s.slot && body.querySelector(`[data-slot="${s.slot}"]`)) || body, moduleApi(s.owner));
  } catch (e) {
    body.append(h("p", { class: "hint" }, `Lỗi: ${e.message}`));
  }
}

function currentPage() {
  const want = location.hash.slice(1);
  return pages.find((p) => p.id === (ALIASES[want] ?? want)) ?? pages[0];
}

async function show() {
  if ($("q").value) {
    $("q").value = "";
    await search("");
    return;
  }
  const current = currentPage();
  for (const p of pages) {
    const a = $(`tab-${p.id}`);
    if (p === current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
    $(`panel-${p.id}`).hidden = p !== current;
  }
  $("navsel").value = current.id;
  document.title = `Lens Hub – ${current.title}`;
  await ensure(current);
}

// ---------- search: every page is rendered, then only the matching rows / cards stay visible ----------

const norm = (s) => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").replace(/[đĐ]/g, "d").toLowerCase();
let searchSeq = 0;
async function search(raw) {
  const q = norm(raw.trim());
  const seq = ++searchSeq;
  for (const el of document.querySelectorAll(".s-hide, .s-hit")) el.classList.remove("s-hide", "s-hit");
  document.body.classList.toggle("searching", !!q);
  $("noresult").hidden = true;
  if (!q) return show();
  await Promise.all(pages.map(ensure));
  if (seq !== searchSeq) return;
  let total = 0;
  for (const p of pages) {
    const panel = $(`panel-${p.id}`);
    const pageHit = norm(p.title).includes(q);
    let hits = 0;
    for (const card of panel.querySelectorAll(".card")) {
      if (card.parentElement.closest(".card")) continue;
      const head = card.querySelector(":scope > h2, :scope > .card-head");
      const cardHit = pageHit || (head && norm(head.textContent).includes(q));
      let n = 0;
      for (const row of card.querySelectorAll(".row")) {
        const hit = cardHit || norm((row.querySelector(".row-text") ?? row).textContent).includes(q);
        row.classList.toggle("s-hide", !hit);
        if (hit && !cardHit) n++;
      }
      const visible = cardHit || n > 0;
      card.classList.toggle("s-hide", !visible);
      if (visible) hits += Math.max(n, 1);
    }
    panel.hidden = hits === 0;
    $(`tab-${p.id}`).classList.toggle("s-hit", hits > 0);
    total += hits;
  }
  $("noresult").hidden = total > 0;
}

// ---------- start ----------

/** A module of a satellite shows up here only while its extension is installed: its page, its row in "Module", its
 *  annotation layers, lookup parts, shortcuts and menu items (everything below reads META). */
async function pruneAbsentSatellites() {
  let list = await call("core", "satellites").catch(() => null);
  if (!Array.isArray(list)) {
    const reg = (await chrome.storage.local.get("core:satellites"))["core:satellites"] ?? {};
    list = Object.values(reg).flatMap((e) => (e?.mods ?? []).map((mod) => ({ mod, installed: e.installed, paired: e.paired })));
  }
  const present = new Set(list.filter((s) => s.installed || s.paired).map((s) => s.mod));
  for (const id of Object.keys(META)) if (META[id].satellite && !present.has(id)) delete META[id];
  for (let i = pages.length - 1; i >= 0; i--) if (pages[i].module && !META[pages[i].module]) pages.splice(i, 1);
  for (let i = sections.length - 1; i >= 0; i--) if (!META[sections[i].owner]) sections.splice(i, 1);
}

async function start() {
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  await pruneAbsentSatellites();
  // only satellite modules have a switch (built-in modules are always on)
  await Promise.all(Object.keys(META).filter((id) => isOptional(id)).map(async (id) => (enabled[id] = (await getSettings(id)).enabled !== false)));
  for (const [g, label] of GROUPS) {
    const list = pages.filter((p) => p.group === g);
    if (!list.length) continue;
    $("nav").append(h("div", { class: "nav-group" }, label));
    const og = h("optgroup", { label });
    for (const p of list) {
      $("nav").append(h("a", { id: `tab-${p.id}`, href: `#${p.id}`, class: p.module && enabled[p.module] === false ? "off" : null }, p.title));
      og.append(h("option", { value: p.id }, p.title));
      $("panels").append(h("section", { class: "panel", id: `panel-${p.id}`, "aria-labelledby": `tab-${p.id}`, hidden: true }));
    }
    $("navsel").append(og);
  }
  $("panels").append(h("p", { class: "hint noresult", id: "noresult", hidden: true }, "Không tìm thấy cài đặt nào."));
  $("navsel").addEventListener("change", (e) => (location.hash = e.target.value));
  let qTimer = 0;
  $("q").addEventListener("input", (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => search(e.target.value), 150);
  });
  $("q").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && e.target.value) {
      e.target.value = "";
      search("");
    }
  });
  addEventListener("hashchange", show);
  await show();
}
start();
