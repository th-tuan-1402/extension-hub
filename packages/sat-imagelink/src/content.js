// Content of "Ảnh → link" (top frame): drop images on the pig (ctx.drop) or pick them from the menu →
// background uploads → the link goes to the clipboard, a toast shows it.
import { ICONS } from "../../shared/src/icons.js";
import { h } from "../../shared/src/dom.js";

const MAX_FILES = 10;
const CSS = `
:host { all: initial; }
.box { position: fixed; z-index: 2147483647; right: 18px; bottom: 18px; display: grid; gap: 8px; max-width: min(440px, calc(100vw - 36px));
  font: 13px/1.4 system-ui, "Segoe UI", sans-serif; }
.t { background: rgb(22 22 22 / .94); color: #fff; border-radius: 10px; padding: 10px 12px; box-shadow: 0 8px 24px rgb(0 0 0 / .3);
  display: grid; gap: 6px; }
.t.err { background: #b3261e; }
.t b { font-weight: 600; }
.u { font: 12px/1.35 ui-monospace, Consolas, monospace; color: #cbd5e1; word-break: break-all; max-height: 3.2em; overflow: hidden; }
.acts { display: flex; gap: 6px; flex-wrap: wrap; }
.acts button, .acts a { all: unset; cursor: pointer; padding: 3px 9px; border-radius: 6px; background: rgb(255 255 255 / .14); color: #fff; font-size: 12px; }
.acts button:hover, .acts a:hover { background: rgb(255 255 255 / .26); }
.note { color: #fbbf24; font-size: 12px; }
`;

let box = null;
function toastBox() {
  if (box?.isConnected) return box;
  const host = document.createElement("lens-hub-imagelink-toast");
  const root = host.attachShadow({ mode: "open" });
  box = h("div", { class: "box", role: "status", "aria-live": "polite" });
  root.append(h("style", {}, CSS), box);
  document.documentElement.append(host);
  return box;
}

function toast(children, { err = false, ms = 8000 } = {}) {
  const t = h("div", { class: `t${err ? " err" : ""}` }, ...children);
  toastBox().append(t);
  let timer = setTimeout(() => t.remove(), ms);
  t.addEventListener("pointerenter", () => clearTimeout(timer));
  t.addEventListener("pointerleave", () => (timer = setTimeout(() => t.remove(), 3000)));
  return t;
}

const readDataUrl = (file) =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = () => no(r.error);
    r.readAsDataURL(file);
  });

/** First image URL of a drag (uri-list, else <img src> in the dragged HTML). */
function imageUrl({ uris, html }) {
  const src = /<img[^>]+src=["']([^"']+)["']/i.exec(html ?? "")?.[1];
  return src ? new URL(src.replace(/&amp;/g, "&"), location.href).href : uris?.[0] ?? null;
}

export default {
  init(ctx) {
    if (!ctx.isTop) return;

    async function copy(text) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        return ctx.call("copy", { text }).then(
          () => true,
          () => false,
        );
      }
    }

    async function run(jobs) {
      const done = [];
      const failed = [];
      for (const job of jobs.slice(0, MAX_FILES)) {
        try {
          done.push(await ctx.call("upload", job));
        } catch (e) {
          failed.push(`${job.name || "ảnh"}: ${e.message}`);
        }
      }
      if (done.length) {
        const text = done.map((r) => r.text).join("\n");
        const copied = await copy(text);
        const one = done[0];
        const fellBack = one.tried?.length ? `${one.tried.map((t) => t.name).join(", ")} lỗi → dùng ${one.label}` : "";
        toast([
          h("b", {}, `${copied ? "Đã copy" : "Chưa copy được"} ${done.length > 1 ? `${done.length} link` : "link"} · ${one.label}`),
          h("div", { class: "u" }, one.type === "dataurl" ? `${one.text.slice(0, 80)}… (${Math.round(one.text.length / 1024)} KB chữ)` : text),
          fellBack ? h("div", { class: "note" }, fellBack) : null,
          h(
            "div",
            { class: "acts" },
            h("button", { onclick: async (e) => (e.target.textContent = (await copy(text)) ? "Đã copy" : "Lỗi") }, "Copy lại"),
            one.type !== "dataurl" ? h("a", { href: one.url, target: "_blank", rel: "noopener" }, "Mở ảnh") : null,
            one.deleteUrl ? h("a", { href: one.deleteUrl, target: "_blank", rel: "noopener" }, "Xoá ảnh") : null,
          ),
        ].filter(Boolean), { ms: 10000 });
      }
      if (failed.length) toast([h("b", {}, "Không upload được"), h("div", {}, failed.join("\n"))], { err: true, ms: 12000 });
      if (jobs.length > MAX_FILES) toast([h("div", {}, `Chỉ xử lý ${MAX_FILES} ảnh đầu tiên.`)], { ms: 5000 });
    }

    async function jobsOf({ files = [], uris = [], html = "" }) {
      const images = files.filter((f) => f.type.startsWith("image/"));
      if (images.length) return Promise.all(images.map(async (f) => ({ dataUrl: await readDataUrl(f), name: f.name })));
      if (files.length) throw new Error("chỉ nhận file ảnh");
      const url = imageUrl({ uris, html });
      return url ? [{ url }] : [];
    }

    ctx.drop.provide({
      id: "image",
      label: "ảnh → link",
      accepts: (types) => types.includes("Files") || types.includes("text/uri-list"),
      async drop(payload) {
        let jobs;
        try {
          jobs = await jobsOf(payload);
        } catch (e) {
          toast([h("b", {}, e.message)], { err: true, ms: 5000 });
          return;
        }
        if (!jobs.length) return toast([h("b", {}, "Không thấy ảnh trong thứ vừa thả")], { err: true, ms: 5000 });
        await run(jobs);
      },
    });

    ctx.menu.add({
      id: "pick",
      label: "Ảnh → link (chọn ảnh, hoặc kéo ảnh thả vào chú heo)",
      short: "Ảnh→link",
      icon: ICONS.imageLink,
      type: "action",
      order: 60,
      run: () => {
        const input = h("input", { type: "file", accept: "image/*", multiple: true, style: { display: "none" } });
        input.addEventListener("change", async () => {
          const files = [...input.files];
          input.remove();
          if (files.length) await run(await jobsOf({ files }));
        });
        document.documentElement.append(input);
        input.click();
      },
    });
  },
  destroy() {
    box?.getRootNode()?.host?.remove();
    box = null;
  },
};
