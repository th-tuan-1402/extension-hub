// URL helpers (same rules as the highlight module, kept local so modules stay independent):
// one key per page — tracking params, "www.", trailing slash and in-page #anchors are dropped.

const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|_ga|_gl)$/i;

/** @param {string} href @returns {string} */
export function normalizeUrl(href) {
  if (!href) return "";
  let u;
  try {
    u = new URL(href);
  } catch {
    return String(href);
  }
  if (!/^(https?|file|ftp):$/.test(u.protocol)) return u.href;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const port = u.port ? `:${u.port}` : "";
  let path = u.pathname || "/";
  if (path.length > 1) path = path.replace(/\/+$/, "") || "/";
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k));
  params.sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0));
  const search = params.length ? "?" + new URLSearchParams(params).toString() : "";
  const hash = /^#!?\//.test(u.hash) ? u.hash : "";
  return `${u.protocol}//${host}${port}${path}${search}${hash}`;
}

/** "example.com" for grouping / filters. */
export function siteOf(href) {
  try {
    const u = new URL(href);
    if (u.protocol === "file:") return "file";
    return u.hostname.replace(/^www\./, "") || u.protocol.replace(":", "");
  } catch {
    return "";
  }
}
