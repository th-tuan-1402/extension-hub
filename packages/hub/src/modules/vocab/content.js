// Vocab module — content side (every frame).
//  - popup section "Sổ từ": in the notebook? status · ＋ Lưu / Mới · Đang học · Đã thuộc / Bỏ
//  - shortcut + menu "Lưu từ đang chọn"
//  - marks notebook words on the page (marker.js) and records where they were seen
//  - top frame: panel "Từ trên trang này" (panel.js), menu items
// Does nothing heavy when the notebook is empty or marking is off: one chrome.storage.local read.
import { h } from "../../core/dom.js";
import { jaSegmentAt } from "../../core/lang.js";
import { ICONS } from "../../core/icons.js";
import { detectLang, langHint, LATIN_WORD } from "../../core/lang.js";
import { ITEMS, STATUSES, STATUS_LABEL, itemId, sentenceAround, clip } from "./model.js";
import { createMarker } from "./marker.js";
import { createPanel } from "./panel.js";
import { createCollector } from "./collector.js";
import { CANDIDATES } from "./collect.js";

const COUNT_KEY = "vocab:n";
const EDITABLE = "input,textarea,select,[contenteditable]:not([contenteditable='false'])";
const TINY = 2500; // px² — tracking pixels / hidden frames are not scanned until they get a real size
const svg = (body) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICON_SAVE = svg('<path d="M6 3h12v18l-6-4-6 4z"/><path d="M12 7v6M9 10h6"/>');
const ICON_NEW = svg('<path d="M12 3l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 8.3l5-.7z"/>');
const ICON_LIST = svg('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>');

const POPUP_CSS = `
.vb { display: flex; flex-direction: column; gap: 6px; }
.vb-row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.vb button { border: 1px solid var(--line); background: var(--chip); color: var(--fg); border-radius: 999px; padding: 0 10px;
  font-size: 12.5px; line-height: 22px; cursor: pointer; }
.vb button:disabled { opacity: .6; cursor: default; }
.vb button.vb-save { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
.vb button[aria-pressed="true"] { background: var(--fg); color: var(--bg); border-color: var(--fg); }
.vb button.vb-del { margin-left: auto; background: none; color: var(--muted); }
.vb-muted { color: var(--muted); font-size: 12px; }
.vb-mean { font-size: 13px; }
`;

let instance = null;
export default { init, destroy: () => instance?.stop() };

