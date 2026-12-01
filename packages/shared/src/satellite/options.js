// Satellite options page: pairing with Lens Hub, then one section per module of the bundle: its switch and its own
// options page (same `api` as in the hub's options page, docs/MODULES.md › Options). #<module id> scrolls to it.
import metas from "lh:bundle/meta";
import pages from "lh:bundle/options";
import { h } from "../dom.js";
import { ui } from "../options-ui.js";
import { call } from "../rpc.js";
import { INTERNAL } from "./runtime.js";

const $ = (id) => document.getElementById(id);

let savedTimer = 0;
function flashSaved(text = "Đã lưu") {
  $("saved").textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($("saved").textContent = ""), 1500);
}

function apiFor(meta) {
  const KEY = `m:${meta.id}`;
  const SECRET = `s:${meta.id}`;
  const getSettings = async () => ({ ...meta.defaults, ...(await chrome.storage.sync.get(KEY))[KEY] });
  async function setSettings(patch) {
    const next = { ...(await getSettings()), ...patch };
    const diff = {};
    for (const [k, v] of Object.entries(next)) if (JSON.stringify(v) !== JSON.stringify(meta.defaults?.[k])) diff[k] = v;
    await chrome.storage.sync.set({ [KEY]: diff });
    return next;
  }
  const getSecret = async () => (await chrome.storage.local.get(SECRET))[SECRET] ?? {};
  async function setSecret(patch) {
    const next = { ...(await getSecret()), ...patch };
    await chrome.storage.local.set({ [SECRET]: next });
    return next;
  }
  return {
    id: meta.id,
    getSettings,
    save: async (patch) => {
      const r = await setSettings(patch);
      flashSaved();
      return r;
    },
    getSecret,
    setSecret: async (patch) => {
      const r = await setSecret(patch);
      flashSaved();
      return r;
    },
    call: (method, payload) => call(meta.id, method, payload),
    callModule: call,
    meta: Object.fromEntries(metas.map((m) => [m.id, m])), // the modules of this bundle
    onEvent: (type, fn) =>
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg?.hub === "event" && msg.type === type) fn(msg.payload);
        return false;
      }),
    h,
    ui,
  };
}

const LINK = { none: "Chưa ghép nối (Lens Hub đầu tiên chào sẽ được ghép tự động)", open: "Đã kết nối", unreachable: "Đã ghép nối, Lens Hub không trả lời (chưa cài, đang tắt hoặc khác phiên bản)" };

async function pairingCard() {
  const line = h("p", { class: "hint", "data-sat": "link" });
  const actions = h("div", { class: "row", "data-sat": "actions" });
  async function draw(st) {
    st ??= await call(INTERNAL, "status");
    const state = st.link === "none" && st.auto === false ? "Chưa ghép nối (đã hủy: Lens Hub tiếp theo cần bạn chấp nhận)" : (LINK[st.link] ?? st.link);
    line.textContent = `${state}${st.hub ? ` · Lens Hub ${st.hub}` : ""}${st.fixed ? " (cố định lúc build)" : ""}`;
    const buttons = [];
    if (st.pending && st.pending !== st.hub)
      buttons.push(
        h("span", { class: "label", "data-sat": "pending" }, `${st.hub ? "Một Lens Hub khác" : "Lens Hub"} ${st.pending} muốn kết nối${st.hub ? " (thay cho Lens Hub đang ghép nối)" : ""}`),
        h("button", { class: "btn primary", type: "button", "data-sat": "accept", onclick: async () => draw(await call(INTERNAL, "accept").catch((e) => (flashSaved(e.message), null))) }, "Chấp nhận"),
      );
    if (st.hub && !st.fixed) buttons.push(h("button", { class: "btn", type: "button", "data-sat": "unpair", onclick: async () => draw(await call(INTERNAL, "unpair").catch((e) => (flashSaved(e.message), null))) }, "Hủy ghép nối"));
    buttons.push(h("button", { class: "btn", type: "button", "data-sat": "refresh", onclick: () => draw() }, "Kiểm tra"));
    actions.replaceChildren(...buttons);
  }
  await draw();
  return ui.card(
    "Lens Hub",
    h("p", { class: "hint" }, "Extension này là một phần mở rộng của Lens Hub. Không có Lens Hub nó vẫn chạy, chỉ thiếu những gì Lens Hub cung cấp (chú heo, menu nổi, kho dữ liệu). Lens Hub đầu tiên chào extension này được ghép nối tự động; Lens Hub khác sau đó phải được bạn chấp nhận (biểu tượng có dấu “!”). Hủy ghép nối thì lần sau cũng phải chấp nhận bằng tay."),
    line,
    actions,
  );
}

async function moduleSection(meta) {
  const page = pages[meta.id];
  const api = apiFor(meta);
  const st = await api.getSettings();
  const section = h(
    "section",
    { class: "sat-module", id: meta.id, dataset: { satModule: meta.id } },
    h(
      "div",
      { class: "page-head" },
      h("h2", { class: "page-title" }, page?.title ?? meta.title),
      h("input", { class: "switch", type: "checkbox", checked: st.enabled !== false, "aria-label": `Bật module ${meta.title}`, dataset: { enable: meta.id }, onchange: (e) => api.save({ enabled: e.target.checked }) }),
    ),
  );
  if (page?.enableHint) section.append(h("p", { class: "hint page-hint" }, page.enableHint));
  // same id as the module's panel in the hub's options page, so selectors (and tests) work in both builds
  const body = h("div", { class: "page-body", id: `panel-${meta.id}` });
  section.append(body);
  try {
    await page?.render(body, api);
  } catch (e) {
    body.append(h("p", { class: "hint" }, `Lỗi: ${e.message}`));
  }
  return section;
}

async function main() {
  const name = chrome.runtime.getManifest().name ?? metas[0].title;
  $("title").textContent = name.replace(/^Lens Hub · /, "");
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  document.title = name;
  const panels = $("panels");
  panels.append(await pairingCard());
  if (metas.length > 1) panels.append(h("nav", { class: "sat-nav" }, ...metas.map((m) => h("a", { href: `#${m.id}`, class: "chip" }, m.title))));
  for (const meta of metas) panels.append(await moduleSection(meta));
  const want = location.hash.slice(1);
  if (want) document.getElementById(want)?.scrollIntoView();
}

main();
