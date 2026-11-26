// Gemini chat pages (gemini.google.com/app and the Gemini in Chrome panel, /glic): read the chat state
// and drive the prompt box. Selectors come from a survey of the live pages (2026-11): plain DOM, Angular
// custom elements, no shadow roots. Everything here is a heuristic over someone else's page — every
// lookup tolerates a missing element.

export const SEL = {
  box: '[role="textbox"][contenteditable="true"], rich-textarea [contenteditable="true"]',
  query: "user-query, embedded-user-query",
  queryText: "user-query-text, .query-text",
  queryLine: ".query-text-line",
  response: "model-response",
  responseText: "message-content",
  context: "shared-tabs-list, embedded-context-sharing",
};

/** `hosts` entries are a hostname ("gemini.google.com") or host:port (local test pages). */
export function hostMatches(hosts, loc) {
  return (hosts ?? []).some((h) => h === loc.hostname || h === loc.host);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const visible = (el) => !!el && el.getClientRects().length > 0;
const textOf = (el) => (el?.innerText ?? el?.textContent ?? "").trim();
const label = (el) => (el.getAttribute("aria-label") ?? "").trim();

export function createGemini(doc = document, loc = location) {
  const all = (s) => [...doc.querySelectorAll(s)];
  const box = () => all(SEL.box).find(visible) ?? null;
  const button = (re) => all('button, [role="button"]').find((b) => re.test(label(b)) && visible(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true");
  const answer = (el) => {
    if (!el) return "";
    const parts = [...el.querySelectorAll(SEL.responseText)];
    // the element starts with a screen-reader heading ("Gemini said"): only used when there is no message body
    return (parts.length ? parts.map(textOf).join("\n\n") : textOf(el).replace(/^Gemini said\s*/i, "")).trim();
  };
  // The question element starts with a screen-reader heading ("You said" + a shortened copy): drop it.
  const question = (el) => {
    if (!el) return "";
    const lines = [...el.querySelectorAll(SEL.queryLine)];
    if (lines.length) return lines.map(textOf).join("\n").trim();
    const inner = el.querySelector(SEL.queryText);
    if (inner) return textOf(inner);
    const raw = textOf(el).replace(/^You said\s*/i, "");
    const cut = raw.indexOf("…\n\n");
    return (cut >= 0 && raw.slice(cut + 3).startsWith(raw.slice(0, Math.min(cut, 20))) ? raw.slice(cut + 3) : raw).trim();
  };
  // Pictures in an answer (generated images, charts): real content, not icons or avatars.
  const pictures = (el) => (el ? [...el.querySelectorAll("img")].filter((i) => visible(i) && Math.max(i.naturalWidth, i.width) >= 96 && Math.max(i.naturalHeight, i.height) >= 96) : []);
  const pictureInfo = (i) => ({ src: i.currentSrc.startsWith("data:") ? i.currentSrc.slice(0, 40) + "…" : i.currentSrc.slice(0, 300), alt: (i.alt || "").slice(0, 200), w: i.naturalWidth, h: i.naturalHeight });

  return {
    /** Snapshot of the chat. `withText: false` leaves the chat text out. */
    read({ withText = true, maxChars = 20000 } = {}) {
      const queries = all(SEL.query);
      const responses = all(SEL.response);
      const b = box();
      const conv = loc.pathname.match(/\/app\/([\w-]+)/)?.[1] ?? null;
      const s = {
        provider: "gemini",
        kind: loc.pathname.startsWith("/glic") ? "glic" : "app", // glic = Gemini in Chrome (panel / floating window)
        conv,
        title: doc.title,
        ready: !!b,
        draft: textOf(b).length,
        queries: queries.length,
        responses: responses.length,
        busy: !!button(/^stop/i),
        context: textOf(doc.querySelector(SEL.context)).replace(/\s+/g, " ").slice(0, 300),
        lastLen: answer(responses.at(-1)).length,
        images: pictures(responses.at(-1)).length,
      };
      if (withText) {
        s.last = answer(responses.at(-1)).slice(0, maxChars);
        s.lastQuery = question(queries.at(-1)).slice(0, 2000);
        s.lastImages = pictures(responses.at(-1)).map(pictureInfo);
      }
      return s;
    },

    /** Type `text` into the prompt box and send it. Refuses to overwrite a draft unless `force`. */
    async ask({ text, force = false } = {}) {
      const value = String(text ?? "").trim();
      if (!value) throw new Error("empty prompt");
      const b = box();
      if (!b) throw new Error("no prompt box on this page");
      if (textOf(b) && !force) throw new Error("the prompt box already holds a draft (pass force to replace it)");
      b.focus();
      const sel = doc.getSelection();
      sel.selectAllChildren(b); // replaces a forced-over draft; a no-op on an empty box
      if (!textOf(b)) sel.collapseToEnd();
      const typed = doc.execCommand("insertText", false, value) && textOf(b).length > 0;
      if (!typed) {
        b.textContent = value;
        b.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
      }
      await sleep(250); // the send button appears / enables after the framework sees the input
      const send = button(/^send/i);
      if (send) send.click();
      else b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      await sleep(300);
      return { via: send ? "button" : "enter", typed: typed ? "insertText" : "textContent", draftLeft: textOf(box()).length };
    },

    newChat() {
      const b = button(/^(start )?new chat/i) ?? all("a").find((a) => /new chat/i.test(label(a)) && visible(a));
      if (!b) throw new Error("no “new chat” button visible");
      b.click();
      return { clicked: label(b) };
    },

    stop() {
      const b = button(/^stop/i);
      if (b) b.click();
      return { stopped: !!b };
    },

    /** The last `n` turns in page order: [{ role: "user" | "model", text }]. */
    turns({ n = 6, maxChars = 20000 } = {}) {
      return all(`${SEL.query}, ${SEL.response}`)
        .slice(-n)
        .map((el) => (el.matches(SEL.response) ? { role: "model", text: answer(el).slice(0, maxChars), images: maxChars ? pictures(el).map(pictureInfo) : pictures(el).length } : { role: "user", text: question(el).slice(0, Math.min(2000, maxChars)) }));
    },

    /** The <img> element of picture `index` in the last answer (the caller reads its bytes). */
    picture({ index = 0 } = {}) {
      const img = pictures(all(SEL.response).at(-1))[index];
      if (!img) throw new Error(`the last answer has no picture #${index}`);
      return img;
    },

    /**
     * Tag structure of the last question or answer — no text, only tag.class, text length and picture
     * sizes — to repair the selectors when the page changes.
     */
    outline({ which = "response", depth = 7 } = {}) {
      const root = all(which === "query" ? SEL.query : SEL.response).at(-1);
      if (!root) return null;
      const walk = (el, d) => {
        const cls = typeof el.className === "string" && el.className ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
        const node = { el: el.tagName.toLowerCase() + cls, chars: textOf(el).length };
        if (el.tagName === "IMG") Object.assign(node, { w: el.naturalWidth, h: el.naturalHeight, src: el.currentSrc.slice(0, 60) });
        const kids = [...el.children].filter((c) => !["SCRIPT", "STYLE", "SVG", "svg"].includes(c.tagName));
        if (kids.length && d > 0) node.kids = kids.slice(0, 12).map((c) => walk(c, d - 1));
        return node;
      };
      return walk(root, depth);
    },
  };
}
