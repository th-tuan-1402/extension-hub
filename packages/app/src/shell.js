// The app's only top document (index.html): the host of `chrome.*` (host.js), the hub's background page and
// offscreen page in hidden frames, and the tabs — one frame per open page (an extension page of the hub, or the
// reader with a web page / text). See packages/app/README.md.
import { Capacitor, CapacitorHttp, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { createHost, createStorage } from "./host.js";
import { charsetOf, decode } from "./sanitize.js";
import { parseInput } from "./input.js";

const root = new URL(".", location.href).href;
const native = Capacitor.isNativePlatform();
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const READER = `${root}reader.html`;
const isWeb = (url) => /^https?:\/\//i.test(url) && !url.startsWith(root);
const android = native && Capacitor.getPlatform() === "android";
/** Android: the floating bubble, the lookup popup and "look up on copy" (native/android/java/LensFloatPlugin). */
const float = android ? registerPlugin("LensFloat") : null;
/** This document is the lookup popup drawn over another app (FloatActivity), not the app itself. */
let popup = false;
/** What a tab opens for an address: a rule of the hub may send it elsewhere (focus: a blocked site → its page). */
const routed = (url) => (isWeb(url) ? host?.redirect(url) ?? url : url);

// ---------- storage: IndexedDB, all in memory while the app runs ----------

function persistence() {
  const open = new Promise((ok, no) => {
    const r = indexedDB.open("lens-hub-app", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const write = (fn) => open.then((db) => fn(db.transaction("kv", "readwrite").objectStore("kv"))).catch((e) => console.error("[Lens Hub app] storage", e));
  const SEP = "\u0000";
  return {
    load: async () => {
      const db = await open;
      const store = db.transaction("kv").objectStore("kv");
      const all = (req) => new Promise((ok, no) => ((req.onsuccess = () => ok(req.result)), (req.onerror = () => no(req.error))));
      const [keys, values] = await Promise.all([all(store.getAllKeys()), all(store.getAll())]);
      return keys.map((k, i) => {
        const at = k.indexOf(SEP);
        return [k.slice(0, at), k.slice(at + 1), values[i]];
      });
    },
    put: (area, key, value) => write((s) => s.put(value, area + SEP + key)),
    del: (area, key) => write((s) => s.delete(area + SEP + key)),
  };
}

// ---------- tabs ----------

const tabs = new Map(); // id → { id, index, windowId, active, url, title, status, frame, back: [url] }
let nextTab = 1;
let host = null;
let storage = null;
let badge = "";

const pub = (t) => (t ? { id: t.id, index: t.index, windowId: 1, active: t.active, url: t.url, title: t.title, status: t.status, pinned: false, incognito: false } : undefined);
const active = () => [...tabs.values()].find((t) => t.active);
/** A tab's address → what its frame loads: a web page goes through the reader. */
const frameSrc = (url) => (isWeb(url) ? `${READER}?u=${encodeURIComponent(url)}` : url);
/** A frame's address → the tab's address: the reader shows the page it reads. */
const tabUrl = (href) => {
  if (href.startsWith(`${READER}?`)) return new URL(href).searchParams.get("u") || href;
  return href;
};

function show(id) {
  const prev = active();
  for (const t of tabs.values()) {
    t.active = t.id === id;
    t.frame.hidden = !t.active;
  }
  const t = tabs.get(id);
  $("home").hidden = !!t;
  $("stage").hidden = !t;
  $("bar").hidden = !t;
  if (t) {
    $("b-title").textContent = t.title || t.url;
    $("b-ext").hidden = !isWeb(t.url);
    $("b-back").disabled = !t.back.length;
    if (prev?.id !== id) host?.tabEvent("onActivated", { tabId: id, windowId: 1 });
  } else renderHome();
}

function createTab({ url, active: makeActive = true }) {
  url = routed(url);
  const id = nextTab++;
  const frame = el("iframe", { src: frameSrc(url), hidden: true });
  frame.dataset.lhTab = String(id);
  frame.setAttribute("allow", "clipboard-read; clipboard-write; autoplay; fullscreen");
  const t = { id, index: tabs.size, windowId: 1, active: false, url, title: "", status: "loading", frame, back: [] };
  tabs.set(id, t);
  frame.addEventListener("load", () => {
    t.status = "complete";
    syncTab(id);
  });
  $("stage").append(frame);
  host.tabEvent("onCreated", pub(t));
  if (makeActive) show(id);
  return pub(t);
}

function updateTab(id, { url, active: makeActive, reload } = {}) {
  const t = tabs.get(id);
  if (!t) return undefined;
  if (url) url = routed(url);
  if (url && url !== t.url) {
    // a page's own hash change stays in the document; anything else loads
    t.url = url;
    t.status = "loading";
    t.frame.src = frameSrc(url);
    host.tabEvent("onUpdated", id, { status: "loading", url }, pub(t));
  } else if (reload) t.frame.contentWindow?.location.reload();
  if (makeActive) show(id);
  return pub(t);
}

function removeTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  const wasActive = t.active;
  t.frame.remove();
  tabs.delete(id);
  [...tabs.values()].forEach((x, i) => (x.index = i));
  host.tabEvent("onRemoved", id, { windowId: 1, isWindowClosing: false });
  if (wasActive) show(null);
}

/** A tab's document loaded or changed: its address and title as the tab's. */
function syncTab(id, patch = {}) {
  const t = tabs.get(id);
  if (!t) return;
  let href = "";
  let title = "";
  try {
    href = t.frame.contentWindow.location.href;
    title = t.frame.contentDocument.title;
  } catch {
    /* the frame left the app (should not happen: links are caught in shim.js) */
  }
  const url = patch.url ?? (href && href !== "about:blank" ? tabUrl(href) : t.url);
  const next = patch.title ?? title ?? t.title;
  const change = { ...(url !== t.url ? { url } : {}), ...(next !== t.title ? { title: next } : {}), status: t.status };
  t.url = url;
  t.title = next;
  host.tabEvent("onUpdated", id, change, pub(t));
  if (t.active) show(id);
  if (isWeb(t.url) && t.title) remember({ url: t.url, title: t.title });
}

/** Open an address from anywhere in the app. */
function open(url, { sameTab = false, from = null } = {}) {
  if (!/^(https?|capacitor|ionic):/i.test(url) && !url.startsWith(root)) return external(url);
  const t = sameTab && from != null ? tabs.get(from) : null;
  if (!t) return createTab({ url });
  t.back.push(t.url);
  return updateTab(t.id, { url, active: true });
}

function external(url) {
  if (native && /^https?:/i.test(url)) return Browser.open({ url }).catch(() => {});
  window.open(url, native ? "_system" : "_blank", "noopener");
}

function goBack() {
  const t = active();
  if (!t) return false;
  const prev = t.back.pop();
  if (prev) updateTab(t.id, { url: prev });
  else show(null);
  $("b-back").disabled = !t.back.length;
  return true;
}

// ---------- saving a file, a picture of the screen ----------

/**
 * A file the hub made (an export, a screenshot): a browser downloads it; on a device it goes to the share sheet,
 * where the user picks "save to files" or an app.
 * @param {Blob | Promise<Blob>} data
 */
async function save(data, filename) {
  const name = String(filename ?? "").split(/[\\/]/).pop() || "lens-hub";
  try {
    const blob = await data;
    if (!native) {
      const href = URL.createObjectURL(blob);
      const a = el("a", { href, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60000);
      return;
    }
    const base64 = await new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1] ?? "");
      r.onerror = () => no(r.error);
      r.readAsDataURL(blob);
    });
    const { uri } = await Filesystem.writeFile({ path: `export/${name}`, data: base64, directory: Directory.Cache, recursive: true });
    await Share.share({ title: name, files: [uri] });
  } catch (e) {
    if (!/cancel/i.test(String(e?.message ?? e))) toast(`Không lưu được ${name}: ${e?.message ?? e}`);
  }
}

