// Pure site-blocking logic: block list entries → declarativeNetRequest redirect rules, URL matching
// (for tabs already open), schedule windows, temporary allowances.
//   entry text: "facebook.com" (domain + subdomains), "youtube.com/shorts" (path prefix),
//   "*.reddit.com" (same as reddit.com), full URLs are accepted ("https://x.com/home" → x.com/home).
export const RULE_BASE = 7000; // dynamic rule ids 7000.. belong to this module
export const MAX_RULES = 200;

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One line → { host, path, key } | null. */
export function parseEntry(line) {
  let t = String(line ?? "").trim().toLowerCase();
  if (!t || t.startsWith("#")) return null;
  t = t.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^\*\./, "").replace(/^www\./, "");
  const cut = t.search(/[?#]/);
  if (cut >= 0) t = t.slice(0, cut);
  const slash = t.indexOf("/");
  const host = (slash >= 0 ? t.slice(0, slash) : t).replace(/:\d+$/, "").replace(/\.$/, "");
  const path = slash >= 0 ? t.slice(slash).replace(/\/+$/, "") : "";
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes(".") && host !== "localhost") return null;
  return { host, path, key: host + path };
}

/** List (array or text) → unique entries. */
export function parseList(list) {
  const lines = Array.isArray(list) ? list : String(list ?? "").split(/[\n,]+/);
  const seen = new Set();
  const out = [];
  for (const l of lines) {
    const e = parseEntry(l);
    if (e && !seen.has(e.key)) {
      seen.add(e.key);
      out.push(e);
    }
  }
  return out;
}

/** RE2-compatible regex of one entry (the whole URL). */
export function entryRegex(e) {
  const path = e.path ? escRe(e.path) + "([/?#].*)?" : "([/?#].*)?";
  return `^https?://([^/?#]*\\.)?${escRe(e.host)}(:[0-9]+)?${path}$`;
}

export function matches(url, entries) {
  return entries.find((e) => new RegExp(entryRegex(e), "i").test(url)) ?? null;
}

/** Allowances still running: { [key]: until } → keys. */
export const allowedKeys = (allow, now = Date.now()) => new Set(Object.entries(allow ?? {}).filter(([, t]) => t > now).map(([k]) => k));

/** DNR rules: redirect main-frame navigations of every blocked entry to the "blocked" page (#<original url>). */
export function buildRules(entries, pageUrl, allow = new Set()) {
  return entries
    .filter((e) => !allow.has(e.key))
    .slice(0, MAX_RULES)
    .map((e, i) => ({
      id: RULE_BASE + i,
      priority: 1,
      action: { type: "redirect", redirect: { regexSubstitution: `${pageUrl}#\\0` } },
      condition: { regexFilter: entryRegex(e), isUrlFilterCaseSensitive: false, resourceTypes: ["main_frame"] },
    }));
}

const toMin = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm ?? "").trim());
  return m ? Math.min(24 * 60, Number(m[1]) * 60 + Number(m[2])) : null;
};

/**
 * Is `date` inside one of the schedule windows? window = { days: [0..6] (0 = Sunday), from: "09:00", to: "11:30" }.
 * A window that ends before it starts runs over midnight (22:00 → 06:00; days = the day it starts).
 */
export function inWindow(windows, date = new Date()) {
  const day = date.getDay();
  const min = date.getHours() * 60 + date.getMinutes();
  for (const w of windows ?? []) {
    const a = toMin(w.from);
    const b = toMin(w.to);
    if (a == null || b == null || a === b) continue;
    const days = w.days?.length ? w.days : [0, 1, 2, 3, 4, 5, 6];
    if (a < b) {
      if (days.includes(day) && min >= a && min < b) return true;
    } else {
      if (days.includes(day) && min >= a) return true;
      if (days.includes((day + 6) % 7) && min < b) return true;
    }
  }
  return false;
}

/** The original URL carried in the blocked page's fragment (only http(s)). */
export function originalUrl(hash) {
  const u = String(hash ?? "").replace(/^#/, "");
  if (!/^https?:\/\//i.test(u)) return "";
  try {
    return new URL(u).href;
  } catch {
    return "";
  }
}
