// Runs in every frame (all_frames + match_origin_as_fallback), so iframes —
// same-origin, cross-origin, about:blank/srcdoc, added later — each get their
// own instance. The tokenizer itself lives once in the offscreen document.
//
// DOM strategy (safe with React/Vue pages): the original text node T stays in
// place but is emptied, and a <furi-w> with the ruby copy is inserted right
// before it. If the page later rewrites T, we see a characterData mutation and
// redo it; if the page removes T, we remove the copy too.
import { buildFragment, buildCss, WRAP_TAG, BASE_TAG } from "./render.js";
import { ICONS } from "../../core/icons.js";

const KANJI = /[㐀-䶿一-鿿豈-﫿々〆ヵヶ]|[\uD840-\uD87E][\uDC00-\uDFFF]/;
const HTML_NS = "http://www.w3.org/1999/xhtml";
const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TITLE", "TEXTAREA", "INPUT", "SELECT", "OPTION",
  "RUBY", "RT", "RP", "IFRAME", "CANVAS", "SVG", "MATH", "LENS-HUB-POPUP", "LENS-HUB-FAB", WRAP_TAG.toUpperCase(), BASE_TAG.toUpperCase(),
]);
const BATCH_NODES = 200;
const BATCH_CHARS = 20000;
const STYLE_ID = "lens-hub-furigana-style";

let current = null; // { disable } of the running instance
export default { init, destroy: () => current?.disable() };

