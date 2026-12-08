// Filename pattern (pure, unit tested). Tokens:
//   {url}     host + path without protocol      {domain}  host name
//   {path}    URL path                          {title}   page title
//   {mode}    visible | full | area | element   {date:<tokens>}  e.g. {date:yyyy-MM-dd-HH_mm_ss}
//   {date}    = {date:yyyy-MM-dd-HH_mm_ss}
// Date tokens: yyyy yy MM M dd d HH H hh h mm ss a (AM/PM). Invalid filename chars → "_".

export const DEFAULT_PATTERN = "screencapture-{url}-{date:yyyy-MM-dd-HH_mm_ss}";
export const TOKENS = [
  ["{url}", "URL"],
  ["{domain}", "tên miền"],
  ["{path}", "đường dẫn"],
  ["{title}", "tiêu đề trang"],
  ["{mode}", "kiểu chụp"],
  ["{date:yyyy-MM-dd-HH_mm_ss}", "ngày giờ"],
];

const pad = (n, w = 2) => String(n).padStart(w, "0");

export function formatDate(d, fmt) {
  const H = d.getHours();
  const h12 = H % 12 || 12;
  const map = {
    yyyy: String(d.getFullYear()),
    yy: pad(d.getFullYear() % 100),
    MM: pad(d.getMonth() + 1),
    M: String(d.getMonth() + 1),
    dd: pad(d.getDate()),
    d: String(d.getDate()),
    HH: pad(H),
    H: String(H),
    hh: pad(h12),
    h: String(h12),
    mm: pad(d.getMinutes()),
    ss: pad(d.getSeconds()),
    a: H < 12 ? "AM" : "PM",
  };
  return fmt.replace(/yyyy|yy|MM|M|dd|d|HH|H|hh|h|mm|ss|a/g, (t) => map[t]);
}

function urlParts(url) {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/+|\/+$/g, "");
    return { domain: u.hostname, path, url: (u.hostname + (path ? "/" + path : "")) || u.protocol.replace(":", "") };
  } catch {
    return { domain: "", path: "", url: "" };
  }
}

/** Replace characters invalid in file names (and runs of them) by "_". */
export function sanitize(s) {
  return String(s)
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "");
}

/** Sub-directory under Downloads: letters, digits, - _ / only (like GoFullPage). */
export function sanitizeDir(s) {
  return String(s ?? "")
    .replace(/\\/g, "/")
    .replace(/[^\p{L}\p{N}\-_/ ]/gu, "")
    .split("/")
    .map((p) => p.trim())
    .filter((p) => p && p !== "..")
    .join("/");
}

/**
 * pattern + { url, title, date, mode } + ext → "dir/name.ext" (≤ 180 chars before the extension).
 * part/parts → "-1", "-2"… suffix when a capture is split into several files.
 */
export function buildFilename(pattern, { url = "", title = "", date = new Date(), mode = "" } = {}, ext = "png", { dir = "", part = 0, parts = 1 } = {}) {
  const u = urlParts(url);
  const raw = (pattern || DEFAULT_PATTERN).replace(/\{(\w+)(?::([^}]*))?\}/g, (m, name, arg) => {
    switch (name) {
      case "url":
        return u.url;
      case "domain":
        return u.domain;
      case "path":
        return u.path;
      case "title":
        return title;
      case "mode":
        return mode;
      case "date":
        return formatDate(date, arg || "yyyy-MM-dd-HH_mm_ss");
      default:
        return m;
    }
  });
  let name = sanitize(raw) || "screencapture";
  if (name.length > 180) name = name.slice(0, 180);
  if (parts > 1) name += `-${part + 1}`;
  const d = sanitizeDir(dir);
  return `${d ? d + "/" : ""}${name}.${ext}`;
}
