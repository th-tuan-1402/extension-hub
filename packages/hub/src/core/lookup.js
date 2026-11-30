// The hub's ONE hover / selection listener. It builds a query and fans it out to
// the providers modules registered with ctx.lookup.provide(); results share one popup.
//
// query = {
//   key,            unique id of this lookup
//   text,           what to look up (dictionary form for Japanese words when known)
//   surface,        text as on the page
//   reading,        hiragana reading (Japanese, when known)
//   pos,            part of speech (Japanese, when known)
//   lang,           "ja" | "en"
//   sentence,       surrounding sentence (≤ 200 chars)
//   source,         "hover" | "select"
//   url, title      page
// }
import { createPopup } from "./popup.js";
import { call } from "./rpc.js";
import { META } from "./registry.meta.js";
import { setSettings } from "./settings.js";
import { detectLang, langHint, LATIN_WORD, jaSegmentAt } from "./lang.js";
import { isViewTree, toNode } from "../../../shared/src/viewtree.js";

const SENTENCE_END = /[。．！？!?\n]|\.(\s|$)/;
const EDITABLE = "input,textarea,select,[contenteditable]:not([contenteditable='false'])";

export function createLookup(initialCore, isEnabled = () => true) {
  let cfg = initialCore;
  const providers = [];
  const popup = createPopup({
    hidden: () => cfg.hiddenParts ?? [],
    setHidden: (list) => setSettings("core", { hiddenParts: list }),
  });
  let pointer = { x: -1, y: -1 };
  let hoverTimer = 0;
  let seq = 0;

  // ---------- query building ----------

  function caretAt(x, y) {
    const p = document.caretPositionFromPoint?.(x, y);
    if (p) return { node: p.offsetNode, offset: p.offset };
    const r = document.caretRangeFromPoint?.(x, y);
    return r ? { node: r.startContainer, offset: r.startOffset } : null;
  }

  function charRect(node, i) {
    if (i < 0 || i >= node.data.length) return null;
    const r = document.createRange();
    r.setStart(node, i);
    r.setEnd(node, i + 1);
    return r.getBoundingClientRect();
  }

  /** Char index under the pointer (caret APIs return a gap; pick the char that contains x,y). */
  function charAt(node, offset, x, y) {
    for (const i of [offset, offset - 1]) {
      const rc = charRect(node, i);
      if (rc && x >= rc.left - 1 && x <= rc.right + 1 && y >= rc.top - 1 && y <= rc.bottom + 1) return i;
    }
    return -1;
  }

  /** Text around a node, joined across the furigana module's <furi-w> wrapper (rt excluded). */
  function textContext(node, offset) {
    if (node.parentElement?.closest("rt,rp")) return null;
    const wrap = node.parentElement?.closest("furi-w");
    if (!wrap) return { text: node.data, offset };
    let text = "";
    let abs = -1;
    const walker = document.createTreeWalker(wrap, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      if (t.parentElement.closest("rt,rp")) continue;
      if (t === node) abs = text.length + offset;
      text += t.data;
    }
    return abs < 0 ? null : { text, offset: abs };
  }

  function sentenceOf(text, i) {
    let a = i;
    let b = i;
    while (a > 0 && !SENTENCE_END.test(text.slice(a - 1, a + 1)) && i - a < 120) a--;
    while (b < text.length && !SENTENCE_END.test(text.slice(b, b + 2)) && b - i < 120) b++;
    return text.slice(a, Math.min(text.length, b + 1)).trim();
  }

  function base(lang, extra) {
    return { key: `${++seq}`, lang, url: location.href, title: document.title, ...extra };
  }

  async function jaWordAt(text, offset) {
    const a = Math.max(0, offset - 40);
    const piece = text.slice(a, offset + 40);
    try {
      return await call("furigana", "wordAt", { text: piece, offset: offset - a });
    } catch {
      return jaSegmentAt(piece, offset - a); // furigana (tokenizer) not installed / off: coarser words
    }
  }

  async function hoverAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || popup.contains(el) || el.closest(EDITABLE)) return;
    const pos = caretAt(x, y);
    if (!pos || pos.node?.nodeType !== Node.TEXT_NODE) return;
    const i = charAt(pos.node, pos.offset, x, y);
    if (i < 0) return;
    const ctxText = textContext(pos.node, i);
    if (!ctxText) return;
    const { text, offset } = ctxText;
    const ch = text[offset];
    const anchor = charRect(pos.node, i);
    let query;
    const lang = detectLang(ch, langHint(pos.node.parentElement));

    if (lang === "ja") {
      const w = await jaWordAt(text, offset);
      if (!w) return;
      query = base("ja", {
        text: w.basic || w.surface,
        surface: w.surface,
        reading: w.reading,
        pos: w.pos,
        sentence: sentenceOf(text, offset),
      });
    } else if (lang === "zh" || lang === "ko") {
      // no tokenizer for these yet: the character under the pointer (a selection gives whole words)
      query = base(lang, { text: ch, surface: ch, sentence: sentenceOf(text, offset) });
    } else if (lang) {
      let a = offset;
      let b = offset;
      while (a > 0 && LATIN_WORD.test(text[a - 1])) a--;
      while (b < text.length && LATIN_WORD.test(text[b])) b++;
      const word = text.slice(a, b).replace(/^['’-]+|['’-]+$/g, "");
      if (!word) return;
      // the whole word decides vi vs en (a Vietnamese word on an English page, and vice versa)
      const wl = detectLang(word, langHint(pos.node.parentElement));
      query = base(wl, { text: word.toLowerCase(), surface: word, sentence: sentenceOf(text, offset) });
    } else return;

    if (popup.isOpen() && popup.lastText === query.surface + "|" + query.sentence) return;
    run(query, anchor, "hover");
  }

  async function selectionLookup() {
    const sel = getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
    const text = sel.toString().trim();
    if (!text || text.length > 300) return;
    const anchorEl = sel.anchorNode?.nodeType === Node.TEXT_NODE ? sel.anchorNode.parentElement : sel.anchorNode;
    if (!anchorEl || anchorEl.closest(EDITABLE) || popup.contains(anchorEl)) return;
    const lang = detectLang(text, langHint(anchorEl));
    if (!lang) return;
    const range = sel.getRangeAt(0);
    let sentence = text;
    if (sel.anchorNode.nodeType === Node.TEXT_NODE) {
      const c = textContext(sel.anchorNode, sel.anchorOffset);
      if (c) sentence = sentenceOf(c.text, c.offset);
    }
    const query = base(lang, { text, surface: text, sentence });
    if (lang === "ja" && text.length <= 12) {
      const w = await jaWordAt(text, 0);
      if (w && w.surface === text) Object.assign(query, { text: w.basic || w.surface, reading: w.reading, pos: w.pos });
    } else if (lang !== "ja" && [...text].every((c) => LATIN_WORD.test(c))) {
      query.text = text.toLowerCase();
    }
    run(query, range.getBoundingClientRect(), "select");
  }

  // ---------- fan-out ----------

  function run(query, anchor, source) {
    const order = cfg.providerOrder ?? [];
    const rank = (p) => {
      const i = order.indexOf(p.module);
      return i < 0 ? order.length : i;
    };
    const list = providers
      .filter((p) => isEnabled(p.module) && (p.langs.includes("*") || p.langs.includes(query.lang)))
      .sort((a, b) => rank(a) - rank(b));
    const sections = list.map((p) => ({ key: `${p.module}:${p.id}`, module: p.module, label: p.label, css: p.css, parts: META[p.module]?.lookupParts ?? [] }));
    popup.open(query, anchor, sections, source);
    popup.lastText = query.surface + "|" + query.sentence;
    for (const p of list) {
      const key = `${p.module}:${p.id}`;
      Promise.resolve()
        .then(() => p.lookup(query))
        .then(
          // a provider may return a DOM node or a view-tree (JSON, packages/shared/src/viewtree.js)
          (node) => popup.fill(query.key, key, isViewTree(node) ? toNode(node) : (node ?? null)),
          (e) => popup.fail(query.key, key, e),
        );
    }
  }

  // ---------- triggers ----------

  const keyHeld = (e, key) => ({ shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, none: true })[key] ?? false;
  const modDown = (e) => keyHeld(e, cfg.hoverKey);

  function farFromAnchor(x, y) {
    const a = popup.anchor;
    if (!a) return true;
    return x < a.left - 40 || x > a.right + 40 || y < a.top - 40 || y > a.bottom + 40;
  }

  document.addEventListener(
    "mousemove",
    (e) => {
      pointer = { x: e.clientX, y: e.clientY };
      if (!cfg.lookupEnabled || popup.contains(e.target)) return;
      if (popup.isOpen() && popup.source === "hover" && !modDown(e) && farFromAnchor(e.clientX, e.clientY)) {
        popup.close();
      }
      if (!modDown(e)) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => hoverAt(pointer.x, pointer.y), cfg.hoverKey === "none" ? 400 : 60);
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && popup.isOpen()) return popup.close();
      if (!cfg.lookupEnabled || cfg.hoverKey === "none") return;
      const k = { shift: "Shift", alt: "Alt", ctrl: "Control" }[cfg.hoverKey];
      if (e.key === k && !e.repeat && pointer.x >= 0) hoverAt(pointer.x, pointer.y);
    },
    true,
  );

  document.addEventListener(
    "mousedown",
    (e) => {
      if (popup.isOpen() && !popup.contains(e.target)) popup.close();
    },
    true,
  );

  document.addEventListener(
    "mouseup",
    (e) => {
      if (!cfg.lookupEnabled || !cfg.selectLookup || e.button !== 0 || popup.contains(e.target)) return;
      if (!keyHeld(e, cfg.selectKey ?? "none")) return; // optional modifier for selection lookups
      setTimeout(selectionLookup, 0);
    },
    true,
  );

  addEventListener("scroll", () => popup.isOpen() && popup.source === "hover" && popup.close(), { passive: true });

  return {
    destroy: () => popup.destroy(),
    provide(p) {
      if (!p?.id || typeof p.lookup !== "function") throw new Error("provider needs id + lookup()");
      providers.push({ langs: ["*"], label: p.id, ...p });
    },
    update(s) {
      cfg = s;
      if (!cfg.lookupEnabled) popup.close();
      popup.refreshParts();
    },
    /** Shortcut "Tra từ vùng đang chọn": look up the current selection now. */
    selection: () => selectionLookup(),
    /** For tests / modules: run a lookup programmatically. */
    run: (query, anchor) => run(base(query.lang, query), anchor, "api"),
  };
}
