// Reader view, injected on demand into the top frame (same isolated world as content.js, which calls
// globalThis.__lhReader.toggle). Mozilla Readability extracts the article from a clone of the page;
// the article is shown in a normal DOM container (not a shadow root, so lookup / furigana / vocab
// marks keep working on it) while the page's own body children are hidden. Esc or ✕ restores the page.
import { Readability } from "@mozilla/readability";

const ID = "lh-reader";
let open = false;
let saved = null; // { scrollY }
let opts = {};
let persist = () => {};

const THEMES = {
  light: { bg: "#fbfaf7", fg: "#1f1f1f", muted: "#6b6b6b", link: "#1f6fd1", line: "#e4e2dc", bar: "#ffffffee" },
  sepia: { bg: "#f4ecd8", fg: "#3b2f20", muted: "#7a6a52", link: "#8a4b14", line: "#dfd2b3", bar: "#f4ecd8ee" },
  dark: { bg: "#17181a", fg: "#e6e4df", muted: "#9a9893", link: "#7fb2ff", line: "#33353a", bar: "#1f2023ee" },
};

function theme() {
  const t = opts.theme === "auto" || !THEMES[opts.theme] ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : opts.theme;
  return THEMES[t];
}

function css() {
  const t = theme();
  const font = opts.font === "sans" ? `system-ui,"Segoe UI","Noto Sans JP",sans-serif` : `Georgia,"Noto Serif","Noto Serif JP","Times New Roman",serif`;
  const size = Math.max(13, Math.min(32, Number(opts.size) || 19));
  const width = Math.max(420, Math.min(1100, Number(opts.width) || 700));
  const line = Math.max(1.2, Math.min(2.4, Number(opts.line) || 1.75));
  return `
html.lh-reader-on, html.lh-reader-on body { background: ${t.bg} !important; overflow: auto !important; }
html.lh-reader-on body > :not(#${ID}) { display: none !important; }
#${ID} { all: initial; display: block !important; box-sizing: border-box; min-height: 100vh; background: ${t.bg}; color: ${t.fg};
  font-family: ${font}; font-size: ${size}px; line-height: ${line}; padding: 0 16px 120px; }
#${ID} * { box-sizing: border-box; max-width: 100%; }
#${ID} .lhr-bar { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; justify-content: center;
  padding: 8px 10px; margin: 0 -16px; background: ${t.bar}; border-bottom: 1px solid ${t.line}; font: 13px/1.3 system-ui, "Segoe UI", sans-serif; color: ${t.fg}; backdrop-filter: blur(6px); }
#${ID} .lhr-bar button, #${ID} .lhr-bar select { font: inherit; color: inherit; background: transparent; border: 1px solid ${t.line}; border-radius: 7px; padding: 4px 9px; cursor: pointer; }
#${ID} .lhr-bar button:hover { border-color: ${t.muted}; }
#${ID} .lhr-bar button:focus-visible, #${ID} .lhr-bar select:focus-visible { outline: 2px solid ${t.link}; outline-offset: 1px; }
#${ID} .lhr-bar .sep { width: 1px; height: 20px; background: ${t.line}; margin: 0 4px; }
#${ID} .lhr-bar .x { margin-left: 8px; font-weight: 700; }
#${ID} article { display: block; max-width: ${width}px; margin: 36px auto 0; }
#${ID} h1.lhr-title { font-size: 1.75em; line-height: 1.25; margin: 0 0 .4em; font-weight: 700; }
#${ID} .lhr-meta { color: ${t.muted}; font-size: .78em; margin: 0 0 2em; font-family: system-ui, "Segoe UI", sans-serif; }
#${ID} .lhr-body p, #${ID} .lhr-body ul, #${ID} .lhr-body ol, #${ID} .lhr-body blockquote, #${ID} .lhr-body pre, #${ID} .lhr-body figure, #${ID} .lhr-body table { margin: 0 0 1.1em; }
#${ID} .lhr-body h2, #${ID} .lhr-body h3, #${ID} .lhr-body h4 { line-height: 1.3; margin: 1.6em 0 .6em; }
#${ID} .lhr-body a { color: ${t.link}; }
#${ID} .lhr-body img, #${ID} .lhr-body video { height: auto; display: block; margin: 1em auto; border-radius: 6px; }
#${ID} .lhr-body figcaption { color: ${t.muted}; font-size: .8em; text-align: center; }
#${ID} .lhr-body blockquote { border-left: 3px solid ${t.line}; padding-left: 1em; color: ${t.muted}; }
#${ID} .lhr-body pre, #${ID} .lhr-body code { font-family: ui-monospace, Consolas, monospace; font-size: .85em; }
#${ID} .lhr-body pre { overflow: auto; padding: .8em; background: ${t.line}55; border-radius: 6px; }
#${ID} .lhr-body table { border-collapse: collapse; display: block; overflow: auto; }
#${ID} .lhr-body td, #${ID} .lhr-body th { border: 1px solid ${t.line}; padding: .3em .6em; }
`;
}

/** Article HTML (from this same page) → nodes, without scripts / handlers / javascript: links. */
function cleanNodes(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  doc.querySelectorAll("script,style,link,iframe,object,embed,form,input,button,textarea,select").forEach((n) => n.remove());
  for (const el of doc.querySelectorAll("*")) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith("on") || n === "style" || n === "class" || n === "id") el.removeAttribute(a.name);
      else if ((n === "href" || n === "src" || n === "xlink:href") && /^\s*javascript:/i.test(a.value)) el.removeAttribute(a.name);
    }
    if (el.tagName === "A") {
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener");
    }
  }
  return [...doc.body.firstChild.childNodes].map((n) => document.importNode(n, true));
}

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter((k) => k != null));
  return e;
};

