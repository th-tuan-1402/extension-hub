// Highlight module — content side (every frame).
//
// Records live in the store module (see FEATURES.md › Data model):
//   highlight.items  key = normalized top-page URL, frame = normalized frame URL ("" = top frame)
//   highlight.pages  id = key = normalized top-page URL (bookmark, tags, page note, AI summary)
// Each frame anchors only its own items (TextQuote + TextPosition over textmodel.js text) and
// re-anchors when its marks disappear (page re-render, furigana on/off) or when content arrives.
import { ICONS } from "../../core/icons.js";
import { describe, locate } from "./anchor.js";
import { buildModel, rangeToOffsets, segments, wrap, unwrap, marksText, MARK_TAG, UI_ATTR } from "./textmodel.js";
import { matchesPattern, normalizeUrl, siteOf } from "./url.js";
import { createToolbar } from "./toolbar.js";
import { createSidebar } from "./sidebar.js";
import { ICON } from "./ui.js";

export const ITEMS = "highlight.items";
export const PAGES = "highlight.pages";
const STYLE_ID = "lens-hub-highlight-style";
const LAST_KEY = "highlight:last";
const EDITABLE = "input,textarea,select,[contenteditable]:not([contenteditable='false'])";
// In-page events for other modules of the same content script (docs/MODULES.md › Highlight events):
const EV_RENDERED = "lens-hub:hl-rendered"; // highlight → page: { key, frame, ids } — the highlights anchored in this frame
const EV_REQUEST = "lens-hub:hl-request"; // page → highlight: { op: "state" | "create" | "jump", id?, done(result) }
const EV_ACTION = "lens-hub:hl-action"; // highlight → page: { module, act, rec } — a button of meta.highlightActions

let instance = null;
export default { init, destroy: () => instance?.destroy() };

function frameIndex() {
  try {
    if (window === window.top) return 0;
    const fs = window.parent.frames;
    for (let i = 0; i < fs.length; i++) if (fs[i] === window) return i;
  } catch {}
  return -1;
}

