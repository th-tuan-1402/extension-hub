// "Blocked" page (declarativeNetRequest redirects a blocked site here, original URL in the fragment):
// what is blocked and for how long, the tree being grown, one review card from the notebook while
// you are here, "go back", and "let me in for N minutes" after a short wait.
import { call } from "../../core/rpc.js";
import { h } from "../../core/dom.js";
import { treeSvg, applyGrowth, SPECIES } from "./tree.js";
import { fmtClock } from "./timer.js";
import { originalUrl } from "./block.js";

const $ = (id) => document.getElementById(id);
const url = originalUrl(location.hash);
let info = null;
let wait = 0;
let timer = 0;

function toast(text) {
  $("toast").textContent = text;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").textContent = ""), 2800);
}

async function goBack() {
  if (history.length > 1) return history.back();
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id != null) chrome.tabs.remove(tab.id);
}

function svgNode(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup; // tree.js output: constants only
  return t.content.firstElementChild;
}

async function render() {
  info = await call("focus", "blockedInfo", { url }).catch(() => null);
  if (!info) return;
  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url || "trang này";
    }
  })();
  if (!info.blocked) {
    $("main").replaceChildren(
      h("h1", {}, "Trang đã được bỏ chặn"),
      h("p", { class: "muted" }, info.state.phase === "work" ? "Trang này không còn trong danh sách chặn." : "Phiên tập trung đã kết thúc."),
      url ? h("p", {}, h("a", { class: "btn primary big", href: url, "data-act": "open" }, `Mở ${host}`)) : null,
    );
    return;
  }
  const species = info.state.species ?? "pine";
  const tree = svgNode(treeSvg(species, { seed: 11, label: `Cây ${SPECIES.find((x) => x.id === species)?.name ?? ""}` }));
  applyGrowth(tree, Math.max(0.03, info.growth));
  wait = info.waitSeconds;
  const allowBtn = h("button", { class: "btn", "data-act": "allow", disabled: wait > 0, onclick: allow }, "");
  $("main").replaceChildren(
    h("h1", {}, info.reason === "focus" ? "Đang tập trung — trang này tạm chặn" : "Trang này đang bị chặn theo lịch"),
    h("p", { class: "muted" }, h("span", { class: "site", "data-site": "" }, host), info.reason === "focus" ? " bị chặn trong phiên tập trung." : " bị chặn theo lịch."),
    info.reason === "focus" ? h("div", { class: "stage" }, tree) : null,
    info.reason === "focus" ? h("p", { class: "clock", "data-left": "", style: { fontSize: "40px" } }, fmtClock(info.left)) : null,
    info.reason === "focus" ? h("p", { class: "muted" }, "Cây của bạn đang lớn. Quay lại làm việc để cây không héo nhé.") : null,
    h("div", { class: "ctrls", style: { justifyContent: "center", display: "flex", gap: "8px", flexWrap: "wrap" } }, h("button", { class: "btn primary big", "data-act": "back", onclick: goBack }, "Quay lại làm việc"), allowBtn),
    h("section", { class: "card rv", id: "rv", hidden: true, "aria-label": "Ôn một từ" }),
  );
  updateAllow(allowBtn);
  clearInterval(timer);
  timer = setInterval(() => {
    if (wait > 0) wait--;
    updateAllow(allowBtn);
    const el = document.querySelector("[data-left]");
    if (el && info.state.endsAt && !info.state.paused) el.textContent = fmtClock(info.state.endsAt - Date.now());
    if (info.state.endsAt && Date.now() > info.state.endsAt + 1500) render();
  }, 1000);
  if (info.reviewOnBlock) review();
}

function updateAllow(btn) {
  btn.disabled = wait > 0;
  btn.textContent = wait > 0 ? `Vẫn vào (chờ ${wait} giây)` : `Vẫn vào ${info.allowMinutes} phút`;
}

async function allow() {
  const r = await call("focus", "allow", { url }).catch((e) => ({ error: e.message }));
  if (!r?.until) return toast(r?.error ?? "Không bỏ chặn được.");
  location.replace(url);
}

// ---------- one review card (review module) ----------

let cards = [];
let reviewed = 0;
async function review() {
  const r = await call("review", "session", { limit: 5 }).catch(() => null);
  cards = (r?.cards ?? []).filter((c) => !c.fresh);
  showCard();
}

function showCard() {
  const box = $("rv");
  if (!box) return;
  const c = cards.shift();
  if (!c) {
    if (reviewed) {
      box.hidden = false;
      box.replaceChildren(h("p", { class: "muted" }, `Đã ôn ${reviewed} từ. Quay lại làm việc thôi!`));
    }
    return;
  }
  box.hidden = false;
  const it = c.item;
  const back = h(
    "div",
    { hidden: true, "data-rv-back": "" },
    h("p", { class: "s" }, [it.reading, it.ipa, it.hanviet].filter(Boolean).join(" · ")),
    h("p", { class: "m" }, it.meaning || "(chưa có nghĩa)"),
    c.sentence ? h("p", { class: "s" }, c.sentence) : null,
    h(
      "div",
      { class: "grades" },
      ...[[1, "Quên"], [2, "Khó"], [3, "Nhớ"], [4, "Dễ"]].map(([g, l]) =>
        h("button", { "data-grade": String(g), onclick: async () => {
          await call("review", "rate", { id: it.id, grade: g, mode: "blocked" }).catch(() => null);
          reviewed++;
          showCard();
        } }, l),
      ),
    ),
  );
  box.replaceChildren(
    h("h2", {}, "Trong lúc ở đây — ôn một từ"),
    h("div", { class: "w", lang: it.lang, "data-rv-word": "" }, it.text),
    back,
    h("button", { class: "btn", "data-act": "rv-show", onclick: (e) => {
      back.hidden = false;
      e.target.remove();
    } }, "Hiện nghĩa"),
  );
}

window.addEventListener("hashchange", () => location.reload());
render();
