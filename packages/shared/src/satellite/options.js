// Satellite options page: pairing with Lens Hub, the module switch, then the module's own options page
// (same `api` as in the hub's options page, docs/MODULES.md › Options).
import meta from "lh:module/meta";
import page from "lh:module/options";
import { h } from "../dom.js";
import { ui } from "../options-ui.js";
import { call } from "../rpc.js";
import { INTERNAL } from "./runtime.js";

const KEY = `m:${meta.id}`;
const SECRET = `s:${meta.id}`;
const $ = (id) => document.getElementById(id);

let savedTimer = 0;
function flashSaved(text = "Đã lưu") {
  $("saved").textContent = text;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => ($("saved").textContent = ""), 1500);
}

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

const api = {
  id: meta.id,
  getSettings,
  save: async (patch) => {
    const s = await setSettings(patch);
    flashSaved();
    return s;
  },
  getSecret,
  setSecret: async (patch) => {
    const s = await setSecret(patch);
    flashSaved();
    return s;
  },
  call: (method, payload) => call(meta.id, method, payload),
  callModule: call,
  meta: { [meta.id]: meta },
  onEvent: (type, fn) =>
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.hub === "event" && msg.type === type) fn(msg.payload);
      return false;
    }),
  h,
  ui,
};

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

async function main() {
  $("title").textContent = meta.title;
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  document.title = `Lens Hub – ${meta.title}`;
  const panels = $("panels");
  const s = await getSettings();
  panels.append(
    await pairingCard(),
    h(
      "div",
      { class: "page-head" },
      h("h2", { class: "page-title" }, page?.title ?? meta.title),
      h("input", { class: "switch", type: "checkbox", checked: s.enabled !== false, "aria-label": `Bật module ${meta.title}`, dataset: { enable: meta.id }, onchange: (e) => api.save({ enabled: e.target.checked }) }),
    ),
  );
  if (page?.enableHint) panels.append(h("p", { class: "hint page-hint" }, page.enableHint));
  // same id as the module's panel in the hub's options page, so selectors (and tests) work in both builds
  const body = h("div", { class: "page-body", id: `panel-${meta.id}` });
  panels.append(body);
  try {
    await page?.render(body, api);
  } catch (e) {
    body.append(h("p", { class: "hint" }, `Lỗi: ${e.message}`));
  }
}

main();