function restyle() {
  const s = document.getElementById(`${ID}-style`);
  if (s) s.textContent = css();
}

function set(patch) {
  opts = { ...opts, ...patch };
  restyle();
  persist(patch);
  const sel = document.querySelector(`#${ID} select[data-r="theme"]`);
  if (sel) sel.value = opts.theme ?? "auto";
}

function toast(text) {
  const t = el("div", { "data-lh-ui": "", role: "status", style: "position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);background:#1f1f1f;color:#fff;padding:9px 14px;border-radius:9px;font:13px system-ui,sans-serif;box-shadow:0 4px 16px #0004" }, text);
  document.documentElement.append(t);
  setTimeout(() => t.remove(), 3500);
}

function onKey(e) {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable) return;
  close();
}

function show() {
  let art = null;
  try {
    art = new Readability(document.cloneNode(true), { charThreshold: 250, keepClasses: false }).parse();
  } catch (e) {
    art = null;
  }
  if (!art?.content || (art.textContent ?? "").trim().length < 200) {
    toast("Không tìm thấy nội dung chính để đọc trên trang này.");
    return false;
  }
  saved = { scrollY };
  const words = (art.textContent ?? "").trim().split(/\s+/).length;
  const cjk = ((art.textContent ?? "").match(/[぀-ヿ㐀-鿿]/g) ?? []).length;
  const minutes = Math.max(1, Math.round(cjk > words ? cjk / 450 : words / 220));
  const site = art.siteName || location.hostname.replace(/^www\./, "");
  const meta = [site, art.byline, `${minutes} phút đọc`].filter(Boolean).join(" · ");
  const btn = (label, title, fn, data) => el("button", { type: "button", title, "aria-label": title, onclick: fn, ...(data ? { "data-r": data } : {}) }, label);
  const themeSel = el(
    "select",
    { "aria-label": "Màu nền", "data-r": "theme", onchange: (e) => set({ theme: e.target.value }) },
    ...[["auto", "Tự động"], ["light", "Sáng"], ["sepia", "Giấy cũ"], ["dark", "Tối"]].map(([v, l]) => {
      const o = el("option", { value: v }, l);
      if ((opts.theme ?? "auto") === v) o.selected = true;
      return o;
    }),
  );
  const bar = el(
    "div",
    { class: "lhr-bar", "data-lh-ui": "", role: "toolbar", "aria-label": "Chế độ đọc" },
    btn("A−", "Chữ nhỏ hơn", () => set({ size: Math.max(13, (Number(opts.size) || 19) - 1) }), "smaller"),
    btn("A+", "Chữ to hơn", () => set({ size: Math.min(32, (Number(opts.size) || 19) + 1) }), "bigger"),
    el("span", { class: "sep" }),
    btn("⟷−", "Cột hẹp hơn", () => set({ width: Math.max(420, (Number(opts.width) || 700) - 60) }), "narrower"),
    btn("⟷+", "Cột rộng hơn", () => set({ width: Math.min(1100, (Number(opts.width) || 700) + 60) }), "wider"),
    btn("☰", "Giãn dòng", () => set({ line: (Number(opts.line) || 1.75) >= 2.1 ? 1.45 : Math.round(((Number(opts.line) || 1.75) + 0.15) * 100) / 100 }), "line"),
    btn("Aa", "Đổi kiểu chữ (có chân / không chân)", () => set({ font: opts.font === "sans" ? "serif" : "sans" }), "font"),
    el("span", { class: "sep" }),
    themeSel,
    btn("✕", "Thoát chế độ đọc (Esc)", close, "close"),
  );
  bar.lastChild.classList.add("x");
  const lang = document.documentElement.lang || art.lang || "";
  const root = el(
    "div",
    { id: ID, ...(lang ? { lang } : {}), ...(art.dir ? { dir: art.dir } : {}) },
    bar,
    el("article", {}, el("h1", { class: "lhr-title" }, art.title || document.title), el("p", { class: "lhr-meta" }, meta), el("div", { class: "lhr-body" }, ...cleanNodes(art.content))),
  );
  const style = el("style", { id: `${ID}-style` });
  style.textContent = css();
  document.head ? document.head.append(style) : document.documentElement.append(style);
  document.body.append(root);
  document.documentElement.classList.add("lh-reader-on");
  scrollTo(0, 0);
  addEventListener("keydown", onKey, true);
  return true;
}

function close() {
  if (!open) return;
  document.getElementById(ID)?.remove();
  document.getElementById(`${ID}-style`)?.remove();
  document.documentElement.classList.remove("lh-reader-on");
  removeEventListener("keydown", onKey, true);
  open = false;
  if (saved) scrollTo(0, saved.scrollY);
  saved = null;
}

globalThis.__lhReader = {
  isOpen: () => open,
  /** toggle(readerSettings, save(patch), on?) */
  toggle(o, save, on) {
    opts = { ...o };
    persist = save ?? (() => {});
    const want = on ?? !open;
    if (want && !open) open = show();
    else if (!want && open) close();
    return open;
  },
};