function init(ctx) {
  let settings = ctx.settings;
  const marker = createMarker({
    settings: () => settings,
    confirm: (cands) => ctx.call("jaConfirm", { cands }),
    onHits: (hits) => ctx.call("frameHits", { hits }).catch(() => {}),
    onSeen: (hits) => queueSeen(hits),
  });
  const panel = ctx.isTop
    ? createPanel({
        ctx,
        colors: () => settings.colors ?? {},
        setStatus: (id, status) => ctx.call("setStatus", { id, status }),
        jump: (id, n) => (marker.count(id) ? marker.jump(id, n) : ctx.call("jump", { id, n })),
        candidates: () => ctx.call("pageCandidates"),
        addCandidates: (ids) => ctx.call("addCandidates", { ids }),
        ignoreCandidates: (ids) => ctx.call("ignoreCandidates", { ids }),
        rescan: () => ctx.call("recollectTab"),
      })
    : null;
  let running = false; // marking active in this frame

  // ---------- notebook index → marker ----------

  async function loadIndex(fresh = false) {
    if (!running) return;
    const r = await ctx.call("index", { langs: settings.markLangs, statuses: settings.markStatuses, fresh });
    if (!running) return;
    marker.setItems(r.items);
    if (r.items.length && !marker.alive) marker.start();
  }

  async function startMarking() {
    if (running || settings.enabled === false || !settings.mark) return;
    running = true;
    await whenSized();
    if (!running) return;
    let n = null;
    try {
      n = (await chrome.storage.local.get(COUNT_KEY))[COUNT_KEY];
    } catch {}
    if (n === 0) return; // empty notebook: wait for a store:changed
    await loadIndex().catch(() => {});
  }

  function stopMarking() {
    running = false;
    marker.stop();
  }

  // ---------- sightings (debounced, once per page load per item) ----------

  let seenQueue = [];
  let seenTimer = 0;
  function queueSeen(hits) {
    seenQueue.push(...hits);
    clearTimeout(seenTimer);
    seenTimer = setTimeout(() => {
      const hitsNow = seenQueue;
      seenQueue = [];
      ctx.call("sight", { hits: hitsNow, url: location.href, title: document.title, top: ctx.isTop }).catch(() => {});
    }, 1500);
  }

  // ---------- saving ----------

  async function save(query, status) {
    const item = await ctx.call("save", { query, status });
    marker.markReported(item.id);
    return item;
  }

  /** Last non-empty selection of this frame (clicking the menu may collapse it). */
  let lastSel = null;
  const onSelChange = () => {
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const el = sel.anchorNode?.nodeType === 1 ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (!el || el.closest("[data-lh-ui]") || el.closest(EDITABLE)) return;
    lastSel = { range: sel.getRangeAt(0).cloneRange(), text: sel.toString(), at: Date.now() };
  };
  document.addEventListener("selectionchange", onSelChange);

  async function queryFromSelection() {
    const sel = getSelection();
    let range = null;
    let text = "";
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      range = sel.getRangeAt(0);
      text = sel.toString();
    } else if (lastSel && Date.now() - lastSel.at < 120000) {
      range = lastSel.range;
      text = lastSel.text;
    }
    text = text.trim();
    if (!range || !text || text.length > 120) return null;
    const node = range.startContainer;
    const el = node.nodeType === 1 ? node : node.parentElement;
    const lang = detectLang(text, langHint(el));
    if (!lang) return null;
    let sentence = text;
    if (node.nodeType === 3) {
      const ctxText = contextOf(node, range.startOffset);
      if (ctxText) sentence = sentenceAround(ctxText.text, ctxText.offset, ctxText.offset + text.length);
    }
    const q = { text, surface: text, lang, sentence, url: location.href, title: document.title, source: "select" };
    if (lang === "ja") await jaLemma(q);
    else if ([...text].every((c) => LATIN_WORD.test(c))) q.text = text.toLowerCase();
    return q;
  }

  /**
   * A selected Japanese word → its dictionary form, tokenized in its sentence (alone, 読み would be
   * the noun 読み; in 本を読みました it is the verb 読む). Phrases (several tokens) stay as selected.
   */
  async function jaLemma(q) {
    const surface = q.surface || q.text;
    if (!surface || surface.length > 12) return q;
    let text = q.sentence || surface;
    let at = text.indexOf(surface);
    if (at < 0) {
      text = surface;
      at = 0;
    }
    // furigana (tokenizer) not installed / off → Intl.Segmenter words (no reading, no dictionary form)
    const w = await ctx.callModule("furigana", "wordAt", { text, offset: at }).catch(() => jaSegmentAt(text, at));
    if (w && w.start === at && w.surface === surface) Object.assign(q, { text: w.basic || w.surface, reading: w.reading, pos: w.pos });
    else if (q.pos && q.text !== surface) {
      // the core's context-free guess did not survive the sentence check: keep the selection as a phrase
      Object.assign(q, { text: surface, reading: "", pos: "" });
    }
    return q;
  }

  /** Text of the enclosing block (furigana copies joined, readings excluded) around a text node. */
  function contextOf(node, offset) {
    const block = node.parentElement?.closest("p,li,td,th,h1,h2,h3,h4,h5,h6,blockquote,dd,dt,figcaption,div,section,article,body");
    if (!block) return { text: node.data, offset };
    let text = "";
    let abs = -1;
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t && text.length < 4000; t = w.nextNode()) {
      if (t.parentElement.closest("rt,rp,[data-lh-ui]")) continue;
      if (t === node) abs = text.length + offset;
      text += t.data;
    }
    return abs < 0 ? { text: node.data, offset } : { text, offset: abs };
  }

  async function saveSelection() {
    const q = await queryFromSelection();
    if (!q) return false;
    try {
      const item = await save(q, "new");
      toast(`Đã lưu vào sổ từ: ${item.text}`);
      return true;
    } catch (e) {
      toast(`Không lưu được: ${e?.message ?? e}`);
      return false;
    }
  }

  function toast(text) {
    const t = document.createElement("lens-hub-vocab-toast");
    t.setAttribute("data-lh-ui", "");
    t.textContent = text;
    t.style.cssText =
      "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483646;background:#1f1f1f;color:#fff;font:13px/1.4 system-ui,sans-serif;" +
      "padding:8px 14px;border-radius:8px;box-shadow:0 4px 14px rgb(0 0 0/.3)";
    (document.documentElement || document.body).append(t);
    setTimeout(() => t.remove(), 2200);
  }

  // ---------- popup section ----------

  function section(query, initial) {
    const root = h("div", { class: "vb" });
    let state = initial;
    const draw = () => {
      const item = state.item;
      if (!item) {
        root.replaceChildren(
          h(
            "div",
            { class: "vb-row", dataset: { part: "save" } },
            h("button", { class: "vb-save", title: "Lưu vào sổ từ (trạng thái “Mới”)", onclick: (e) => act(e, () => save(query, "new").then((it) => ({ item: it, pages: 1 }))) }, "＋ Lưu"),
            h("span", { class: "vb-muted" }, "Chưa có trong sổ từ"),
          ),
        );
        return;
      }
      root.replaceChildren(
        h(
          "div",
          { class: "vb-row", dataset: { part: "save" } },
          ...STATUSES.map((st) =>
            h(
              "button",
              { "aria-pressed": String(item.status === st), dataset: { st }, title: `Đặt trạng thái: ${STATUS_LABEL[st]}`, onclick: (e) => act(e, () => ctx.call("setStatus", { id: item.id, status: st }).then((it) => ({ ...state, item: it }))) },
              STATUS_LABEL[st],
            ),
          ),
          h("button", { class: "vb-del", title: "Bỏ khỏi sổ từ", onclick: (e) => act(e, () => ctx.call("remove", { id: item.id }).then(() => ({ item: null }))) }, "Bỏ"),
        ),
        h(
          "div",
          { dataset: { part: "info" } },
          item.meaning ? h("div", { class: "vb-mean" }, item.meaning) : null,
          h("div", { class: "vb-muted" }, [item.reading || item.ipa, item.hanviet ? item.hanviet.toUpperCase() : "", state.pages ? `gặp trên ${state.pages} trang` : ""].filter(Boolean).join(" · ")),
        ),
      );
    };
    async function act(e, fn) {
      e.stopPropagation();
      for (const b of root.querySelectorAll("button")) b.disabled = true;
      e.currentTarget.textContent = "…";
      try {
        state = await fn();
      } catch (err) {
        root.append(h("div", { class: "vb-muted" }, `Lỗi: ${err?.message ?? err}`));
      }
      draw();
    }
    draw();
    return root;
  }

  ctx.lookup.provide({
    id: "vocab",
    label: "Sổ từ",
    langs: ["*"],
    css: POPUP_CSS,
    async lookup(query) {
      if (!query?.text || query.text.length > 120) return null;
      const q = {
        text: query.text,
        surface: query.surface,
        reading: query.reading,
        pos: query.pos,
        lang: query.lang,
        sentence: clip(query.sentence ?? "", 240),
        url: query.url,
        title: query.title,
      };
      if (q.lang === "ja" && query.source === "select") await jaLemma(q);
      const res = await ctx.call("get", { id: itemId(q.lang, q.text) });
      return section(q, res);
    },
  });

  // ---------- messages, events, shortcuts, menu ----------

  // Frames holding a selection answer at once; the others answer "false" late, so the first reply
  // the background gets is from the frame that saved (if any).
  ctx.onMessage("saveSelection", async () => (await saveSelection()) || new Promise((ok) => setTimeout(() => ok(false), 1500)));
  ctx.onMessage("jump", ({ id, n }) => marker.jump(id, n));
  ctx.onMessage("recollect", () => collector.run(true).then(() => true));
  if (ctx.isTop) {
    ctx.onMessage("panel", () => panel.toggle());
    ctx.onMessage("hitsChanged", () => panel.isOpen() && panel.refresh());
    ctx.onMessage("candidatesChanged", () => panel.isOpen() && panel.refresh());
    ctx.onMessage("collected", (p) => collectedToast(p));
  }

  let reloadTimer = 0;
  ctx.onEvent("store:changed", ({ collection } = {}) => {
    if (collection === CANDIDATES && panel?.isOpen()) return panel.refresh();
    if (collection !== ITEMS && collection != null) return;
    if (panel?.isOpen()) panel.refresh();
    if (!running) return;
    clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => loadIndex(true).catch(() => {}), 120);
  });

  ctx.onSettings((s) => {
    const prev = settings;
    settings = s;
    if (s.enabled !== false && JSON.stringify(prev.rules) !== JSON.stringify(s.rules)) collector.schedule(300, true);
    if (s.enabled === false || !s.mark) return stopMarking();
    if (!running) {
      collector.schedule(500);
      return startMarking();
    }
    if (JSON.stringify(prev.markLangs) !== JSON.stringify(s.markLangs) || JSON.stringify(prev.markStatuses) !== JSON.stringify(s.markStatuses)) loadIndex(true).catch(() => {});
    marker.refreshStyle();
  });

  ctx.shortcuts.on("saveSelection", () => saveSelection());
  ctx.shortcuts.on("panel", () => (ctx.isTop ? panel.toggle() : ctx.call("togglePanel")));
  ctx.shortcuts.on("notebook", () => ctx.call("openNotebook"));

  if (ctx.isTop) {
    ctx.menu.add({ id: "panel", label: "Từ trên trang này", short: "Trên trang", icon: ICON_LIST, type: "action", order: 50, run: () => panel.toggle(true) });
    ctx.menu.add({
      id: "save",
      label: "Lưu từ đang chọn vào sổ",
      short: "Lưu từ",
      icon: ICON_SAVE,
      type: "action",
      order: 51,
      run: async () => {
        if (await saveSelection()) return;
        const ok = await ctx.call("saveSelectionInTab").catch(() => false);
        if (!ok) toast("Hãy bôi đen một từ / cụm từ trước.");
      },
    });
    ctx.menu.add({ id: "notebook", label: "Sổ từ", icon: ICONS.note, type: "action", order: 52, run: () => ctx.call("openNotebook") });
    ctx.menu.add({ id: "newWords", label: "Từ mới trên trang này (luật thu thập)", short: "Từ mới", icon: ICON_NEW, type: "action", order: 53, run: () => panel.toggle(true, "new") });
  }

  // SPA navigation: sightings count again; collection rules are evaluated again in every frame
  let lastHref = location.href;
  if (ctx.isTop)
    setInterval(() => {
      if (location.href === lastHref || settings.enabled === false) return;
      lastHref = location.href;
      marker.resetReported();
      setTimeout(() => ctx.call("recollectTab").catch(() => {}), 1000);
    }, 1500);

  // ---------- auto-collection by URL rules ----------

  const collector = createCollector({ ctx, settings: () => settings });

  /** "Đã thêm N từ (thẻ …) · Hoàn tác" — frames report separately, so additions are summed briefly. */
  let added = [];
  let addedTags = [];
  let addTimer = 0;
  function collectedToast(p) {
    added.push(...(p?.added ?? []));
    addedTags = [...new Set([...addedTags, ...(p?.tags ?? [])])];
    clearTimeout(addTimer);
    addTimer = setTimeout(() => {
      const list = added;
      const tags = addedTags;
      added = [];
      addedTags = [];
      if (!list.length) return;
      const t = document.createElement("lens-hub-vocab-toast");
      t.setAttribute("data-lh-ui", "");
      t.setAttribute("role", "status");
      t.style.cssText =
        "all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483646;background:#1f1f1f;color:#fff;font:13px/1.4 system-ui,sans-serif;" +
        "padding:8px 10px 8px 14px;border-radius:8px;box-shadow:0 4px 14px rgb(0 0 0/.3);display:flex;gap:10px;align-items:center;max-width:420px";
      const undo = document.createElement("button");
      undo.textContent = "Hoàn tác";
      undo.dataset.act = "undo";
      undo.style.cssText = "all:initial;font:600 13px system-ui,sans-serif;color:#ffb35c;cursor:pointer;padding:2px 4px";
      const msg = document.createElement("span");
      msg.textContent = `Đã thêm ${list.length} từ${tags.length ? ` (thẻ ${tags.join(", ")})` : ""}: ${list.slice(0, 5).map((x) => x.text).join(", ")}${list.length > 5 ? "…" : ""}`;
      undo.addEventListener("click", async () => {
        undo.disabled = true;
        await ctx.call("undoAuto", { ids: list.map((x) => x.id) }).catch(() => {});
        msg.textContent = `Đã hoàn tác ${list.length} từ`;
        undo.remove();
        setTimeout(() => t.remove(), 1500);
      });
      t.append(msg, undo);
      (document.documentElement || document.body).append(t);
      setTimeout(() => t.isConnected && t.remove(), 8000);
    }, 800);
  }

  instance = {
    stop() {
      stopMarking();
      collector.stop();
      panel?.destroy();
    },
  };

  if (settings.enabled !== false) {
    startMarking().catch((e) => console.debug("[Lens Hub] vocab", e));
    collector.schedule(1500);
  }
}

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
