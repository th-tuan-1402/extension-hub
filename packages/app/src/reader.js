// Reader page (reader.html): shows a web page (?u=<address>), a pasted text (?t=<id>) or the text the lookup popup
// was given (?f=…, Android: the floating bubble / a copy in another app) and runs the hub's content
// script on it — lookup popup, furigana, highlight, vocab… work as on a page in desktop Chrome.
//   ?u=  the shell fetches the page (native HTTP on a device: no CORS), sanitize.js strips what could run, the rest
//        replaces this document. `__lhLocation` = the page's address, which the hub's code reads as `location`.
//   ?t=  the text saved by the shell in chrome.storage.local `app:texts`.
//   ?f=  the text in chrome.storage.session `app:float` (never saved); a short one is looked up at once.
import { sanitize } from "./sanitize.js";

const app = window.__lhApp;
const params = new URLSearchParams(location.search);
const state = document.getElementById("lh-reader-state");

function fail(message, url) {
  state.textContent = message;
  if (url) {
    const b = document.createElement("button");
    b.textContent = "Mở bằng trình duyệt";
    b.onclick = () => app.external(url);
    state.append(document.createElement("br"), b);
  }
}

function startContent(then) {
  const s = document.createElement("script");
  s.src = `${app.root}content.js`;
  if (then) s.addEventListener("load", then, { once: true });
  document.head.append(s);
}

async function showPage(url) {
  let page;
  try {
    page = await app.fetchPage(url);
  } catch (e) {
    return fail(`Không tải được trang: ${e?.message ?? e}`, url);
  }
  if (page.html == null) return fail(`Trang này không phải văn bản (${page.type || "không rõ loại"}).`, page.url);
  const doc = sanitize(new DOMParser().parseFromString(page.html, "text/html"), page.url);
  window.__lhLocation = new URL(page.url);
  app.setTab({ url: page.url, title: doc.title || new URL(page.url).host });

  const html = document.documentElement;
  for (const a of [...doc.documentElement.attributes]) if (!/^on/i.test(a.name)) html.setAttribute(a.name, a.value);
  // keep our own head (CSP, shim) and put the page's after it
  document.title = doc.title;
  document.head.append(...[...doc.head.childNodes].filter((n) => n.nodeName !== "TITLE").map((n) => document.adoptNode(n)));
  document.body.replaceWith(document.adoptNode(doc.body));
  startContent();
}

function putText(text) {
  const art = document.createElement("article");
  art.className = "lh-reader-text";
  for (const line of String(text).split(/\n+/)) {
    if (!line.trim()) continue;
    const p = document.createElement("p");
    p.textContent = line;
    art.append(p);
  }
  document.body.replaceChildren(art);
  document.title = String(text).trim().slice(0, 40);
  app.setTab({ title: document.title });
  return art;
}

async function showText(id) {
  const item = (await chrome.storage.local.get("app:texts"))["app:texts"]?.[id];
  if (!item) return fail("Không còn đoạn văn này.");
  putText(item.text);
  startContent();
}

/** The lookup popup: the copied text; a word or a short phrase is selected, which opens the hub's lookup popup. */
async function showFloat() {
  const text = String((await chrome.storage.session.get("app:float"))["app:float"]?.text ?? "").trim();
  if (!text) return fail("Bộ nhớ tạm đang trống — hãy copy một từ hoặc một câu rồi chạm bong bóng.");
  const art = putText(text);
  art.classList.add("lh-reader-float");
  startContent(() => {
    if (text.length > 300) return; // longer than a selection lookup takes: tap a word instead
    // the content script reads its settings before it listens: try until its popup exists
    let tries = 0;
    const look = () => {
      if (document.querySelector("lens-hub-popup") || tries++ > 8) return;
      const range = document.createRange();
      range.selectNodeContents(art);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const r = range.getBoundingClientRect();
      document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: r.left, clientY: r.bottom }));
      setTimeout(look, 500);
    };
    setTimeout(look, 150);
  });
}

// Touch: a selection made with a long press ends without a mouseup — the lookup popup listens for one.
let settle = 0;
let touchAt = 0;
addEventListener("touchstart", () => (touchAt = Date.now()), { passive: true, capture: true });
document.addEventListener("selectionchange", () => {
  clearTimeout(settle);
  settle = setTimeout(() => {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount || Date.now() - touchAt > 15000) return;
    const r = sel.getRangeAt(0).getBoundingClientRect();
    document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, clientX: r.left, clientY: r.bottom }));
  }, 700);
});

if (params.get("u")) showPage(params.get("u"));
else if (params.get("t")) showText(params.get("t"));
else if (params.has("f")) showFloat();
else fail("Không có gì để đọc.");
