// Finds notebook words in the frame's text and marks them (dotted underline by status), with an
// optional compact annotation (reading above Japanese words, IPA / Hán Việt after the word) drawn by
// CSS pseudo-elements — no text is added to the page, so selection, copy, the furigana module and
// the highlight module's text model are unaffected.
//
// Coexistence:
//  - furigana empties a text node and inserts a <furi-w> copy (kanji in <furi-b>, readings in <rt>).
//    The text model skips rt/rp and empty nodes, so the text is the same with furigana on or off.
//    Our mark element is NOT a lens-hub-* / [data-lh-ui] element, so furigana still adds ruby inside it.
//  - Marks that disappear (furigana off removes its copies, page re-render) are found again by the
//    next scan; intact marks are never re-wrapped (no DOM churn → no mutation loops).
import { buildLatinIndex, buildCjkIndex, matchLatin, findCjk, resolveOverlaps, sentenceAround, tokenConfirms, normalizeText } from "./model.js";

export const MARK = "lhv-m";
const STYLE_ID = "lens-hub-vocab-style";
const HTML_NS = "http://www.w3.org/1999/xhtml";
const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヵヶ]/;
const SKIP = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "TITLE", "RT", "RP",
  "IFRAME", "OBJECT", "EMBED", "CANVAS", "VIDEO", "AUDIO", "BUTTON", "CODE", "PRE", "KBD", "SAMP",
]);
const INLINE = new Set([
  "A", "ABBR", "B", "BDI", "BDO", "CITE", "DATA", "DFN", "EM", "FONT", "I", "LABEL", "MARK", "Q", "RUBY", "RB",
  "S", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR", "INS", "DEL",
]);

export function skipEl(el) {
  const tag = el.tagName;
  return (
    SKIP.has(tag) ||
    tag.startsWith("LENS-HUB-") ||
    el.hasAttribute("data-lh-ui") ||
    el.namespaceURI !== HTML_NS ||
    (el.isContentEditable && el.getAttribute("contenteditable") !== "false")
  );
}

/** Closest ancestor that starts a new line (block boundary → "\n" between text runs). */
export function blockOf(el) {
  while (el && (INLINE.has(el.tagName) || el.tagName.includes("-"))) el = el.parentElement;
  return el;
}

export function css(s) {
  const c = s.colors ?? {};
  return `
${MARK}{all:unset;text-decoration-line:underline;text-decoration-style:dotted;text-decoration-thickness:2px;
  text-underline-offset:.2em;text-decoration-color:${c.new || "#e0453a"};text-decoration-skip-ink:none}
${MARK}[data-s="learning"]{text-decoration-color:${c.learning || "#e89a1a"}}
${MARK}[data-s="known"]{text-decoration-color:${c.known || "#3a9d5d"}}
${MARK}[data-r]{display:inline-block;position:relative;padding-top:.6em;text-indent:0}
${MARK}[data-r]::before{content:attr(data-r);position:absolute;top:0;left:50%;transform:translateX(-50%);font-size:.5em;
  line-height:1.1;white-space:nowrap;color:#8a8a8a;font-weight:normal;font-style:normal;letter-spacing:0;pointer-events:none;user-select:none}
${MARK}[data-x]::after{content:attr(data-x);display:inline-block;margin-left:.25em;font-size:.68em;color:#8a8a8a;font-weight:normal;
  font-style:normal;letter-spacing:0;white-space:nowrap;user-select:none;pointer-events:none}
${MARK}.lhv-flash{outline:3px solid #ff7a00;outline-offset:2px;border-radius:2px}
`;
}

/**
 * o = {
 *   settings(), confirm(cands) → Promise<token[]>   (furigana wordAt results),
 *   onHits([[id, count]]), onSeen([{ id, sentence, form, lang }])
 * }
 */