let capturePlugin = null;
/** chrome.tabs.captureVisibleTab: the WebView as a picture (native/android/java/LensCapturePlugin), cut to the tab. */
async function capture() {
  const t = active();
  if (!t) throw new Error("Không có trang nào đang mở");
  if (!android) throw new Error("Chụp màn hình trong app mới có trên Android");
  const shot = await (capturePlugin ??= registerPlugin("LensCapture")).capture();
  const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${shot.data}`)).blob());
  const r = t.frame.getBoundingClientRect();
  const k = img.width / window.innerWidth; // device pixels per CSS pixel
  const c = el("canvas", { width: Math.round(r.width * k), height: Math.round(r.height * k) });
  c.getContext("2d").drawImage(img, Math.round(r.left * k), Math.round(r.top * k), c.width, c.height, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}

// ---------- reader: fetching a page ----------

async function fetchPage(url) {
  let bytes;
  let type = "";
  let finalUrl = url;
  if (native) {
    const r = await CapacitorHttp.get({ url, responseType: "arraybuffer", headers: { Accept: "text/html,application/xhtml+xml,*/*;q=0.8" } });
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    type = Object.entries(r.headers ?? {}).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
    finalUrl = r.url || url;
    if (typeof r.data === "string") {
      try {
        bytes = Uint8Array.from(atob(r.data.replace(/\s/g, "")), (c) => c.charCodeAt(0));
      } catch {
        bytes = new TextEncoder().encode(r.data); // already text
      }
    } else bytes = new TextEncoder().encode(JSON.stringify(r.data ?? ""));
  } else {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    type = r.headers.get("content-type") ?? "";
    finalUrl = r.url || url;
    bytes = new Uint8Array(await r.arrayBuffer());
  }
  if (type && !/html|xml|text\/plain/i.test(type)) return { html: null, type, url: finalUrl };
  const text = decode(bytes, charsetOf(type, bytes));
  if (/text\/plain/i.test(type)) return { html: `<pre style="white-space:pre-wrap">${text.replace(/[&<]/g, (c) => (c === "&" ? "&amp;" : "&lt;"))}</pre>`, type, url: finalUrl };
  return { html: text, type, url: finalUrl };
}

// ---------- home ----------

const RECENT = "app:recent"; // chrome.storage.local: [{ url | text, title, at }] newest first
const TEXTS = "app:texts"; //   chrome.storage.local: { <id>: { text, at } } — pasted texts the reader shows

async function remember(item) {
  const key = item.url ?? item.text;
  const list = ((await storage.local.get(RECENT))[RECENT] ?? []).filter((x) => (x.url ?? x.text) !== key);
  list.unshift({ ...item, at: Date.now() });
  await storage.local.set({ [RECENT]: list.slice(0, 20) });
}

async function openText(text) {
  const all = (await storage.local.get(TEXTS))[TEXTS] ?? {};
  let id = Object.keys(all).find((k) => all[k].text === text);
  if (!id) {
    id = Date.now().toString(36);
    all[id] = { text, at: Date.now() };
    const keep = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 30);
    await storage.local.set({ [TEXTS]: Object.fromEntries(keep) });
  }
  await remember({ text: id, title: text.trim().slice(0, 60) });
  createTab({ url: `${READER}?t=${id}` });
}

// ---------- Android: looking a word up outside the app ----------

const FLOAT = "app:float"; // chrome.storage.session: { text, at } — what the popup shows (reader.html?f=)

/** The popup was given a text (the clipboard when the bubble was tapped or something was copied): show it. */
async function floatLookup(text) {
  await storage.reload().catch(() => {}); // the app itself may have changed settings or the vocabulary meanwhile
  for (const id of [...tabs.keys()]) removeTab(id);
  await storage.session.set({ [FLOAT]: { text: String(text ?? ""), at: Date.now() } });
  createTab({ url: `${READER}?f=${Date.now().toString(36)}` });
}

function hidePopup() {
  if (float) return void float.hide().catch(() => {});
  for (const id of [...tabs.keys()]) removeTab(id);
}

/** Home: the bubble's switch and the way to "look up on copy". */
async function renderFloat() {
  if (!float || popup) return;
  const st = await float.status().catch(() => null);
  $("float-sec").hidden = !st;
  if (!st) return;
  const waiting = st.enabled && !st.overlay;
  $("float-bubble").textContent = st.bubble ? "Tắt bong bóng nổi" : waiting ? "Cấp quyền hiện trên app khác" : "Bật bong bóng nổi";
  $("float-bubble").onclick = async () => {
    await (st.bubble ? float.stop() : float.start()).catch((e) => toast(String(e?.message ?? e)));
    setTimeout(renderFloat, 400);
  };
  $("float-copy").hidden = !st.needsCopyWatch;
  $("float-copy").textContent = st.copyWatch ? "Tự tra khi copy: đang bật" : "Bật tự tra khi copy";
  $("float-copy").onclick = () => float.copyWatch().catch((e) => toast(String(e?.message ?? e)));
  $("float-note").textContent = st.needsCopyWatch
    ? "Bong bóng: copy một từ ở app khác rồi chạm bong bóng. Tự tra khi copy: bật dịch vụ trợ năng “Lens Hub — tra từ khi copy” (nếu Android chặn: Thông tin ứng dụng › ⋮ › Cho phép cài đặt bị hạn chế)."
    : "Khi bong bóng đang bật, copy một từ ở app khác là popup tra từ hiện ra; chạm bong bóng để tra lại.";
}

let pages = [];
async function renderHome() {
  renderFloat();
  $("tiles").replaceChildren(
    ...pages.map((p) =>
      el("button", { className: "tile", onclick: () => openPage(p.path) }, el("span", { className: "tile-title", textContent: p.title }), ...(p.badge && badge ? [el("span", { className: "badge", textContent: badge })] : [])),
    ),
  );
  const openList = [...tabs.values()];
  $("open-sec").hidden = !openList.length;
  $("open").replaceChildren(
    ...openList.map((t) =>
      el(
        "li",
        {},
        el("button", { className: "item", textContent: t.title || t.url, onclick: () => show(t.id) }),
        el("button", { className: "x", textContent: "✕", ariaLabel: "Đóng", onclick: () => (removeTab(t.id), renderHome()) }),
      ),
    ),
  );
  const recent = (await storage.local.get(RECENT))[RECENT] ?? [];
  $("recent-sec").hidden = !recent.length;
  $("recent").replaceChildren(
    ...recent.map((r) =>
      el("li", {}, el("button", { className: "item", textContent: r.title || r.url, onclick: () => (r.url ? createTab({ url: r.url }) : createTab({ url: `${READER}?t=${r.text}` })) })),
    ),
  );
}

/** One tab per app page: opening it again shows the open one. */
function openPage(path) {
  const url = root + path;
  const t = [...tabs.values()].find((x) => x.url.split("#")[0] === url);
  if (t) show(t.id);
  else createTab({ url });
}

let toastTimer = 0;
function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4000);
}

// ---------- start ----------

function hiddenFrame(src, kind) {
  return new Promise((ok, no) => {
    const f = el("iframe", { src });
    f.dataset.lhKind = kind;
    f.setAttribute("allow", "autoplay");
    f.addEventListener("load", () => ok(f), { once: true });
    f.addEventListener("error", () => no(new Error(`${src}: not loaded`)), { once: true });
    $("hidden").append(f);
  });
}

async function start() {
  const manifest = await (await fetch(`${root}manifest.json`)).json();
  pages = await (await fetch(`${root}app-pages.json`)).json();
  $("ver").textContent = `v${manifest.version}`;

  // the lookup popup over another app (Android), or its look in a browser: index.html#float=<text>
  const asked = /^#float(?:=(.*))?$/.exec(location.hash);
  popup = !!asked || !!(float && (await float.status().catch(() => null))?.popup);
  if (popup) document.documentElement.dataset.popup = "1";

  storage = await createStorage(persistence(), (changes, area) => host.storageChanged(changes, area));
  let off = null; // the offscreen frame
  host = createHost({
    manifest,
    root,
    storage,
    tabs: { list: () => [...tabs.values()].map(pub), get: (id) => pub(tabs.get(id)), create: createTab, update: updateTab, remove: removeTab },
    offscreen: {
      url: () => off?.src ?? null,
      create: async (url) => (off = await hiddenFrame(url, "offscreen")),
      close: () => (off?.remove(), (off = null)),
    },
    ui: {
      reload: () => location.reload(),
      badge: (text) => ((badge = text), active() || renderHome()),
      notify: ({ title, message }) => toast([title, message].filter(Boolean).join(" — ")),
      download: ({ url, filename }) => (save(fetch(url).then((r) => r.blob()), filename), 1),
      capture,
      ...("speechSynthesis" in window
        ? {
            tts: (text, o, onEvent) => {
              const u = new SpeechSynthesisUtterance(text);
              if (o.lang) u.lang = o.lang;
              if (o.rate) u.rate = o.rate;
              if (o.pitch) u.pitch = o.pitch;
              const v = o.voiceName && speechSynthesis.getVoices().find((x) => x.name === o.voiceName);
              if (v) u.voice = v;
              u.onstart = () => onEvent({ type: "start" });
              u.onend = () => onEvent({ type: "end" });
              u.onerror = (e) => onEvent(e.error === "interrupted" || e.error === "canceled" ? { type: "interrupted" } : { type: "error", errorMessage: e.error });
              speechSynthesis.cancel();
              speechSynthesis.speak(u);
            },
            ttsStop: () => speechSynthesis.cancel(),
            ttsVoices: () => speechSynthesis.getVoices().map((v) => ({ voiceName: v.name, lang: v.lang, remote: !v.localService })),
            ttsSpeaking: () => speechSynthesis.speaking,
          }
        : {}),
    },
  });

  // what every document of the app asks for (shim.js): its chrome, and the app's own services
  window.__lensHubApp = {
    join(win) {
      // a frame inside a tab's page belongs to that tab
      let w = win;
      let fe = w.frameElement;
      while (fe && !fe.dataset.lhKind && !fe.dataset.lhTab) {
        w = w.parent;
        fe = w.frameElement;
      }
      const tabId = fe?.dataset.lhTab ? Number(fe.dataset.lhTab) : null;
      const top = w === win; // the tab's own document
      const kind = fe?.dataset.lhKind ?? (win.location.href.startsWith(`${READER}?`) ? "content" : "page");
      const link = host.connect({
        kind,
        tabId,
        url: () => {
          try {
            return kind === "content" ? String(win.__lhLocation?.href ?? win.location.href) : win.location.href;
          } catch {
            return "";
          }
        },
      });
      if (tabId != null && top) win.addEventListener("hashchange", () => syncTab(tabId));
      return {
        chrome: link.chrome,
        dispose: link.dispose,
        kind,
        tabId,
        tabTop: tabId != null ? w : null,
        root,
        native,
        open: (url, o = {}) => void open(url, { ...o, from: tabId }),
        external,
        fetchPage,
        save,
        setTab: (patch) => tabId != null && top && syncTab(tabId, patch),
      };
    },
  };

  // touch has no modifier key: looking a word up = tapping it (a short stop of the pointer) or selecting text
  if ((await storage.sync.get("m:core"))["m:core"] === undefined && matchMedia("(pointer: coarse)").matches) {
    await storage.sync.set({ "m:core": { hoverKey: "none" } });
  }

  await hiddenFrame(`${root}background.html`, "background");

  $("go").addEventListener("submit", (e) => {
    e.preventDefault();
    const what = parseInput($("q").value);
    if (!what) return;
    $("q").value = "";
    if (what.url) createTab({ url: what.url });
    else openText(what.text);
  });
  $("paste").addEventListener("click", async () => {
    try {
      $("q").value = await navigator.clipboard.readText();
    } catch {
      toast("Không đọc được bộ nhớ tạm — hãy dán bằng tay");
    }
  });
  $("b-back").addEventListener("click", goBack);
  $("b-ext").addEventListener("click", () => active() && external(active().url));
  if (popup) {
    // the sheet's bar: ⤢ = this text in the app itself, ✕ / a tap outside the sheet / back = away
    Object.assign($("b-home"), { textContent: "⤢", ariaLabel: "Mở trong app" });
    $("b-home").addEventListener("click", async () => {
      const text = (await storage.session.get(FLOAT))[FLOAT]?.text ?? "";
      if (float) float.openApp({ text }).catch(() => {});
    });
    $("b-close").addEventListener("click", hidePopup);
    document.body.addEventListener("click", (e) => e.target === document.body && hidePopup());
    App.addListener("backButton", hidePopup).catch(() => {});
    float?.addListener("lookup", ({ text } = {}) => floatLookup(text)).catch(() => {});
  } else {
    $("b-home").addEventListener("click", () => show(null));
    $("b-close").addEventListener("click", () => active() && removeTab(active().id));
    // Android back: previous page of the tab → home → leave the app
    App.addListener("backButton", () => {
      if (!goBack()) App.minimizeApp?.().catch(() => App.exitApp?.());
    }).catch(() => {});
  }
  // Android: the popup is a second web view on the same store — back on screen, take what the other one saved
  if (android) {
    App.addListener("resume", () => {
      storage.reload().catch(() => {});
      renderFloat();
    }).catch(() => {});
  }

  // Android: text from another app — "Lens Hub" on a text selection or in the share sheet (native/android/java)
  if (android && !popup) {
    let last = { text: "", at: 0 };
    registerPlugin("LensShare")
      .addListener("shared", ({ text } = {}) => {
        const what = parseInput(text);
        if (!what || (last.text === text && Date.now() - last.at < 3000)) return;
        last = { text, at: Date.now() };
        if (what.url) createTab({ url: what.url });
        else openText(what.text);
      })
      .catch(() => {});
  }

  await renderHome();
  document.body.dataset.ready = "1";
  if (asked) {
    history.replaceState(null, "", location.pathname);
    await floatLookup(decodeURIComponent(asked[1] ?? ""));
  }
  const deep = /^#open=(.+)$/.exec(location.hash)?.[1];
  if (deep) {
    history.replaceState(null, "", location.pathname);
    const path = decodeURIComponent(deep);
    if (!/^[a-z]+:|^\/\//i.test(path)) createTab({ url: root + path });
  }
}

start().catch((e) => {
  console.error("[Lens Hub app] start", e);
  document.body.append(el("pre", { className: "fatal", textContent: `Lens Hub không khởi động được:\n${e?.stack ?? e}` }));
});
