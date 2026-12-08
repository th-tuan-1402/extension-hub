// URL normalization: one key per page, so the same article read through a tracking link,
// with/without "www.", a trailing slash or an in-page #anchor shares its highlights.
// Hash routes (#/…, #!/…) are kept because single-page apps use them as real pages.

const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|msclkid|mc_cid|mc_eid|igshid|yclid|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|wt_mc|ref_src|ref_url|__s|_ga|_gl)$/i;

/** @param {string} href @returns {string} */
export function normalizeUrl(href) {
  if (!href) return "";
  let u;
  try {
    u = new URL(href);
  } catch {
    return String(href);
  }
  if (!/^(https?|file|ftp):$/.test(u.protocol)) return u.href; // about:, data:, chrome-extension: … as is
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

/** Site label for grouping/filtering ("example.com"). */
export function siteOf(href) {
  try {
    const u = new URL(href);
    if (u.protocol === "file:") return "file";
    return u.hostname.replace(/^www\./, "") || u.protocol.replace(":", "");
  } catch {
    return "";
  }
}

/** Simple wildcard pattern ("medium.com/*", "*.notion.so") against a URL without its scheme. */
export function matchesPattern(href, pattern) {
  const p = String(pattern ?? "").trim();
  if (!p) return false;
  const target = normalizeUrl(href).replace(/^[a-z]+:\/\//, "");
  const bare = p.replace(/^[a-z]+:\/\//i, "").replace(/^www\./, "");
  const re = new RegExp("^" + bare.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (bare.endsWith("*") ? "" : "(/.*)?") + "$", "i");
  return re.test(target);
}
