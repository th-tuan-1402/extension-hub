// A fetched web page → what the reader may show. The page lands in a document of the app (same origin as the hub's
// data), so nothing of it may run: no script, no frame, no handler, no script URL. reader.html adds a CSP
// (script-src 'self') as a second lock.

const DROP = "script, iframe, frame, frameset, object, embed, applet, base, noscript, template, portal, meta[http-equiv], link:not([rel~='stylesheet' i])";
const URL_ATTRS = ["href", "src", "action", "formaction", "xlink:href", "poster", "data", "background", "ping"];
const BAD_URL = /^\s*(javascript|vbscript|data\s*:\s*text\/html)/i;

/**
 * Clean a parsed document in place (a DOMParser result: nothing has run in it).
 * @param {Document} doc
 * @param {string} url   the page's address: relative links resolve against it
 */
export function sanitize(doc, url) {
  for (const el of doc.querySelectorAll(DROP)) el.remove();
  for (const el of doc.querySelectorAll("*")) {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") el.removeAttribute(a.name);
      else if (URL_ATTRS.includes(name) && BAD_URL.test(a.value.replace(/[\u0000-\u0020]/g, ""))) el.removeAttribute(a.name);
    }
    if (el.localName === "a") el.removeAttribute("target");
  }
  const base = doc.createElement("base");
  base.href = url;
  doc.head.prepend(base);
  if (!doc.querySelector("meta[name='viewport' i]")) {
    const vp = doc.createElement("meta");
    vp.name = "viewport";
    vp.content = "width=device-width, initial-scale=1";
    doc.head.append(vp);
  }
  return doc;
}

/** charset of an HTML response: the header, else a <meta> in the first bytes, else UTF-8. */
export function charsetOf(contentType, bytes) {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  let head = "";
  for (let i = 0; i < Math.min(bytes.length, 2048); i++) head += String.fromCharCode(bytes[i]);
  return /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase() ?? "utf-8";
}

export function decode(bytes, charset) {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}