/** @param ctx Lens Hub module context (docs/MODULES.md) */
function init(ctx) {
  let settings = ctx.settings;
  let enabled = false;
  let count = 0;
  let warned = false;
  const mapped = new Map(); // text node → { wrap, text }
  const pending = new Set(); // text nodes waiting for the tokenizer
  const roots = new Set(); // Document / open ShadowRoots we observe
  const ownEmptied = new WeakSet(); // text nodes we just emptied (to tell our mutations from the page's)
  let flushTimer = 0;
  let inflight = false;
  let retries = 0; // consecutive failed tokenize calls
  let dead = false; // extension reloaded → this instance can no longer message

  const observer = new MutationObserver(onMutations);

  // ---------- candidates ----------

  function skipElement(el) {
    const tag = el.tagName.toUpperCase();
    return (
      SKIP_TAGS.has(tag) ||
      tag.startsWith("LENS-HUB-") || // any Lens Hub UI host (popup, menu, sidebar, toolbar…)
      el.hasAttribute("data-lh-ui") ||
      el.namespaceURI !== HTML_NS ||
      el.isContentEditable
    );
  }

  function isCandidate(node) {
    if (node.nodeType !== Node.TEXT_NODE || !KANJI.test(node.data) || mapped.has(node)) return false;
    const parent = node.parentElement;
    if (!parent || skipElement(parent)) return false;
    return !parent.closest(`ruby,${WRAP_TAG},textarea,[contenteditable]:not([contenteditable="false"])`);
  }

  function queue(node) {
    if (count + pending.size >= settings.maxEntries) {
      if (!warned) console.info(`[Lens Hub/furigana] maxEntries (${settings.maxEntries}) reached in this frame`);
      warned = true;
      return;
    }
    pending.add(node);
  }

  /** Walk a subtree, queue kanji text nodes, attach to open shadow roots. */
  function collect(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      if (isCandidate(root)) queue(root);
      return;
    }
    if (root.nodeType === Node.ELEMENT_NODE) {
      if (skipElement(root)) return;
      if (root.shadowRoot) attachRoot(root.shadowRoot);
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          if (skipElement(n)) return NodeFilter.FILTER_REJECT;
          if (n.shadowRoot) attachRoot(n.shadowRoot);
          return NodeFilter.FILTER_SKIP;
        }
        return isCandidate(n) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      },
    });
    for (let n = walker.nextNode(); n; n = walker.nextNode()) queue(n);
    schedule();
  }

  // ---------- roots & style ----------

  function styleHost(root) {
    return root instanceof ShadowRoot ? root : root.head || root.documentElement;
  }

  function applyStyle(root) {
    const host = styleHost(root);
    if (!host) return;
    let style = root.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
      host.append(style);
    }
    style.textContent = buildCss(settings);
  }

  function attachRoot(root) {
    if (roots.has(root)) return;
    roots.add(root);
    applyStyle(root);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    collect(root instanceof Document ? root.body || root.documentElement : root);
  }

  // ---------- tokenize & apply ----------

  function schedule() {
    if (flushTimer || inflight || !pending.size || dead) return;
    flushTimer = setTimeout(flush, 30);
  }

  async function flush() {
    flushTimer = 0;
    if (!enabled) return;
    const nodes = [];
    let chars = 0;
    for (const n of pending) {
      pending.delete(n);
      if (!n.isConnected || !isCandidate(n)) continue;
      nodes.push(n);
      chars += n.data.length;
      if (nodes.length >= BATCH_NODES || chars >= BATCH_CHARS) break;
    }
    if (!nodes.length) return schedule();

    const texts = nodes.map((n) => n.data);
    inflight = true;
    let res;
    try {
      res = await ctx.call("tokenize", { texts, mode: settings.mode });
      retries = 0;
    } catch (e) {
      dead = !chrome.runtime?.id; // "Extension context invalidated"
      if (!dead) console.warn("[Lens Hub/furigana]", e);
    }
    inflight = false;
    if (!enabled) return;
    if (!res?.segs) {
      // Transient failure (worker page still starting, SW restarting): put the batch back, retry with back-off.
      if (dead || retries >= 5) return;
      for (const n of nodes) pending.add(n);
      flushTimer = setTimeout(flush, 500 * 2 ** retries++);
      return;
    }
    nodes.forEach((n, i) => {
      if (!n.isConnected || n.data !== texts[i]) {
        if (n.isConnected && isCandidate(n)) pending.add(n); // changed meanwhile → redo
        return;
      }
      apply(n, res.segs[i]);
    });
    schedule();
  }

  function apply(node, segs) {
    if (!segs.some((s) => s.length > 1)) return; // nothing to annotate
    const wrap = document.createElement(WRAP_TAG);
    wrap.append(buildFragment(document, segs));
    node.before(wrap);
    mapped.set(node, { wrap, text: node.data });
    ownEmptied.add(node);
    node.data = "";
    count++;
  }

  function unmap(node) {
    const m = mapped.get(node);
    if (!m) return;
    m.wrap.remove();
    mapped.delete(node);
  }

  // ---------- page changes ----------

  function onMutations(records) {
    for (const rec of records) {
      if (rec.type === "characterData") {
        const t = rec.target;
        if (ownEmptied.has(t)) {
          ownEmptied.delete(t); // the record of our own `node.data = ""`
          if (t.data === "") continue;
        }
        if (mapped.has(t)) unmap(t); // page rewrote the text → redo
        if (isCandidate(t)) queue(t);
        continue;
      }
      for (const n of rec.removedNodes) {
        // Page removed (or is moving) a text node we annotated: drop the copy and
        // give the node its text back, so a re-insert is processed like new text.
        const m = mapped.get(n);
        if (!m) continue;
        m.wrap.remove();
        mapped.delete(n);
        n.data = m.text;
      }
      for (const n of rec.addedNodes) {
        if (n.nodeName === WRAP_TAG.toUpperCase() || n.parentElement?.closest(WRAP_TAG)) continue;
        // Page inserted something between our copy and its text node → move the copy back.
        const next = n.nextSibling;
        const m = next && mapped.get(next);
        if (m && next.previousSibling !== m.wrap) next.before(m.wrap);
        collect(n);
      }
    }
    if (mapped.size > 2000 && Math.random() < 0.05) sweep();
    schedule();
  }

  /** Forget text nodes the page threw away (keeps the Map small on chat pages). */
  function sweep() {
    for (const [n, m] of mapped) {
      if (!n.isConnected) {
        m.wrap.remove();
        mapped.delete(n);
      }
    }
  }

  // ---------- on / off ----------

  function enable() {
    if (enabled || dead) return;
    enabled = true;
    attachRoot(document);
  }

  function disable() {
    if (!enabled) return;
    enabled = false;
    observer.disconnect();
    clearTimeout(flushTimer);
    flushTimer = 0;
    pending.clear();
    for (const [n, m] of mapped) {
      if (n.data === "") n.data = m.text;
      m.wrap.remove();
    }
    mapped.clear();
    for (const root of roots) root.getElementById(STYLE_ID)?.remove();
    roots.clear();
    count = 0;
    warned = false;
  }

  current = { disable };
  ctx.onMessage("set", ({ on }) => (on ? enable() : disable()));

  ctx.onSettings((next) => {
    const prev = settings;
    settings = next;
    if (!enabled) return;
    if (prev.mode !== settings.mode) {
      disable(); // readings change → re-tokenize everything
      enable();
    } else {
      for (const root of roots) applyStyle(root);
    }
  });

  ctx.menu.add({
    id: "toggle",
    label: "Furigana trên tab này",
    short: "Furigana",
    icon: ICONS.ruby,
    type: "toggle",
    order: 20,
    get: () => ctx.call("state"),
    set: (on) => ctx.call("setOn", { on }),
  });

  ctx
    .call("state")
    .then((on) => on && enable())
    .catch((e) => console.debug("[Lens Hub] furigana init", e));
}
