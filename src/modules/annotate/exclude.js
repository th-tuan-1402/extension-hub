// Pages the annotation engine leaves alone — m:annotate.exclude, one pattern per entry (pure, unit-tested):
//   "example.com"          the site and all its subdomains (www. is ignored)
//   "*.example.com"        same
//   "example.com/docs"     exactly that page (host + path; query and #hash ignored)
//   "example.com/docs/*"   * = anything: every page under /docs/
// A scheme ("https://…") is dropped; letters are compared lower-case.

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;
const escape = (s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
const wild = (p) => new RegExp(`^${p.split("*").map(escape).join(".*")}$`);

/** One entry as typed / stored → canonical form ("" = ignore). */
export function normPattern(p) {
  let s = String(p ?? "").trim().toLowerCase();
  if (!s || s.startsWith("#")) return "";
  s = s.replace(SCHEME, "").replace(/[?#].*$/, "").replace(/^\*\./, "").replace(/^www\./, "").replace(/^([^/:]*):\d+/, "$1"); // ports are not compared
  const slash = s.indexOf("/");
  if (slash >= 0 && s.length > slash + 1 && s.endsWith("/")) s = s.slice(0, -1); // "a.com/docs/" = "a.com/docs"; "a.com/" = home page only
  return s;
}

/** URL → { host, path } of an http(s) / file page, or null (chrome://, about:, extension pages…). */
export function pageOf(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^(https?|file):$/.test(u.protocol)) return null;
  let path = decodeURIComponentSafe(u.pathname).toLowerCase() || "/";
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return { host: u.hostname.toLowerCase().replace(/^www\./, ""), path };
}

function decodeURIComponentSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const isSitePattern = (p) => !p.includes("/");

function matches(p, pg) {
  if (isSitePattern(p)) return p.includes("*") ? wild(p).test(pg.host) : pg.host === p || pg.host.endsWith(`.${p}`);
  return wild(p).test(pg.host + pg.path);
}

/** Entries of `patterns` that match `url` → { site: [...], page: [...] } (original spellings). */
export function matching(url, patterns) {
  const pg = pageOf(url);
  const out = { site: [], page: [] };
  if (!pg) return out;
  for (const raw of patterns ?? []) {
    const p = normPattern(raw);
    if (p && matches(p, pg)) out[isSitePattern(p) ? "site" : "page"].push(raw);
  }
  return out;
}

export function isExcluded(url, patterns) {
  const m = matching(url, patterns);
  return m.site.length > 0 || m.page.length > 0;
}

/** The entry that excludes this site / this page (for the context menu), or "" for other URLs. */
export function entryFor(url, scope) {
  const pg = pageOf(url);
  if (!pg) return "";
  if (scope === "site") return pg.host;
  return pg.host + pg.path;
}

/**
 * Add / remove the exclusion of `url` for `scope` ("site" | "page") → new list (null = unchanged).
 * Removing drops every entry of that kind that matches the URL (also wildcards typed by hand).
 */
export function toggleExclusion(patterns, url, scope, on) {
  const list = [...(patterns ?? [])];
  const m = matching(url, list)[scope];
  if (on) {
    if (m.length) return null;
    const e = entryFor(url, scope);
    if (!e) return null;
    return [...list, e];
  }
  if (!m.length) return null;
  const drop = new Set(m);
  return list.filter((p) => !drop.has(p));
}

/** Text area ↔ list: one entry per line, blanks and duplicates dropped, order kept. */
export function parseList(text) {
  const seen = new Set();
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    const k = normPattern(t);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}