function css(s) {
  return `
${MARK_TAG}{all:unset;background-color:var(--lh-c,#ffe066);color:#1a1a1a;border-radius:2px;cursor:pointer;
  -webkit-box-decoration-break:clone;box-decoration-break:clone}
${MARK_TAG}[data-s="underline"]{background:none;color:inherit;border-bottom:3px solid var(--lh-c,#ffe066)}
${MARK_TAG}.lh-flash{outline:3px solid #ff7a00;outline-offset:2px;transition:outline-color .6s}
${s.noteIcon ? `${MARK_TAG}[data-note-end]::after{content:"✎";font-size:.7em;vertical-align:super;margin-left:1px;color:#c8372d;opacity:.85}` : ""}
img[data-lh-img]{outline:4px solid var(--lh-c,#ffe066)!important;outline-offset:2px}
`;
}

/** Don't block the other modules' start: boot in the background. */
function init(ctx) {
  boot(ctx).catch((e) => console.debug("[Lens Hub] highlight", e));
}

const TINY = 2500; // px² — tracking pixels / hidden frames wait until they get a real size

function whenSized() {
  if (window === window.top || innerWidth * innerHeight >= TINY) return Promise.resolve();
  return new Promise((ok) => {
    const f = () => {
      if (innerWidth * innerHeight < TINY) return;
      removeEventListener("resize", f);
      ok();
    };
    addEventListener("resize", f);
  });
}

async function boot(ctx) {
  await whenSized();
  let settings = ctx.settings;
  let where = null; // { key, url, title, frame, tabId, frameId, quick }
  let alive = false;
  let quick = false;
  let last = { color: settings.colors[0], style: "highlight" };
  const items = new Map(); // id → record (this frame)
  const rendered = new Map(); // id → { marks: Element[], img?: Element, rec }
  const orphans = new Set();
  let pageEnsured = false;
  let selfMutating = false;
  let reconcileTimer = 0;
  let lastOrphanTry = 0;
  let orphanTries = 0; // retries for highlights not found yet (content still loading) back off
  const orphanDelay = () => Math.min(30000, 1500 * 2 ** Math.floor(orphanTries / 8));
  let reported = "";
  let toolbarFor = null; // id of the highlight the toolbar edits
  let sidebar = null;

  // ---------- identity ----------

  async function locateMe() {
    where = await ctx.call("whereAmI", { index: frameIndex(), href: location.href, title: document.title });
    quick = !!where.quick;
    return where;
  }
  const store = (m, p) => ctx.callModule("store", m, p);
  const disabledHere = () => (settings.disabledSites ?? []).some((p) => matchesPattern(where?.url ?? location.href, p));

  try {
    const st = await chrome.storage.local.get(LAST_KEY);
    if (st[LAST_KEY]?.color) last = st[LAST_KEY];
  } catch {}

  await locateMe();

  // ---------- style ----------

  function applyStyle() {
    let el = document.getElementById(STYLE_ID);
    if (!el) {
      el = document.createElement("style");
      el.id = STYLE_ID;
      (document.head || document.documentElement).append(el);
    }
    el.textContent = css(settings);
  }

  // ---------- rendering ----------

  function decorate(el, rec) {
    el.dataset.lh = rec.id;
    el.style.setProperty("--lh-c", rec.color || settings.colors[0]);
    if (el.localName !== MARK_TAG) return; // page images keep their own title
    if (rec.style === "underline") el.dataset.s = "underline";
    else delete el.dataset.s;
    if (rec.note) el.title = rec.note;
    else el.removeAttribute("title");
  }

  function decorateAll(entry, rec) {
    entry.marks.forEach((m) => decorate(m, rec));
    entry.marks.forEach((m) => delete m.dataset.noteEnd);
    if (rec.note && entry.marks.length) entry.marks.at(-1).dataset.noteEnd = "";
    if (entry.img) decorate(entry.img, rec);
    entry.rec = rec;
  }

  function mutate(fn) {
    selfMutating = true;
    try {
      return fn();
    } finally {
      observer.takeRecords();
      selfMutating = false;
    }
  }

  function findImage(src) {
    for (const img of document.images) if (img.currentSrc === src || img.src === src) return img;
    return null;
  }

  function renderOne(rec, model) {
    if (rec.kind === "image") {
      const img = findImage(rec.image?.src);
      if (!img) return false;
      img.dataset.lhImg = rec.id;
      const entry = { marks: [], img, rec };
      decorateAll(entry, rec);
      img.dataset.lh = rec.id;
      rendered.set(rec.id, entry);
      return true;
    }
    return wrapHit(rec, locateRec(rec, model), model);
  }

  const locateRec = (rec, model) => locate(model.text, { exact: rec.text, prefix: rec.prefix, suffix: rec.suffix, start: rec.start, end: rec.end });

  function wrapHit(rec, hit, model) {
    if (!hit) return false;
    const marks = mutate(() => wrap(segments(model, hit.start, hit.end), (m) => decorate(m, rec)));
    if (!marks.length) return false;
    const entry = { marks, rec };
    decorateAll(entry, rec);
    rendered.set(rec.id, entry);
    return true;
  }

  function unrender(id) {
    const entry = rendered.get(id);
    if (!entry) return;
    mutate(() => {
      for (const m of entry.marks) unwrap(m);
      if (entry.img) {
        delete entry.img.dataset.lhImg;
        delete entry.img.dataset.lh;
        entry.img.style.removeProperty("--lh-c");
      }
    });
    rendered.delete(id);
  }

  function intact(entry, rec) {
    if (entry.img) return entry.img.isConnected;
    if (!entry.marks.every((m) => m.isConnected)) return false;
    const strip = (s) => (s ?? "").replace(/\s+/g, "");
    return strip(marksText(entry.marks)) === strip(rec.text);
  }

  const anchorChanged = (a, b) => a.text !== b.text || a.start !== b.start || a.end !== b.end || a.image?.src !== b.image?.src;

  /** Make the DOM match `items`. Cheap when nothing changed. */
  function reconcile() {
    if (!alive) return;
    for (const id of [...rendered.keys()]) if (!items.has(id)) unrender(id);
    let model = null;
    const todo = [];
    for (const rec of items.values()) {
      const entry = rendered.get(rec.id);
      if (entry && intact(entry, entry.rec) && !anchorChanged(entry.rec, rec)) {
        if (entry.rec.updatedAt !== rec.updatedAt) decorateAll(entry, rec);
        orphans.delete(rec.id);
        continue;
      }
      if (entry) unrender(rec.id);
      todo.push(rec);
    }
    const done = (rec, ok) => (ok ? orphans.delete(rec.id) : orphans.add(rec.id));
    if (todo.length) {
      // Wrapping never changes the visible text, only splits nodes: locate everything on one model,
      // then wrap from the end of the page backwards so earlier offsets stay valid. Overlapping
      // highlights are wrapped afterwards (oldest first) on a fresh model, nesting inside the others.
      model = buildModel();
      const hits = [];
      const later = [];
      for (const rec of todo) {
        if (rec.kind === "image") done(rec, renderOne(rec, model));
        else hits.push({ rec, hit: locateRec(rec, model) });
      }
      hits.sort((a, b) => (b.hit?.start ?? -1) - (a.hit?.start ?? -1));
      let boundary = Infinity;
      for (const { rec, hit } of hits) {
        if (!hit) done(rec, false);
        else if (hit.end <= boundary) {
          done(rec, wrapHit(rec, hit, model));
          boundary = hit.start;
        } else later.push(rec);
      }
      later.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
      for (const rec of later) done(rec, renderOne(rec, buildModel()));
    }
    report();
  }

  function scheduleReconcile(ms = 250) {
    clearTimeout(reconcileTimer);
    reconcileTimer = setTimeout(reconcile, ms);
  }

  function report() {
    const anchored = [...rendered.keys()].sort((a, b) => Number(a > b) - Number(a < b));
    const orph = [...orphans].sort((a, b) => Number(a > b) - Number(a < b));
    const sig = anchored.join(",") + "|" + orph.join(",");
    if (sig === reported) return;
    reported = sig;
    emitRendered();
    ctx.call("frameState", { frame: where.frame, anchored, orphans: orph }).catch(() => {});
    if (ctx.isTop) sidebar?.refreshStatus();
  }

  const stateOf = () => ({ key: where.key, frame: where.frame, ids: alive ? [...rendered.keys()] : [] });
  const emitRendered = () => document.dispatchEvent(new CustomEvent(EV_RENDERED, { detail: stateOf() }));

  async function load() {
    const list = await store("list", { collection: ITEMS, key: where.key });
    items.clear();
    for (const r of list) if ((r.frame ?? "") === where.frame) items.set(r.id, r);
    reconcile();
    sidebar?.refresh();
  }

  // ---------- page changes: marks removed (re-render, furigana), new content ----------

  const observer = new MutationObserver((records) => {
    if (selfMutating || !alive) return;
    let lost = false;
    let added = false;
    for (const rec of records) {
      for (const n of rec.removedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.localName === MARK_TAG || n.querySelector?.(`${MARK_TAG},img[data-lh-img]`) || n.dataset?.lhImg) lost = true;
      }
      if (!added && orphans.size) for (const n of rec.addedNodes) if (n.nodeType === 1 || n.nodeType === 3) added = true;
    }
    if (lost) scheduleReconcile(120);
    else if (added && Date.now() - lastOrphanTry > orphanDelay()) {
      lastOrphanTry = Date.now();
      orphanTries++;
      scheduleReconcile(400);
    }
  });

  // ---------- store writes ----------

  async function ensurePage() {
    if (pageEnsured) return;
    pageEnsured = true;
    const cur = await store("get", { collection: PAGES, id: where.key });
    const title = ctx.isTop ? document.title : where.title;
    if (!cur) {
      await store("put", {
        collection: PAGES,
        record: { id: where.key, key: where.key, url: where.url, title, site: siteOf(where.url), bookmarked: false, tags: [], note: "" },
      });
    } else if (title && cur.title !== title && ctx.isTop) {
      await store("patch", { collection: PAGES, id: where.key, patch: { title } });
    }
  }

  async function savePage(patch) {
    const cur = await store("get", { collection: PAGES, id: where.key });
    if (cur) return store("patch", { collection: PAGES, id: where.key, patch });
    return store("put", {
      collection: PAGES,
      record: { id: where.key, key: where.key, url: where.url, title: ctx.isTop ? document.title : where.title, site: siteOf(where.url), bookmarked: false, tags: [], note: "", ...patch },
    });
  }

  function remember(color, style) {
    last = { color, style };
    chrome.storage.local.set({ [LAST_KEY]: last }).catch(() => {});
  }

  function selectionRange() {
    const sel = getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const el = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    if (!el || el.closest(`[${UI_ATTR}]`) || el.closest(EDITABLE)) return null;
    return range;
  }

  /** Highlight the current selection. Returns the new record (or null). */
  async function createFromSelection({ color = last.color, style = last.style, note = "" } = {}) {
    const range = selectionRange();
    if (!range) return null;
    let model;
    let off;
    try {
      model = buildModel();
      off = rangeToOffsets(model, range);
    } catch {
      return null;
    }
    if (!off || !model.text.slice(off.start, off.end).trim()) return null;
    const sel = describe(model.text, off.start, off.end);
    const rec = {
      id: crypto.randomUUID(),
      key: where.key,
      url: where.url,
      title: ctx.isTop ? document.title : where.title,
      frame: where.frame,
      kind: "text",
      text: sel.exact,
      prefix: sel.prefix,
      suffix: sel.suffix,
      start: sel.start,
      end: sel.end,
      color,
      style,
      note,
      tags: [],
      createdAt: Date.now(),
      updatedAt: 0,
    };
    getSelection().removeAllRanges();
    items.set(rec.id, rec);
    renderOne(rec, model); // optimistic: show it right away
    remember(color, style);
    const saved = await store("put", { collection: ITEMS, record: rec });
    items.set(saved.id, saved);
    const entry = rendered.get(saved.id);
    if (entry) entry.rec = saved;
    report();
    ensurePage().catch(() => {});
    return saved;
  }

  async function createImage(src) {
    const img = findImage(src);
    if (!img) return null;
    const rec = {
      id: crypto.randomUUID(),
      key: where.key,
      url: where.url,
      title: ctx.isTop ? document.title : where.title,
      frame: where.frame,
      kind: "image",
      text: img.alt || "",
      image: { src, alt: img.alt || "", width: img.naturalWidth, height: img.naturalHeight },
      color: last.color,
      style: "highlight",
      note: "",
      tags: [],
    };
    const saved = await store("put", { collection: ITEMS, record: rec });
    items.set(saved.id, saved);
    renderOne(saved);
    report();
    ensurePage().catch(() => {});
    return saved;
  }

  async function update(id, patch) {
    const saved = await store("patch", { collection: ITEMS, id, patch });
    items.set(id, saved);
    const entry = rendered.get(id);
    if (entry) decorateAll(entry, saved);
    return saved;
  }

  async function removeItem(id) {
    items.delete(id);
    unrender(id);
    orphans.delete(id);
    report();
    await store("remove", { collection: ITEMS, id });
  }

  // ---------- toolbar ----------

  // buttons other modules declare in their meta (board: hold a string, pin to the board); a click is an EV_ACTION event
  const EXTRA = Object.values(ctx.meta ?? {}).flatMap((m) => (m.highlightActions ?? []).map((a) => ({ ...a, module: m.id })));
  const emitAction = (x, rec) => document.dispatchEvent(new CustomEvent(EV_ACTION, { detail: { module: x.module, act: x.act, rec } }));

  const rectOf = (id) => {
    const e = rendered.get(id);
    const el = e?.img ?? e?.marks[0];
    if (!el) return null;
    const a = el.getBoundingClientRect();
    const b = (e.marks.at(-1) ?? el).getBoundingClientRect();
    return { left: Math.min(a.left, b.left), right: Math.max(a.right, b.right), top: a.top, bottom: b.bottom, width: Math.max(a.right, b.right) - Math.min(a.left, b.left), height: b.bottom - a.top };
  };

  const toolbar = createToolbar({
    colors: () => settings.colors,
    current: () => last,
    async onPick(color, style) {
      if (toolbar.mode === "edit" && toolbarFor) {
        const id = toolbarFor;
        await update(id, { color, style });
        remember(color, style);
        toolbar.showEdit(rectOf(id), items.get(id));
      } else {
        await createFromSelection({ color, style });
        toolbar.hide();
      }
    },
    async onNote() {
      if (toolbar.mode === "edit" && toolbarFor) return toolbar.openNote(items.get(toolbarFor)?.note ?? "");
      const rec = await createFromSelection();
      if (!rec) return toolbar.hide();
      toolbarFor = rec.id;
      toolbar.showEdit(rectOf(rec.id), rec);
      toolbar.openNote("");
    },
    async onCopy() {
      const text = toolbar.mode === "edit" && toolbarFor ? items.get(toolbarFor)?.text : getSelection().toString();
      await copyText(text ?? "");
      toolbar.hide();
    },
    async onDelete() {
      if (toolbarFor) await removeItem(toolbarFor);
      toolbar.hide();
    },
    async onSaveNote(text) {
      if (toolbarFor && items.has(toolbarFor)) await update(toolbarFor, { note: text.trim() });
    },
    extra: () => EXTRA,
    async onExtra(x) {
      const rec = toolbar.mode === "edit" && toolbarFor ? items.get(toolbarFor) : await createFromSelection();
      toolbar.hide();
      if (rec) emitAction(x, rec);
    },
  });

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute(UI_ATTR, "");
      ta.style.cssText = "position:fixed;opacity:0;top:0;left:0";
      document.documentElement.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
  }

  function showPicker() {
    const range = selectionRange();
    if (!range) return false;
    toolbarFor = null;
    toolbar.showNew(range.getBoundingClientRect());
    return true;
  }

  // ---------- page events ----------

  /** Is the modifier from settings.selectKey held? ("none" → always) */
  const keyHeld = (e) =>
    ({ none: true, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey })[settings.selectKey ?? "none"] ?? true;

  const onMouseUp = (e) => {
    if (!alive || e.button !== 0 || toolbar.contains(e.target) || sidebar?.contains(e.target)) return;
    const held = keyHeld(e);
    setTimeout(() => {
      if (!selectionRange()) return;
      if (quick) createFromSelection(); // quick mode ignores selectKey
      else if (settings.showToolbar && held) showPicker();
    }, 10);
  };
  // Keyboard selection (Shift+arrows, …): with a selectKey set, the toolbar shows when that key is
  // held as the selecting key is released.
  const SELECT_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
  const onKeyUp = (e) => {
    if (!alive || quick || !settings.showToolbar || (settings.selectKey ?? "none") === "none") return;
    if (!SELECT_KEYS.has(e.key) || !keyHeld(e) || toolbar.contains(e.target) || sidebar?.contains(e.target)) return;
    setTimeout(() => selectionRange() && showPicker(), 10);
  };
  const onMouseDown = (e) => {
    if (toolbar.mode && !toolbar.contains(e.target)) toolbar.hide();
  };
  const onClick = (e) => {
    if (!alive || e.button !== 0) return;
    const mark = e.target.closest?.(`${MARK_TAG}[data-lh],img[data-lh-img]`);
    if (!mark || !getSelection().isCollapsed) return;
    const id = mark.dataset.lh;
    if (!items.has(id)) return;
    toolbarFor = id;
    toolbar.showEdit(rectOf(id), items.get(id));
  };
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    if (toolbar.mode) toolbar.hide();
    else if (quick) ctx.call("setQuick", { on: false }).catch(() => {});
  };
  const onSelChange = () => {
    if (toolbar.mode === "new" && !toolbar.noteOpen && getSelection().isCollapsed) toolbar.hide();
  };
  /** Another module asks (same content script, so `done` is a plain callback). */
  const onRequest = (e) => {
    const d = e.detail;
    if (!d || typeof d.done !== "function") return;
    if (d.op === "state") d.done(stateOf());
    else if (d.op === "jump") d.done(jump(d.id));
    else if (d.op === "create") createFromSelection(d.opts ?? {}).then(d.done, () => d.done(null));
  };
  const LISTENERS = [
    ["mouseup", onMouseUp, true],
    ["mousedown", onMouseDown, true],
    ["click", onClick, true],
    ["keydown", onKey, true],
    ["keyup", onKeyUp, true],
    ["selectionchange", onSelChange, false],
    [EV_REQUEST, onRequest, false],
  ];

  // ---------- jump / flash ----------

  function jump(id) {
    const e = rendered.get(id);
    const el = e?.img ?? e?.marks[0];
    if (!el) return false;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const all = e.img ? [e.img] : e.marks;
    all.forEach((m) => m.classList.add("lh-flash"));
    setTimeout(() => all.forEach((m) => m.classList.remove("lh-flash")), 1600);
    return true;
  }

  // ---------- quick mode ----------

  let pill = null;
  function setQuickLocal(on) {
    quick = !!on;
    if (!ctx.isTop) return;
    if (quick && !pill) {
      pill = document.createElement("div");
      pill.setAttribute(UI_ATTR, "");
      pill.className = "lens-hub-hl-pill";
      pill.textContent = "Highlight nhanh đang bật — bôi đen là tô · Esc để tắt";
      pill.style.cssText =
        "all:initial;position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483646;background:#1f1f1f;color:#fff;" +
        "font:12px/1.4 system-ui,sans-serif;padding:6px 12px;border-radius:999px;box-shadow:0 4px 14px rgb(0 0 0/.3);pointer-events:none;opacity:.92";
      document.documentElement.append(pill);
    } else if (!quick && pill) {
      pill.remove();
      pill = null;
    }
  }

  // ---------- bookmark / sidebar / library ----------

  async function toggleBookmark() {
    const cur = await store("get", { collection: PAGES, id: where.key });
    const on = !cur?.bookmarked;
    await savePage({ bookmarked: on });
    toast(on ? "Đã lưu trang (bookmark)" : "Đã bỏ lưu trang");
    return on;
  }

  function toast(text) {
    if (!ctx.isTop) return;
    const t = document.createElement("div");
    t.setAttribute(UI_ATTR, "");
    t.textContent = text;
    t.style.cssText =
      "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483646;background:#1f1f1f;color:#fff;font:13px/1.4 system-ui,sans-serif;" +
      "padding:8px 14px;border-radius:8px;box-shadow:0 4px 14px rgb(0 0 0/.3)";
    document.documentElement.append(t);
    setTimeout(() => t.remove(), 1800);
  }

  function getSidebar() {
    sidebar ??= createSidebar({
      ctx,
      store,
      settings: () => settings,
      where: () => where,
      savePage,
      toggleBookmark,
      jump: async (rec) => ((rec.frame ?? "") === where.frame ? jump(rec.id) : ctx.call("jump", { id: rec.id, frame: rec.frame })),
      update: (id, patch) => (items.has(id) ? update(id, patch) : store("patch", { collection: ITEMS, id, patch })),
      remove: (id) => (items.has(id) ? removeItem(id) : store("remove", { collection: ITEMS, id })),
      copyText,
      extra: () => EXTRA,
      onExtra: (x, rec) => emitAction(x, rec),
      pageText: () => (document.body?.innerText ?? "").slice(0, settings.aiMaxChars || 24000),
    });
    return sidebar;
  }

  // ---------- wiring: messages, events, settings, shortcuts, menu ----------

  const on = (method, fn) => ctx.onMessage(method, (p) => (alive ? fn(p ?? {}) : undefined));
  on("quick", ({ on }) => setQuickLocal(on));
  on("jump", ({ id }) => jump(id));
  on("highlightSelection", () => createFromSelection().then((r) => !!r));
  on("highlightImage", ({ src }) => createImage(src).then((r) => !!r));
  on("reload", () => relocate());
  if (ctx.isTop) {
    on("sidebar", (p) => getSidebar().toggle(p.open));
    on("bookmark", () => toggleBookmark());
    on("frameStateChanged", () => sidebar?.refreshStatus());
  }

  ctx.onEvent("store:changed", ({ collection }) => {
    if (!alive) return;
    if (collection === ITEMS || collection == null) loadSoon();
    if (collection === PAGES || collection === ITEMS || collection == null) sidebar?.refresh();
  });
  let loadTimer = 0;
  function loadSoon() {
    clearTimeout(loadTimer);
    loadTimer = setTimeout(() => load().catch(() => {}), 60);
  }

  ctx.onSettings((s) => {
    settings = s;
    if (disabledHere()) return stop();
    if (!alive) return start();
    applyStyle();
    toolbar.refresh();
  });

  const key = (id, fn) => ctx.shortcuts.on(id, () => (alive ? fn() : undefined));
  key("same", () => createFromSelection());
  key("pick", () => showPicker());
  key("quick", () => ctx.call("setQuick", { on: !quick }));
  key("sidebar", () => (ctx.isTop ? getSidebar().toggle() : ctx.call("toggleSidebar")));
  key("bookmark", () => toggleBookmark());
  key("library", () => ctx.call("openLibrary"));

  if (ctx.isTop) {
    ctx.menu.add({
      id: "quick",
      label: "Highlight nhanh (bôi đen là tô)",
      short: "Tô nhanh",
      icon: ICONS.highlight,
      type: "toggle",
      order: 40,
      get: () => quick,
      set: (on) => ctx.call("setQuick", { on }),
    });
    ctx.menu.add({ id: "sidebar", label: "Sidebar highlight của trang", short: "Sidebar", icon: ICONS.sidebar, type: "action", order: 41, run: () => getSidebar().toggle(true) });
    ctx.menu.add({
      id: "bookmark",
      label: "Lưu trang (bookmark)",
      short: "Lưu trang",
      icon: ICON.star,
      type: "toggle",
      order: 42,
      get: async () => !!(await store("get", { collection: PAGES, id: where.key }))?.bookmarked,
      set: async (on) => {
        const cur = await store("get", { collection: PAGES, id: where.key });
        if (!!cur?.bookmarked !== on) await toggleBookmark();
      },
    });
    ctx.menu.add({ id: "library", label: "Thư viện highlight", short: "Thư viện", icon: ICON.library, type: "action", order: 43, run: () => ctx.call("openLibrary") });
  }

  // ---------- SPA navigation (top frame polls; iframes are told to reload) ----------

  let lastHref = location.href;
  const navTimer = ctx.isTop
    ? setInterval(() => {
        if (!alive || location.href === lastHref) return;
        const before = normalizeUrl(lastHref);
        lastHref = location.href;
        if (normalizeUrl(lastHref) !== before) ctx.call("navigated").catch(() => {});
      }, 1000)
    : 0;

  async function relocate() {
    if (!alive) return;
    for (const id of [...rendered.keys()]) unrender(id);
    items.clear();
    orphans.clear();
    pageEnsured = false;
    reported = "";
    orphanTries = 0;
    await locateMe();
    setQuickLocal(quick);
    await load();
  }

  // ---------- start / stop (module switch, disabled websites) ----------

  async function start() {
    if (alive || disabledHere()) return;
    alive = true;
    applyStyle();
    observer.observe(document.documentElement, { childList: true, subtree: true });
    for (const [t, fn, cap] of LISTENERS) document.addEventListener(t, fn, cap);
    setQuickLocal(quick);
    await load();
  }

  function stop() {
    if (!alive) return;
    alive = false;
    emitRendered(); // nothing anchored any more
    observer.disconnect();
    clearTimeout(reconcileTimer);
    for (const id of [...rendered.keys()]) unrender(id);
    orphans.clear();
    reported = "";
    for (const [t, fn, cap] of LISTENERS) document.removeEventListener(t, fn, cap);
    document.getElementById(STYLE_ID)?.remove();
    toolbar.hide();
    sidebar?.destroy();
    sidebar = null;
    pill?.remove();
    pill = null;
  }
  instance = { destroy: stop };

  await start();
}
