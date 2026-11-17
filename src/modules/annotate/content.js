// The annotation engine — runs in every frame (all_frames + match_origin_as_fallback), so iframes
// (same-origin, cross-origin, about:blank/srcdoc, added later) each get their own instance.
// Moved here from the furigana module; furigana is now one layer among others.
//
// Flow: walk text nodes (document + open shadow roots, then a MutationObserver) → language of the
// closest block (lang attribute / script / chrome.i18n.detectLanguage, cached per block) → the
// layers active for that language on this tab → background `run` (layers of other modules,
// notebook filter, merge) → render.
//
// DOM strategy (safe with React/Vue pages): the original text node T stays in place but is emptied,
// and a <furi-w> with the annotated copy is inserted right before it. If the page later rewrites T,
// we see a characterData mutation and redo it; if the page removes T, we remove the copy too.
import { buildFragment, buildCss, WRAP_TAG, BASE_TAG } from "./render.js";
import { layersOf, layerConfig, hasAnnotation, LANG_LABEL } from "./layers.js";
import { decideLang, pickDetected, pagePrior, blockAttr, scriptOf, fits, baseLang, LETTER } from "./langdetect.js";
import { ICONS } from "../../core/icons.js";

const HTML_NS = "http://www.w3.org/1999/xhtml";
const SKIP_TAGS = new Set([
  "SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TITLE", "TEXTAREA", "INPUT", "SELECT", "OPTION",
  "RUBY", "RT", "RP", "IFRAME", "CANVAS", "SVG", "MATH", "LENS-HUB-POPUP", "LENS-HUB-FAB", WRAP_TAG.toUpperCase(), BASE_TAG.toUpperCase(),
]);
/** Inline elements: the language of a text node is decided by the closest element that is not one of these. */
const INLINE = new Set([
  "A", "ABBR", "B", "BDI", "BDO", "CITE", "CODE", "DATA", "DFN", "EM", "FONT", "I", "KBD", "LABEL", "MARK", "Q", "RUBY", "RB",
  "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR", "INS", "DEL", "BR",
]);
// Text that is really an icon or hidden UI text — annotating it breaks the layout:
//   icon fonts with ligatures (<span class="material-icons">search</span>), labels hidden behind an
//   icon drawn by ::before / ::after (font-size 0, sr-only), and (option) text in buttons / tabs / menus.
const ICON_FONT = /icon|glyph|symbol|awesome|fontello|icomoon|material|feather|codicon|octicon|dashicons|lucide|tabler|remix|phosphor|boxicons|themify|typicons|entypo|linearicons|simple-line|mdl2|fluent.*assets/i;
const ICON_CLASS = /(^|\s)(material-(icons|symbols)[\w-]*|fa[srlbdk]?|fa-[\w-]+|bi|bi-[\w-]+|glyphicons?(-[\w-]+)?|icons?|icon-[\w-]+|[\w-]+-icon|mdi(-[\w-]+)?|codicon(-[\w-]+)?|octicon(-[\w-]+)?|ion-[\w-]+|ti-[\w-]+|ri-[\w-]+)(?=\s|$)/i;
const CONTROLS = 'button,[role="button"],[role="tab"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[role="switch"],[role="option"],[role="checkbox"],[role="radio"]';
const SHORT_UI = 40; // style checks only for short texts (icon names, labels)
const firstFamily = (ff) => String(ff ?? "").split(",")[0].replace(/["']/g, "").trim();
const hasIconPseudo = (el) =>
  ["::before", "::after"].some((p) => {
    const ps = getComputedStyle(el, p);
    if (!ps.content || ps.content === "none" || ps.content === "normal") return false;
    if (ICON_FONT.test(firstFamily(ps.fontFamily))) return true; // glyph of an icon font
    // empty box painted with an image / mask (SVG icon next to a short label)
    const img = (v) => v && v !== "none";
    return ps.content === '""' && (img(ps.backgroundImage) || img(ps.maskImage) || img(ps.webkitMaskImage));
  });
/** Icon or visually hidden text (styles read once per element). */
function iconLike(el) {
  const cls = (e) => typeof e?.className === "string" && ICON_CLASS.test(e.className);
  if (cls(el) || (INLINE.has(el.tagName) && cls(el.parentElement))) return true;
  const cs = getComputedStyle(el);
  if (ICON_FONT.test(firstFamily(cs.fontFamily))) return true; // ligature icon font
  if (parseFloat(cs.fontSize) < 4) return true; // label hidden with font-size: 0, icon drawn by a pseudo-element
  if (cs.clip === "rect(0px, 0px, 0px, 0px)" || /inset\(50%\)/.test(cs.clipPath)) return true; // sr-only
  if (cs.overflow === "hidden" && el.offsetWidth <= 1 && el.offsetHeight <= 1) return true;
  if (/^-\d{3,}/.test(cs.textIndent)) return true; // image replacement (text-indent: -9999px)
  return hasIconPseudo(el) || (INLINE.has(el.tagName) && el.parentElement && hasIconPseudo(el.parentElement) && el.parentElement.textContent.trim().length <= SHORT_UI);
}
const BATCH_NODES = 200;
const BATCH_CHARS = 20000;
const STYLE_ID = "lens-hub-annotate-style";
const LANG_ATTR = "data-lh-lang"; // debug view: detected language of a block
const LANG_CSS = [
  ["vi", "#16a34a"],
  ["en", "#2563eb"],
  ["ja", "#dc2626"],
  ["zh", "#ea580c"],
  ["ko", "#9333ea"],
]
  .map(([l, c]) => `[${LANG_ATTR}^="${l} "]{outline-color:${c}!important}`)
  .join("");
const PARTIAL_RETRY_MS = [1500, 3000, 6000, 12000]; // a layer still loading (Hán Việt) → ask again
const NOTEBOOK = "vocab.items";

let current = null; // { destroy } of the running instance
export default { init, destroy: () => current?.destroy() };

/** @param ctx Lens Hub module context (docs/MODULES.md) */
function init(ctx) {
  let settings = ctx.settings;
  const LAYERS = layersOf(ctx.meta).map((l) => ({ ...l, re: compile(l.chars) }));
  const byId = new Map(LAYERS.map((l) => [l.id, l]));
  const cfgOf = (id) => layerConfig(byId.get(id), settings);

  let enabled = false;
  let dead = false; // extension reloaded → this instance can no longer message
  let epoch = 0; // bumped by disable(): late answers of an older run are dropped
  let active = []; // layers active on this tab (plan)
  let count = 0;
  let warned = false;
  const mapped = new Map(); // text node → { wrap, text, lang }
  const pending = new Set(); // text nodes waiting for the background
  const rerun = new Set(); // annotated nodes to annotate again (layers changed / partial answer)
  const tries = new Map(); // node → partial retries so far
  const roots = new Set(); // Document / open ShadowRoots we observe
  const ownEmptied = new WeakSet(); // text nodes we just emptied (to tell our mutations from the page's)
  let done = new WeakMap(); // node → { text, lang, g } processed with nothing to show
  const seenLangs = new Set(); // languages met in this frame (debug view: redo them all when switched on)
  const langGen = {}; // lang → generation (bumped when its layers change → done entries expire)
  let blockLangs = new WeakMap(); // block element → Promise<lang | null>
  let flushTimer = 0;
  let retryTimer = 0;
  let inflight = false;
  let retries = 0; // consecutive failed calls

  const observer = new MutationObserver(onMutations);

  // ---------- layers & plan ----------

  function descriptors() {
    return LAYERS.map((l) => {
      const c = cfgOf(l.id);
      return { id: l.id, module: l.module, lang: l.lang, on: c.on, notebook: c.notebook, statuses: c.statuses };
    });
  }
  const runDesc = (l) => {
    const c = cfgOf(l.id);
    return { id: l.id, module: l.module, method: l.method, opts: c.opts, notebook: c.notebook, statuses: c.statuses };
  };
  const needed = (text) => active.some((l) => l.re.test(text));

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
    if (node.nodeType !== Node.TEXT_NODE || mapped.has(node)) return false;
    const t = node.data;
    if (!t || !LETTER.test(t)) return false;
    const d = done.get(node);
    if (d && d.text === t && d.g === (langGen[d.lang] ?? 0)) return false;
    const parent = node.parentElement;
    if (!parent || skipElement(parent)) return false;
    if (parent.closest(`ruby,${WRAP_TAG},textarea,[contenteditable]:not([contenteditable="false"])`)) return false;
    return !uiSkip(parent, t);
  }

  const iconCache = new WeakMap(); // element → icon / hidden text?
  /** Text the layout can't take annotations on: icons, hidden labels, (option) buttons / tabs / menus. */
  function uiSkip(el, text) {
    if (settings.skipControls !== false && el.closest(CONTROLS)) return true;
    if (text.trim().length > SHORT_UI) return false;
    if (el.getAttribute("aria-hidden") === "true" || el.parentElement?.getAttribute("aria-hidden") === "true") return true;
    let v = iconCache.get(el);
    if (v === undefined) {
      try {
        v = iconLike(el);
      } catch {
        v = false;
      }
      iconCache.set(el, v);
    }
    return v;
  }

  function queue(node) {
    if (!needed(node.data)) return;
    if (count + pending.size >= settings.maxEntries) {
      if (!warned) console.info(`[Lens Hub/annotate] maxEntries (${settings.maxEntries}) reached in this frame`);
      warned = true;
      return;
    }
    pending.add(node);
  }

  /** Walk a subtree, queue text nodes some active layer wants, attach to open shadow roots. */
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

  // ---------- language of a text node ----------

  function blockOf(el) {
    let b = el;
    while (b && (INLINE.has(b.tagName) || b.tagName.includes("-")) && b.parentElement) b = b.parentElement;
    return b ?? el;
  }

  // The page as a whole is clearly Vietnamese → "vi" (prior for Latin text without evidence of its own,
  // and <html lang> is ignored: templates often keep lang="en"). Computed once there is enough text.
  let prior;
  function pageLang() {
    if (prior !== undefined) return prior;
    const p = pagePrior(blockText(document.body ?? document.documentElement, 4000));
    if (p !== undefined) prior = p;
    return p ?? null;
  }

  function attrLang(el) {
    for (let n = el; n; ) {
      const x = n.closest?.("[lang]");
      if (x) return blockAttr(x.getAttribute("lang"), x === document.documentElement, pageLang());
      const root = n.getRootNode?.();
      n = typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot ? root.host : null;
    }
    return "";
  }

  function blockText(block, max = 400) {
    let s = "";
    const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode(); t && s.length < max; t = w.nextNode()) {
      if (t.parentElement?.closest("rt,rp,script,style,noscript,textarea")) continue;
      s += t.data;
    }
    return s;
  }

  // Han-only text too short for the detector (headings, names): Chinese when this frame has shown
  // Chinese and no Japanese at all (a Chinese page without lang attributes stays Chinese), else ja.
  const hanTally = { ja: 0, zh: 0 };
  const tally = (lang, script) => {
    if ((script === "han" || script === "kana") && (lang === "ja" || lang === "zh")) hanTally[lang]++;
    return lang;
  };

  const detecting = new Set(); // detector calls in flight (short Han text waits for them)

  /** → { lang, why } (why = the evidence, shown by the "show detected language" debug view). */
  async function computeLang(text, attr) {
    const d = decideLang(text, attr, { prior: pageLang() });
    if (!d.detect) return { lang: tally(d.lang, d.script), why: d.why };
    const short = text.replace(/\s+/g, "").length < 12;
    if (short || settings.detectLanguage === false || !chrome.i18n?.detectLanguage) {
      if (d.script !== "han") return { lang: d.lang, why: short ? `${d.why}, ngắn` : d.why };
      await Promise.resolve(); // let the rest of the batch start its detections (a heading comes before its paragraph)
      if (detecting.size) await Promise.all([...detecting]).catch(() => {});
      return hanTally.zh > 0 && hanTally.ja === 0 ? { lang: "zh", why: "page-zh" } : { lang: d.lang, why: d.why };
    }
    const job = (async () => {
      try {
        const r = await new Promise((ok) => chrome.i18n.detectLanguage(text.slice(0, 1000), ok));
        const picked = pickDetected(r, d.script, d.lang, d.why === "page-vi" || d.why === "vi-hint");
        const top = r?.languages?.[0];
        const why = top ? `${d.why} → Chrome: ${top.language} ${top.percentage ?? "?"}%${r.isReliable ? "" : " (không chắc)"}` : `${d.why} → Chrome: ?`;
        return { lang: picked !== d.lang || r?.isReliable ? tally(picked, d.script) : picked, why };
      } catch {
        return { lang: d.lang, why: d.why };
      }
    })();
    detecting.add(job); // settles after the tally
    job.finally(() => detecting.delete(job));
    return job;
  }

  // Debug view (setting showLang): every block that got a language is outlined in its colour and says
  // why on hover (title, only when the page gave it none).
  function markLang(block, d) {
    if (!settings.showLang || !block?.setAttribute) return;
    const label = `${d.lang ?? "?"} · ${d.why}`;
    if (block.getAttribute(LANG_ATTR) === label) return;
    block.setAttribute(LANG_ATTR, label);
    if (!block.hasAttribute("title") || block.hasAttribute(`${LANG_ATTR}-t`)) {
      block.setAttribute("title", `Lens Hub: ${LANG_LABEL[d.lang] ?? d.lang ?? "không rõ"} — ${d.why}`);
      block.setAttribute(`${LANG_ATTR}-t`, "");
    }
  }

  function unmarkLang() {
    for (const root of roots) {
      for (const el of root.querySelectorAll?.(`[${LANG_ATTR}]`) ?? []) {
        el.removeAttribute(LANG_ATTR);
        if (el.hasAttribute(`${LANG_ATTR}-t`)) el.removeAttribute("title");
        el.removeAttribute(`${LANG_ATTR}-t`);
      }
    }
  }

  async function langOf(node, text) {
    const el = node.parentElement;
    if (!el) return null;
    const block = blockOf(el);
    let p = blockLangs.get(block);
    if (!p) {
      p = computeLang(blockText(block), attrLang(block));
      blockLangs.set(block, p);
    }
    const bd = await p;
    const bl = bd.lang;
    const sc = scriptOf(text);
    if (bl && (!sc || fits(bl, sc))) {
      markLang(block, bd);
      return bl;
    }
    if (!sc) return null;
    const d = await computeLang(text, attrLang(el)); // e.g. an English word inside a Japanese paragraph
    markLang(el, d);
    return d.lang;
  }

  // ---------- roots & style ----------

  function styleHost(root) {
    return root instanceof ShadowRoot ? root : root.head || root.documentElement;
  }

  function css() {
    const debug = settings.showLang ? `[${LANG_ATTR}]{outline:1px dashed #64748b!important;outline-offset:1px}${LANG_CSS}` : "";
    return buildCss(LAYERS.map((l) => ({ id: l.id, ...cfgOf(l.id) }))) + debug;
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
    style.textContent = css();
  }

  function attachRoot(root) {
    if (roots.has(root)) return;
    roots.add(root);
    applyStyle(root);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    collect(root instanceof Document ? root.body || root.documentElement : root);
  }

  // ---------- annotate & apply ----------

  function schedule() {
    if (flushTimer || inflight || !pending.size || dead) return;
    flushTimer = setTimeout(flush, 30);
  }

  const textOf = (n) => mapped.get(n)?.text ?? n.data;

  async function flush() {
    flushTimer = 0;
    if (!enabled) return;
    const my = epoch;
    const nodes = [];
    let chars = 0;
    for (const n of pending) {
      pending.delete(n);
      const redo = rerun.has(n);
      rerun.delete(n);
      if (!n.isConnected) continue;
      if (redo ? !mapped.has(n) && !isCandidate(n) : !isCandidate(n)) continue;
      nodes.push(n);
      chars += textOf(n).length;
      if (nodes.length >= BATCH_NODES || chars >= BATCH_CHARS) break;
    }
    if (!nodes.length) return schedule();

    const texts = nodes.map(textOf);
    inflight = true;
    let failed = false;
    try {
      const langs = await Promise.all(nodes.map((n, i) => langOf(n, texts[i]).catch(() => null)));
      if (my !== epoch) return;
      const groups = new Map(); // lang|layers → { lang, layers, items: [i] }
      nodes.forEach((n, i) => {
        const lang = langs[i];
        const ls = lang ? active.filter((l) => l.lang === lang && l.re.test(texts[i])) : [];
        if (!ls.length) return nothingFor(n, lang, texts[i]);
        const key = `${lang}|${ls.map((l) => l.id).join(",")}`;
        const g = groups.get(key) ?? { lang, layers: ls, items: [] };
        g.items.push(i);
        groups.set(key, g);
      });
      await Promise.all(
        [...groups.values()].map(async (g) => {
          const res = await ctx.call("run", { lang: g.lang, texts: g.items.map((i) => texts[i]), layers: g.layers.map(runDesc) });
          if (my !== epoch || !enabled) return;
          g.items.forEach((i, k) => {
            const n = nodes[i];
            if (!n.isConnected || textOf(n) !== texts[i] || (!mapped.has(n) && n.data !== texts[i])) {
              if (n.isConnected && isCandidate(n)) pending.add(n); // changed meanwhile → redo
              return;
            }
            apply(n, res.units[k], g.lang, g.layers);
            if (res.partial) retryLater(n);
            else tries.delete(n);
          });
        }),
      );
      retries = 0;
    } catch (e) {
      failed = true;
      dead = !chrome.runtime?.id; // "Extension context invalidated"
      if (!dead) console.warn("[Lens Hub/annotate]", e);
    } finally {
      inflight = false;
    }
    if (my !== epoch || !enabled) return;
    if (failed) {
      // Transient failure (worker page still starting, SW restarting): put the batch back, retry with back-off.
      if (dead || retries >= 5) return;
      for (const n of nodes) {
        pending.add(n);
        if (mapped.has(n)) rerun.add(n);
      }
      flushTimer = setTimeout(flush, 500 * 2 ** retries++);
      return;
    }
    schedule();
  }

  /** No active layer for this node (or nothing to show): forget its copy, remember the decision. */
  function nothingFor(node, lang, text) {
    if (mapped.has(node)) restore(node);
    done.set(node, { text, lang, g: langGen[lang] ?? 0 });
    seenLangs.add(lang);
  }

  function apply(node, units, lang, layers) {
    const text = textOf(node);
    if (!hasAnnotation(units)) return nothingFor(node, lang, text);
    const wrap = document.createElement(WRAP_TAG);
    wrap.append(buildFragment(document, units, layers.map((l) => ({ id: l.id, position: cfgOf(l.id).position, replace: cfgOf(l.id).replace }))));
    const m = mapped.get(node);
    if (m) {
      m.wrap.replaceWith(wrap); // annotated again: swap the copy in place (no flicker)
      m.wrap = wrap;
      m.lang = lang;
      return;
    }
    node.before(wrap);
    mapped.set(node, { wrap, text, lang });
    ownEmptied.add(node);
    node.data = "";
    count++;
  }

  function restore(node) {
    const m = mapped.get(node);
    if (!m) return;
    m.wrap.remove();
    mapped.delete(node);
    count--;
    if (node.data === "") node.data = m.text;
  }

  function retryLater(node) {
    const n = tries.get(node) ?? 0;
    if (n >= PARTIAL_RETRY_MS.length) return tries.delete(node);
    tries.set(node, n + 1);
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      if (!enabled) return;
      for (const nd of tries.keys()) {
        if (!nd.isConnected) {
          tries.delete(nd);
          continue;
        }
        if (mapped.has(nd)) rerun.add(nd);
        else done.delete(nd); // nothing was shown yet (only the loading layer wanted it)
        pending.add(nd);
      }
      schedule();
    }, PARTIAL_RETRY_MS[n]);
  }

  /** Layers of these languages changed: annotate their nodes again (copies swapped in place). */
  function again(langs) {
    if (!enabled) return;
    for (const l of langs) langGen[l] = (langGen[l] ?? 0) + 1;
    for (const [n, m] of mapped) {
      if (!langs.has(m.lang)) continue;
      if (n.parentElement && uiSkip(n.parentElement, m.text)) {
        restore(n); // e.g. "skip buttons" was just turned on
        continue;
      }
      rerun.add(n);
      pending.add(n);
    }
    for (const root of roots) {
      applyStyle(root);
      collect(root instanceof Document ? root.body || root.documentElement : root);
    }
    schedule();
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
        if (mapped.has(t)) {
          const m = mapped.get(t); // page rewrote the text → redo
          m.wrap.remove();
          mapped.delete(t);
          count--;
        }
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
        count--;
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
        count--;
      }
    }
  }

  // ---------- on / off ----------

  const setActive = (ids) => (active = LAYERS.filter((l) => ids.includes(l.id)));
  const plan = () => ctx.call("plan", { layers: descriptors() });

  async function enable(p) {
    if (enabled || dead) return;
    enabled = true;
    const my = ++epoch;
    try {
      p ??= await plan();
    } catch (e) {
      enabled = false;
      dead = !chrome.runtime?.id;
      return;
    }
    if (my !== epoch) return;
    if (!p.on) {
      enabled = false;
      return;
    }
    setActive(p.active);
    attachRoot(document);
  }

  function disable() {
    epoch++;
    if (!enabled) return;
    enabled = false;
    observer.disconnect();
    clearTimeout(flushTimer);
    clearTimeout(retryTimer);
    flushTimer = retryTimer = 0;
    pending.clear();
    rerun.clear();
    tries.clear();
    for (const [n, m] of mapped) {
      if (n.data === "") n.data = m.text;
      m.wrap.remove();
    }
    mapped.clear();
    unmarkLang();
    for (const root of roots) root.getElementById(STYLE_ID)?.remove();
    roots.clear();
    done = new WeakMap();
    blockLangs = new WeakMap();
    prior = undefined;
    count = 0;
    warned = false;
  }

  /** Ask the background again (settings, a layer owner switched, notebook) and redo what changed. */
  async function replan(force = new Set()) {
    let p;
    try {
      p = await plan();
    } catch {
      return;
    }
    if (!p.on) return disable();
    if (!enabled) return enable(p);
    const before = new Set(active.map((l) => l.id));
    setActive(p.active);
    const after = new Set(p.active);
    const langs = new Set(force);
    for (const l of LAYERS) if (before.has(l.id) !== after.has(l.id)) langs.add(l.lang);
    if (langs.size) again(langs);
  }

  let replanTimer = 0;
  let replanLangs = new Set();
  function scheduleReplan(langs = [], ms = 150) {
    for (const l of langs) replanLangs.add(l);
    clearTimeout(replanTimer);
    replanTimer = setTimeout(() => {
      const ls = replanLangs;
      replanLangs = new Set();
      replan(ls);
    }, ms);
  }
  const langsWhere = (pred) => [...new Set(LAYERS.filter(pred).map((l) => l.lang))];

  current = {
    destroy() {
      clearTimeout(replanTimer);
      disable();
    },
  };

  ctx.onMessage("set", ({ on }) => (on ? enable() : disable()));

  ctx.onSettings((next) => {
    const wasShowing = !!settings.showLang;
    settings = next;
    if (settings.enabled === false) return disable();
    if (wasShowing && !settings.showLang) unmarkLang();
    for (const root of roots) applyStyle(root);
    const showNow = !wasShowing && settings.showLang;
    scheduleReplan([...langsWhere(() => true), ...(showNow ? seenLangs : [])]); // position / filters / layer options may have changed → annotate again
  });

  // A layer's owner was switched on / off (or vocab, for filtered layers) → that language again.
  ctx.onEvent("annotate:layers", ({ modules = [] } = {}) => {
    const langs = langsWhere((l) => modules.includes(l.module) || (modules.includes("vocab") && cfgOf(l.id).notebook));
    if (langs.length) scheduleReplan(langs);
  });

  // The notebook changed → layers filtered by it (and their being active at all) may change.
  ctx.onEvent("store:changed", ({ collection } = {}) => {
    if (collection != null && collection !== NOTEBOOK) return;
    const langs = langsWhere((l) => cfgOf(l.id).notebook);
    if (langs.length) scheduleReplan(langs, 300);
  });

  ctx.menu.add({
    id: "toggle",
    label: "Chú thích trên tab này",
    short: "Chú thích",
    icon: ICONS.ruby,
    type: "toggle",
    order: 19,
    get: () => ctx.call("state"),
    set: (on) => ctx.call("setOn", { on }),
  });

  plan()
    .then((p) => p.on && enable(p))
    .catch((e) => console.debug("[Lens Hub] annotate init", e));
}

function compile(src) {
  if (!src) return LETTER;
  try {
    return new RegExp(src, "u");
  } catch {
    return LETTER;
  }
}
