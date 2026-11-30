// Content side of the notes module (top frame only): menu item + shortcut "export now", and
// forwarding of `store:changed` to the background (the service worker never receives its own
// broadcasts), which debounces an automatic export.
import { ICONS } from "../../shared/src/icons.js";

const WATCHED = new Set(["highlight.items", "highlight.pages", "vocab.items"]);
let toastEl = null;

function toast(text, err = false) {
  toastEl?.remove();
  const host = document.createElement("lens-hub-notes-toast");
  host.dataset.lhUi = "";
  const root = host.attachShadow({ mode: "open" });
  const box = document.createElement("div");
  box.textContent = text;
  box.setAttribute("role", "status");
  root.append(Object.assign(document.createElement("style"), {
    textContent: `div{position:fixed;z-index:2147483647;right:16px;bottom:16px;max-width:360px;padding:10px 14px;border-radius:10px;
      font:13px/1.45 system-ui,"Segoe UI",sans-serif;color:#fff;background:${err ? "#b3261e" : "#1f1f1f"};box-shadow:0 4px 16px #0004}`,
  }), box);
  document.documentElement.append(host);
  toastEl = host;
  setTimeout(() => host.remove(), err ? 8000 : 4000);
}

export function summary(r) {
  if (!r) return "Không có kết quả.";
  if (r.error) return `Xuất ghi chú lỗi: ${r.error}`;
  const c = r.counts;
  const parts = [`ghi ${c.written}`, `không đổi ${c.unchanged}`];
  if (c.deleted) parts.push(`xoá ${c.deleted}`);
  if (c.conflicts) parts.push(`xung đột ${c.conflicts}`);
  if (c.kept) parts.push(`giữ lại ${c.kept}`);
  if (c.errors) parts.push(`lỗi ${c.errors}`);
  return `Đã xuất sang SilverBullet: ${parts.join(", ")}.`;
}

let ctxRef = null;
async function exportNow() {
  toast("Đang xuất ghi chú…");
  try {
    const r = await ctxRef.call("exportNow", {});
    toast(summary(r), !!r?.error || !!r?.counts?.conflicts || !!r?.counts?.errors);
  } catch (e) {
    toast(`Xuất ghi chú lỗi: ${e.message}`, true);
  }
}

export default {
  init(ctx) {
    if (!ctx.isTop) return;
    ctxRef = ctx;
    ctx.onEvent("store:changed", ({ collection } = {}) => {
      if (!ctx.settings.autoExport || !ctx.settings.baseUrl) return;
      if (collection != null && !WATCHED.has(collection)) return;
      ctx.call("dirty", { collection: collection ?? null }).catch(() => {});
    });
    ctx.shortcuts.on("export", exportNow);
    ctx.menu.add({ id: "export", label: "Xuất ghi chú sang SilverBullet", short: "Xuất SB", icon: ICONS.page, type: "action", order: 90, run: exportNow });
  },
  destroy() {
    toastEl?.remove();
  },
};