export function createMarker(o) {
  let items = new Map(); // id → compact item
  let latinIdx = null;
  let cjkIdx = null;
  const occs = new Map(); // occurrence no → { o, id, marks, surface, reading, sentence }
  const markOcc = new WeakMap(); // mark element → occurrence
  const confirmCache = new Map();
  let seq = 0;
  let alive = false;
  let selfMutating = false;
  let running = false;
  let again = false;
  let timer = 0;
  let scans = 0;
  let nextAt = 0;
  let lastSig = "";
  const reported = new Set();

  // ---------- DOM helpers ----------

  function mutate(fn) {
    selfMutating = true;
    try {
      return fn();
    } finally {
      observer.takeRecords();
      selfMutating = false;
    }
  }

  function applyStyle() {
    let el = document.getElementById(STYLE_ID);
    if (!el) {
      el = document.createElement("style");
      el.id = STYLE_ID;
      (document.head || document.documentElement).append(el);
    }
    el.textContent = css(o.settings());
  }

  function buildModel(maxChars) {
    const root = document.body || document.documentElement;
    const nodes = [];
    const starts = [];
    const datas = [];
    const parts = [];
    let len = 0;
    let lastBlock = null;
    if (!root) return { text: "", nodes, starts, datas };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.nodeType === 1 ? (skipEl(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
    });
    for (let n = walker.nextNode(); n && len < maxChars; n = walker.nextNode()) {
      if (!n.data.length) continue; // furigana's emptied originals
      const block = blockOf(n.parentElement);
      if (lastBlock && block !== lastBlock) {
        parts.push("\n");
        len++;
      }
      lastBlock = block;
      nodes.push(n);
      starts.push(len);
      datas.push(n.data);
      parts.push(n.data);
      len += n.data.length;
    }
    return { text: parts.join(""), nodes, starts, datas };
  }

  /** [start, end) → [{ node, i, s, e }] pieces of text nodes (block separators are skipped). */
  function segments(model, start, end) {
    const out = [];
    let lo = 0;
    let hi = model.nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (model.starts[mid] <= start) lo = mid;
      else hi = mid - 1;
    }
    for (let i = lo; i < model.nodes.length && model.starts[i] < end; i++) {
      const s = Math.max(0, start - model.starts[i]);
      const e = Math.min(model.datas[i].length, end - model.starts[i]);
      if (e > s) out.push({ node: model.nodes[i], i, s, e });
    }
    return out;
  }

  function wrap(pieces, decorate) {
    const marks = [];
    for (let k = pieces.length - 1; k >= 0; k--) {
      const { node: n0, s, e } = pieces[k];
      let node = n0;
      if (!/\S/.test(node.data.slice(s, e))) continue;
      if (e < node.data.length) node.splitText(e);
      if (s > 0) node = node.splitText(s);
      const mark = document.createElement(MARK);
      decorate(mark);
      node.parentNode.insertBefore(mark, node);
      mark.appendChild(node);
      marks.unshift(mark);
    }
    return marks;
  }

  function unwrap(mark) {
    const parent = mark.parentNode;
    if (!parent) return;
    const first = mark.firstChild;
    const last = mark.lastChild;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
    joinText(last?.nextSibling);
    joinText(first);
  }

  function joinText(node) {
    const prev = node?.previousSibling;
    if (node?.nodeType === 3 && prev?.nodeType === 3 && node.data && prev.data) {
      prev.appendData(node.data);
      node.remove();
    }
  }

  function visibleText(marks) {
    let s = "";
    for (const m of marks) {
      const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode(); t; t = w.nextNode()) if (!t.parentElement.closest("rt,rp")) s += t.data;
    }
    return s;
  }

  const squash = (s) => s.replace(/\s+/g, "");
  const intact = (occ) => occ.marks.every((m) => m.isConnected) && squash(visibleText(occ.marks)) === squash(occ.surface);

  function dropOcc(occ) {
    occs.delete(occ.o);
    mutate(() => occ.marks.forEach((m) => m.isConnected && unwrap(m)));
  }

  const occOfNode = (n) => {
    const m = n.parentElement?.closest(MARK);
    return m ? markOcc.get(m) ?? null : null;
  };

  // ---------- annotation ----------

  const setAttr = (el, k, v) => {
    if (v) {
      if (el.getAttribute(k) !== v) el.setAttribute(k, v);
    } else if (el.hasAttribute(k)) el.removeAttribute(k);
  };
  const inFurigana = (occ) => occ.marks.some((m) => m.closest("furi-w,ruby") || m.querySelector("furi-w,ruby"));

  function annotate(occ) {
    const it = items.get(occ.id);
    if (!it) return;
    const s = o.settings();
    const want = (s.annotateStatuses ?? []).includes(it.status);
    let r = "";
    let x = "";
    if (want && it.lang === "ja") {
      const rd = occ.reading || (occ.surface === it.text ? it.reading : "");
      if (s.annotate?.ja?.reading && rd && KANJI.test(occ.surface) && !inFurigana(occ)) r = rd;
      if (s.annotate?.ja?.hanviet && it.hanviet) x = it.hanviet.toUpperCase();
    } else if (want && it.lang === "en" && s.annotate?.en?.ipa && it.ipa) x = it.ipa;
    const title = [it.text, it.reading || it.ipa, it.meaning].filter(Boolean).join(" · ");
    for (const m of occ.marks) {
      setAttr(m, "data-s", it.status);
      setAttr(m, "title", title);
      if (m !== occ.marks[0]) setAttr(m, "data-r", "");
      if (m !== occ.marks.at(-1)) setAttr(m, "data-x", "");
    }
    setAttr(occ.marks[0], "data-r", r);
    setAttr(occ.marks.at(-1), "data-x", x);
  }

  // ---------- Japanese confirmation (tokenizer) ----------

  async function confirm(text, cands) {
    const ask = [];
    const keyOf = new Map();
    for (const c of cands) {
      const a = Math.max(0, c.start - 16);
      const b = Math.min(text.length, c.start + 24);
      const win = text.slice(a, b);
      const offset = c.start - a;
      const key = `${offset}|${win}`;
      keyOf.set(c, { key, offset });
      if (!confirmCache.has(key) && !ask.some((q) => q.key === key) && ask.length < 600) ask.push({ key, text: win, offset });
    }
    let failed = false;
    if (ask.length) {
      try {
        const toks = await o.confirm(ask.map(({ text: t, offset }) => ({ text: t, offset })));
        ask.forEach((q, i) => confirmCache.set(q.key, toks?.[i] ?? null));
        if (confirmCache.size > 5000) confirmCache.clear();
      } catch {
        failed = true;
      }
    }
    const out = [];
    for (const c of cands) {
      const it = items.get(c.id);
      const { key, offset } = keyOf.get(c);
      if (!confirmCache.has(key)) {
        // no tokenizer: accept exact kanji words only
        if (failed && it && c.surface === normalizeText(it.text, "ja") && KANJI.test(c.surface)) out.push({ ...c });
        continue;
      }
      const tok = confirmCache.get(key);
      if (it && tokenConfirms(tok, { offset }, it)) out.push({ start: c.start, end: c.start + tok.surface.length, id: c.id, surface: tok.surface, reading: tok.reading });
    }
    return out;
  }

  // ---------- scan ----------

  async function scan() {
    if (!alive) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    scans++;
    try {
      await doScan();
    } catch (e) {
      console.debug("[Lens Hub/vocab] scan", e);
    } finally {
      running = false;
      nextAt = Date.now() + (scans < 20 ? 800 : scans < 60 ? 3000 : 10000);
      if (again) {
        again = false;
        schedule();
      }
    }
  }

  async function doScan() {
    const s = o.settings();
    for (const occ of [...occs.values()]) if (!items.has(occ.id) || !intact(occ)) dropOcc(occ);
    if (!items.size) return report(null);
    const model = buildModel(Math.max(1000, Number(s.maxScanChars) || 200000));
    const max = Math.max(1, Number(s.maxMarks) || 300);
    const latin = latinIdx?.size ? matchLatin(model.text, latinIdx, { max: max * 3 }) : [];
    const cands = cjkIdx?.size ? findCjk(model.text, cjkIdx, { max: 2000 }) : [];
    const exact = cands.filter((c) => !c.confirm);
    const confirmed = cands.some((c) => c.confirm) ? await confirm(model.text, cands.filter((c) => c.confirm)) : [];
    if (!alive) return;
    const matches = resolveOverlaps([...latin, ...exact, ...confirmed]);
    const todo = [];
    for (const m of matches) {
      const pieces = segments(model, m.start, m.end);
      if (!pieces.length) continue;
      if (pieces.some((p) => !p.node.isConnected || p.node.data !== model.datas[p.i])) continue; // changed while we waited
      const os = occs.size ? pieces.map((p) => occOfNode(p.node)) : [];
      if (os.some(Boolean)) {
        if (os[0] && os.every((x) => x === os[0]) && os[0].id === m.id) os[0].sentence ||= sentenceAround(model.text, m.start, m.end);
        continue; // already marked (or overlapping another mark)
      }
      todo.push({ m, pieces });
    }
    const room = Math.max(0, max - occs.size);
    const take = todo.slice(0, room);
    mutate(() => {
      for (let k = take.length - 1; k >= 0; k--) {
        const { m, pieces } = take[k];
        const occ = { o: ++seq, id: m.id, start: m.start, surface: model.text.slice(m.start, m.end), reading: m.reading ?? "", sentence: sentenceAround(model.text, m.start, m.end), marks: [] };
        occ.marks = wrap(pieces, (el) => (el.dataset.o = String(occ.o)));
        if (!occ.marks.length) continue;
        for (const el of occ.marks) markOcc.set(el, occ);
        occs.set(occ.o, occ);
      }
    });
    for (const occ of occs.values()) annotate(occ);
    report(model);
  }

  function report() {
    const counts = new Map();
    const first = new Map();
    for (const occ of occs.values()) {
      counts.set(occ.id, (counts.get(occ.id) ?? 0) + 1);
      const f = first.get(occ.id);
      if (!f || (occ.start ?? 0) < (f.start ?? 0)) first.set(occ.id, occ); // first in the page (by scan offset)
    }
    const hits = [...counts].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const sig = JSON.stringify(hits);
    if (sig !== lastSig) {
      lastSig = sig;
      o.onHits(hits);
    }
    const seen = [];
    for (const [id, occ] of first) {
      if (reported.has(id)) continue;
      reported.add(id);
      seen.push({ id, sentence: occ.sentence, form: occ.surface, lang: items.get(id)?.lang });
    }
    if (seen.length) o.onSeen(seen);
  }

  function schedule(ms = 300) {
    if (!alive) return;
    clearTimeout(timer);
    timer = setTimeout(scan, Math.max(ms, nextAt - Date.now()));
  }

  // ---------- page changes ----------

  const isOurs = (n) => n.nodeType === 1 && (n.localName === MARK || n.id === STYLE_ID);
  const observer = new MutationObserver((records) => {
    if (selfMutating || !alive) return;
    for (const r of records) {
      if (r.type === "characterData") {
        if (r.target.parentElement && !r.target.parentElement.closest("rt,rp")) return schedule(600);
        continue;
      }
      for (const n of r.removedNodes) if (n.nodeType === 1 && (n.localName === MARK || n.querySelector?.(MARK))) return schedule(150);
      for (const n of r.addedNodes) if ((n.nodeType === 3 && n.data.trim()) || (n.nodeType === 1 && !isOurs(n) && !skipEl(n))) return schedule(600);
    }
  });

  // ---------- public ----------

  function orderedOccs(id) {
    return [...occs.values()]
      .filter((x) => x.id === id && x.marks[0]?.isConnected)
      .sort((a, b) => (a.marks[0].compareDocumentPosition(b.marks[0]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }

  return {
    start() {
      if (alive) return;
      alive = true;
      applyStyle();
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      schedule(0);
    },
    stop() {
      if (!alive) return;
      alive = false;
      clearTimeout(timer);
      observer.disconnect();
      for (const occ of [...occs.values()]) {
        occs.delete(occ.o);
        occ.marks.forEach((m) => m.isConnected && unwrap(m));
      }
      document.getElementById(STYLE_ID)?.remove();
      if (lastSig !== "[]") {
        lastSig = "[]";
        o.onHits([]);
      }
    },
    get alive() {
      return alive;
    },
    /** New notebook content (compact items of the languages / statuses to mark). */
    setItems(list) {
      items = new Map(list.map((it) => [it.id, it]));
      latinIdx = buildLatinIndex(list);
      cjkIdx = buildCjkIndex(list);
      nextAt = 0;
      schedule(50);
    },
    refreshStyle() {
      if (!alive) return;
      applyStyle();
      for (const occ of occs.values()) annotate(occ);
    },
    /** Saved from this frame: its first sighting is already recorded. */
    markReported: (id) => reported.add(id),
    /** Page navigated (SPA): sightings count again. */
    resetReported: () => reported.clear(),
    count: (id) => orderedOccs(id).length,
    jump(id, n = 0) {
      const list = orderedOccs(id);
      if (!list.length) return false;
      const occ = list[((n % list.length) + list.length) % list.length];
      occ.marks[0].scrollIntoView({ behavior: "instant", block: "center" });
      occ.marks.forEach((m) => m.classList.add("lhv-flash"));
      setTimeout(() => occ.marks.forEach((m) => m.classList.remove("lhv-flash")), 1600);
      return true;
    },
    scanNow: () => scan(),
  };
}
