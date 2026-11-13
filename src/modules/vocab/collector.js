// Content side of auto-collection by URL rules: when a rule matches the tab's page (the background
// decides from the tab URL, so iframes follow their top page), read the frame's text as sentences
// tagged with their block's language hint and hand them to the background, which tokenizes,
// filters and stores suggestions or adds words. Never blocks the page: runs once per URL, after
// the page settled, in an idle slot; capped by maxScanChars.
import { langHint } from "../../core/lang.js";
import { skipEl, blockOf } from "./marker.js";
import { splitSentences, rulePatterns } from "./collect.js";

const idle = (fn) => (globalThis.requestIdleCallback ? requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 50));

/** Visible text of the frame → [{ t: sentence, h: language hint }] (furigana readings excluded). */
export function pageSentences(maxChars = 200000) {
  const root = document.body || document.documentElement;
  if (!root) return [];
  const blocks = [];
  let cur = null;
  let total = 0;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.nodeType === 1 ? (skipEl(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode(); n && total < maxChars; n = walker.nextNode()) {
    if (!n.data.trim()) continue;
    const block = blockOf(n.parentElement);
    if (!cur || cur.block !== block) blocks.push((cur = { block, text: "", h: langHint(block ?? n.parentElement) }));
    cur.text += n.data;
    total += n.data.length;
  }
  const out = [];
  for (const b of blocks) for (const t of splitSentences(b.text)) if (/[\p{L}]/u.test(t)) out.push({ t, h: b.h });
  return out;
}

/** o = { ctx, settings(), onDone?(result) } */
export function createCollector(o) {
  let doneFor = "";
  let timer = 0;
  let busy = false;

  const hasRules = () => (o.settings().rules ?? []).some((r) => r && r.enabled !== false && rulePatterns(r).length);

  async function run(force = false) {
    if (busy || !hasRules() || o.settings().enabled === false) return null;
    const href = location.href;
    if (!force && doneFor === href) return null;
    busy = true;
    try {
      const ok = await o.ctx.call("collectCheck", { url: href });
      doneFor = href;
      if (!ok) return null;
      const sentences = await new Promise((res) => idle(() => res(pageSentences(Number(o.settings().maxScanChars) || 200000))));
      if (!sentences.length) return null;
      const r = await o.ctx.call("collect", { sentences, url: href, title: document.title, top: o.ctx.isTop });
      o.onDone?.(r);
      return r;
    } catch (e) {
      console.debug("[Lens Hub/vocab] collect", e);
      return null;
    } finally {
      busy = false;
    }
  }

  return {
    /** First pass after the page settled (content that renders late is included). */
    schedule(ms = 1500, force = false) {
      clearTimeout(timer);
      timer = setTimeout(() => run(force), ms);
    },
    run,
    stop() {
      clearTimeout(timer);
    },
  };
}
