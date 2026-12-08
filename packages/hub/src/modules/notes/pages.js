// Pure Markdown building for the SilverBullet export (no chrome.*, no DOM) — unit-tested.
//
// Every exported page has one hub-owned region: the frontmatter + the section between
// MARK_START / MARK_END. The frontmatter carries `lenshub_hash`, a hash of that region (with the
// hash value blanked), so any device can tell whether the region is exactly what the hub wrote.
// Text the user adds outside the region (between the frontmatter and MARK_START, or after
// MARK_END) is kept on every rewrite.

export const MARK_START = "<!-- lens-hub:start -->";
export const MARK_END = "<!-- lens-hub:end -->";
export const HASH_KEY = "lenshub_hash";

/** cyrb53: fast 53-bit string hash → 14 hex chars. */
export function hash(str) {
  const s = String(str ?? "");
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0").slice(2) + (h1 >>> 0).toString(16).padStart(8, "0");
}

// ---------------- page names ----------------

// SilverBullet link syntax ([[a|b]], [[a#h]], [[a$id]], [[a@pos]], ^), file-system illegal chars, controls.
const ILLEGAL = /[\u0000-\u001f\u007f<>:"/\\|?*#^[\]$@{}]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** One safe path segment: no illegal characters, ≤ max chars; a last segment never looks like "file.ext". */
export function safeSegment(s, max = 80, { last = true } = {}) {
  let t = String(s ?? "")
    .normalize("NFC")
    .replace(ILLEGAL, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s_-]+/, "")
    .replace(/[.\s]+$/, "");
  const chars = [...t];
  if (chars.length > max) t = chars.slice(0, max - 1).join("").trim() + "…";
  // SilverBullet treats a name ending in ".ext" as a document (attachment), not a page
  if (last) t = t.replace(/\.(?=[A-Za-z0-9]{1,6}$)/, "․");
  if (RESERVED.test(t)) t += "_";
  return t;
}

/** Root folder from settings: safe segments joined by "/", default "LensHub". */
export function safeRoot(root) {
  const parts = String(root ?? "")
    .split("/")
    .map((p, i, all) => safeSegment(p, 60, { last: i === all.length - 1 }))
    .filter(Boolean);
  return parts.length ? parts.join("/") : "LensHub";
}

/**
 * Stable unique names: entries [{ id, base, createdAt }] → Map id → name. The oldest entry of a
 * group of equal names (case-insensitive) keeps the plain name, the others get " (<hash of id>)".
 */
export function assignNames(entries) {
  const groups = new Map();
  for (const e of entries) {
    const k = e.base.toLowerCase();
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const out = new Map();
  for (const list of groups.values()) {
    list.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || String(a.id).localeCompare(String(b.id)));
    list.forEach((e, i) => out.set(e.id, i === 0 ? e.base : `${e.base} (${hash(e.id).slice(0, 6)})`));
  }
  return out;
}

export function siteOf(url) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:www\.)?([^/:?#]+)/i.exec(url ?? "");
  return m ? m[1].toLowerCase() : "";
}

function pathTitle(url) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^/]*(\/[^?#]*)?/i.exec(url ?? "");
  const p = decodeSafe((m?.[1] ?? "").replace(/\/+$/, ""));
  return p.split("/").filter(Boolean).slice(-2).join(" ") || "";
}

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ---------------- inline escaping ----------------

/**
 * Text from the data → safe inline Markdown for SilverBullet: one line, no wiki links, no Lua
 * directives (${…}), no accidental hashtags, no raw HTML.
 */
export function inline(s) {
  return escapeLine(String(s ?? "").replace(/\s*\r?\n\s*/g, " ").trim());
}

function escapeLine(s) {
  return s
    .replace(/\[\[/g, "[​[")
    .replace(/\$\{/g, "$​{")
    .replace(/</g, "&lt;")
    .replace(/(^|[\s(])#(?=[^\s#])/g, "$1\\#");
}

/** Table cell: inline + escaped pipes. */
export const cell = (s) => inline(s).replace(/\|/g, "\\|");

/** Multi-line text kept as lines (block quotes, notes, AI summaries). */
export const lines = (s) =>
  String(s ?? "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split("\n")
    .map((l) => escapeLine(l.replace(/\s+$/, "")));

const linkLabel = (s) => inline(s).replace(/\]/g, ")").replace(/\[/g, "(").replace(/\|/g, "/");
export const wiki = (name, label) => (label && label !== name ? `[[${name}|${linkLabel(label)}]]` : `[[${name}]]`);
const safeUrl = (u) => (/^(https?|ftp|file):\/\//i.test(u ?? "") ? String(u).replace(/[()\s<>]/g, (c) => encodeURIComponent(c)) : "");
export const link = (label, url) => (safeUrl(url) ? `[${linkLabel(label)}](${safeUrl(url)})` : inline(label));

/** A tag usable as a SilverBullet hashtag / frontmatter tag. */
export function tagName(t, prefix = "") {
  let s = String(t ?? "")
    .trim()
    .replace(/^#+/, "")
    .replace(/[\s!@#$%^&*(),.?":{}|<>\\[\]'`;=+~]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!s) return "";
  if (/^\d+$/.test(s)) s = `t${s}`;
  return `${prefix}${s}`;
}

const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : "");
const yaml = (v) => (typeof v === "string" ? JSON.stringify(v) : String(v));

// ---------------- sealed region ----------------

/**
 * The hub-owned region of a page: frontmatter (fields + tags + hash) and the marked body.
 * fields: [[key, value]] (strings are JSON-quoted), tags: string[].
 */
export function region({ tags = [], fields = [], body }) {
  const fm = ["---"];
  if (tags.length) fm.push("tags:", ...tags.map((t) => `- ${t}`));
  for (const [k, v] of fields) if (v !== undefined && v !== null && v !== "") fm.push(`${k}: ${yaml(v)}`);
  fm.push(`${HASH_KEY}: `, "---");
  const unsealed = `${fm.join("\n")}\n${MARK_START}\n${body.replace(/\s+$/, "")}\n${MARK_END}`;
  return seal(unsealed);
}

const HASH_LINE = new RegExp(`^${HASH_KEY}: ?([0-9a-f]*)$`, "m");

function seal(unsealed) {
  return unsealed.replace(HASH_LINE, `${HASH_KEY}: ${hash(unsealed)}`);
}

/** Is this region (frontmatter + "\n" + section) exactly what the hub wrote? */
export function verify(canonical) {
  const m = HASH_LINE.exec(canonical);
  if (!m || !m[1]) return false;
  return hash(canonical.replace(HASH_LINE, `${HASH_KEY}: `)) === m[1];
}

/**
 * Split a page: { fm, before, section, after, ours, broken }.
 * fm = frontmatter incl. both "---" lines (null if none); section = MARK_START…MARK_END (null if
 * the markers are missing / repeated / out of order); ours = frontmatter has our hash field.
 */
export function parsePage(text) {
  const t = String(text ?? "").replace(/\r\n/g, "\n");
  let fm = null;
  let body = t;
  if (t.startsWith("---\n")) {
    const m = /\n---[ \t]*(\n|$)/.exec(t.slice(3));
    if (m) {
      const end = 3 + m.index + 1 + 3; // through the closing ---
      fm = t.slice(0, end);
      body = t.slice(end + (t[end] === "\n" ? 1 : 0));
    }
  }
  const ours = !!fm && HASH_LINE.test(fm);
  const i = body.indexOf(MARK_START);
  const j = body.indexOf(MARK_END);
  const once = (k) => body.indexOf(k, body.indexOf(k) + 1) < 0;
  if (i < 0 || j < i || !once(MARK_START) || !once(MARK_END)) return { fm, before: body, section: null, after: "", ours, broken: true };
  return { fm, before: body.slice(0, i), section: body.slice(i, j + MARK_END.length), after: body.slice(j + MARK_END.length), ours, broken: false };
}

const canonicalOf = (p) => `${p.fm}\n${p.section}`;

/**
 * Decide how to write `next` (a fresh region) over the page's current text (null = missing).
 * → { action: "create" | "update" | "same" | "conflict", text?, reason? }
 *   reason: "foreign" (page not written by the hub) | "markers" (markers removed) | "edited".
 * force: overwrite an edited region / restore removed markers (text outside is still kept).
 */
export function planWrite(current, next, { force = false } = {}) {
  if (current == null) return { action: "create", text: next + "\n" };
  const p = parsePage(current);
  const n = parsePage(next);
  if (!p.ours) return { action: "conflict", reason: "foreign" };
  if (p.broken) {
    if (!force) return { action: "conflict", reason: "markers" };
    const rest = p.before.replace(/^\n+/, "");
    return { action: "update", text: `${next}\n${rest ? "\n" + rest : ""}` };
  }
  if (canonicalOf(p) === next) return { action: "same" };
  if (!verify(canonicalOf(p)) && !force) return { action: "conflict", reason: "edited" };
  let after = p.after;
  if (!after.endsWith("\n")) after += "\n";
  return { action: "update", text: `${n.fm}\n${p.before}${n.section}${after}` };
}

/**
 * Should a page whose source data is gone be deleted? Only when it is ours, unedited and holds
 * no text of the user. → { action: "gone" | "delete" | "keep", reason? }
 */
export function planDelete(current) {
  if (current == null) return { action: "gone" };
  const p = parsePage(current);
  if (!p.ours) return { action: "keep", reason: "foreign" };
  if (p.broken) return { action: "keep", reason: "markers" };
  if (!verify(canonicalOf(p))) return { action: "keep", reason: "edited" };
  if (p.before.trim() || p.after.trim()) return { action: "keep", reason: "user-text" };
  return { action: "delete" };
}

export const isOurs = (text) => text != null && parsePage(text).ours;

export const REASONS = {
  foreign: "trang có sẵn, không do Lens Hub tạo",
  markers: "dấu <!-- lens-hub:… --> đã bị xoá",
  edited: "phần do Lens Hub quản lý đã bị sửa trên SilverBullet",
  "user-text": "có nội dung bạn tự thêm",
};

// ---------------- highlights ----------------

const COLOR_NAMES = [
  [15, "đỏ", "🟥"],
  [45, "cam", "🟧"],
  [70, "vàng", "🟨"],
  [170, "xanh lá", "🟩"],
  [250, "xanh dương", "🟦"],
  [300, "tím", "🟪"],
  [345, "hồng", "🌸"],
  [361, "đỏ", "🟥"],
];

/** "#ffe066" → { name: "vàng", icon: "🟨" } (by hue; greys / unknown → "xám" / "màu"). */
export function colorLabel(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(hex ?? "").trim());
  if (!m) return { name: "màu", icon: "🖍" };
  let x = m[1];
  if (x.length === 3) x = [...x].map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (sat < 0.15) return l > 0.85 ? { name: "trắng", icon: "⬜" } : { name: "xám", icon: "⬜" };
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  const [, name, icon] = COLOR_NAMES.find(([lim]) => hue < lim);
  return { name, icon };
}

export function sortHighlights(items) {
  return [...items].sort((a, b) => (a.frame || "").localeCompare(b.frame || "") || (a.start ?? 0) - (b.start ?? 0) || (a.createdAt ?? 0) - (b.createdAt ?? 0));
}

/** Group highlight items by page key, joining page records (stub when the page has none). */
export function groupHighlights(items = [], pages = []) {
  const byKey = new Map(pages.filter((p) => !p.deleted).map((p) => [p.key ?? p.id, p]));
  const groups = new Map();
  for (const it of items) {
    if (it.deleted || !it.key) continue;
    if (!groups.has(it.key)) groups.set(it.key, { page: byKey.get(it.key) ?? { key: it.key, url: it.url, title: it.title, createdAt: it.createdAt }, items: [] });
    groups.get(it.key).items.push(it);
  }
  for (const [k, p] of byKey) {
    const worth = p.bookmarked || p.note?.trim() || p.tags?.length || p.summary?.text;
    if (!groups.has(k) && worth) groups.set(k, { page: p, items: [] });
  }
  return [...groups.values()];
}

function highlightBlock(it, prefix) {
  const out = [];
  if (it.kind === "image") {
    const src = it.image?.src;
    out.push(safeUrl(src) ? `![${linkLabel(it.image?.alt ?? "")}](${safeUrl(src)})` : `> [Ảnh${it.image?.alt ? ": " + inline(it.image.alt) : ""}]`);
  } else {
    out.push(...lines(it.text).map((l) => (l ? `> ${l}` : ">")));
  }
  const c = colorLabel(it.color);
  const meta = [
    `${c.icon} ${c.name}`,
    it.style === "underline" ? "gạch chân" : "",
    it.frame ? `trong khung ${inline(siteOf(it.frame) || it.frame)}` : "",
    (it.tags ?? []).map((t) => tagName(t, prefix)).filter(Boolean).map((t) => `#${t}`).join(" "),
    day(it.createdAt),
  ].filter(Boolean);
  out.push("", meta.join(" · "));
  if (it.note?.trim()) {
    const [first, ...rest] = lines(it.note);
    out.push("", `**Ghi chú:** ${first}`, ...rest);
  }
  return out.join("\n");
}

function highlightPage(group, name, ctx) {
  const { page, items } = group;
  const title = page.title || page.url || page.key;
  const url = page.url || page.key;
  const site = page.site || siteOf(url);
  const tags = ["lenshub/highlight", ...(page.tags ?? []).map((t) => tagName(t, ctx.prefix)).filter(Boolean)];
  const body = [`# ${link(title, url)}`, ""];
  body.push([wiki(ctx.hlIndex, "Highlights"), inline(site), page.bookmarked ? "★ đã lưu" : "", `${items.length} highlight`].filter(Boolean).join(" · "));
  if (page.note?.trim()) body.push("", "## Ghi chú trang", "", ...lines(page.note));
  if (page.summary?.text?.trim()) {
    const kind = page.summary.kind === "highlights" ? "các highlight" : "trang";
    body.push("", `## Tóm tắt AI (${kind})`, "", ...lines(page.summary.text));
  }
  if (items.length) {
    body.push("", `## Highlight (${items.length})`);
    for (const it of sortHighlights(items)) body.push("", highlightBlock(it, ctx.prefix));
  }
  return {
    path: name,
    text: region({
      tags,
      fields: [
        ["url", url],
        ["site", site],
        ["bookmarked", !!page.bookmarked],
        ["highlights", items.length],
        ["created", day(page.createdAt ?? items[0]?.createdAt)],
      ],
      body: body.join("\n"),
    }),
  };
}

function highlightIndex(groups, names, ctx) {
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const bySite = new Map();
  for (const g of groups) {
    const site = g.page.site || siteOf(g.page.url || g.page.key) || "khác";
    if (!bySite.has(site)) bySite.set(site, []);
    bySite.get(site).push(g);
  }
  const body = ["# Highlights", "", `${groups.length} trang · ${total} highlight · ${wiki(ctx.root, "Lens Hub")}`];
  for (const site of [...bySite.keys()].sort((a, b) => Number(a > b) - Number(a < b))) {
    const list = bySite.get(site).sort((a, b) => (b.page.createdAt ?? 0) - (a.page.createdAt ?? 0));
    body.push("", `## ${inline(site)} (${list.length})`, "");
    for (const g of list) {
      const extra = [
        `${g.items.length} highlight`,
        g.page.bookmarked ? "★" : "",
        (g.page.tags ?? []).map((t) => tagName(t, ctx.prefix)).filter(Boolean).map((t) => `#${t}`).join(" "),
      ].filter(Boolean);
      body.push(`- ${wiki(names.get(g.page.key ?? g.page.id), g.page.title || g.page.url || g.page.key)} — ${extra.join(" · ")}`);
    }
  }
  return { path: ctx.hlIndex, text: region({ tags: ["lenshub/highlight"], fields: [["pages", groups.length], ["highlights", total]], body: body.join("\n") }) };
}

export function highlightPages({ items = [], pages = [] }, ctx) {
  const groups = groupHighlights(items, pages);
  if (!groups.length) return [];
  const names = assignNames(
    groups.map((g) => {
      const url = g.page.url || g.page.key;
      const site = safeSegment(g.page.site || siteOf(url), 60, { last: false }) || "khác";
      const title = safeSegment(g.page.title) || safeSegment(pathTitle(url)) || safeSegment(site) || "trang";
      return { id: g.page.key ?? g.page.id, base: `${ctx.hlIndex}/${site}/${title}`, createdAt: g.page.createdAt ?? g.items[0]?.createdAt };
    }),
  );
  return [highlightIndex(groups, names, ctx), ...groups.map((g) => highlightPage(g, names.get(g.page.key ?? g.page.id), ctx))];
}

// ---------------- vocab ----------------

export const STATUS_LABEL = { new: "Mới", learning: "Đang học", known: "Đã thuộc" };
export const LANG_LABEL = { ja: "Tiếng Nhật", en: "Tiếng Anh", zh: "Tiếng Trung", ko: "Tiếng Hàn", vi: "Tiếng Việt" };
const LANG_ORDER = ["ja", "en", "zh", "ko", "vi"];
const langRank = (l) => (LANG_ORDER.includes(l) ? LANG_ORDER.indexOf(l) : LANG_ORDER.length);

/** Sentence / source of an item, falling back to its latest local sighting. */
function sourceOf(it, sightings) {
  const latest = (sightings?.get(it.id) ?? []).reduce((a, s) => (!a || (s.at ?? 0) > (a.at ?? 0) ? s : a), null);
  return { sentence: it.sentence || latest?.sentence || "", url: it.url || latest?.url || "" };
}

function vocabTable(items, ctx, { status = false } = {}) {
  const out = [];
  const byLang = new Map();
  for (const it of items) {
    const l = it.lang || "und";
    if (!byLang.has(l)) byLang.set(l, []);
    byLang.get(l).push(it);
  }
  const langs = [...byLang.keys()].sort((a, b) => langRank(a) - langRank(b) || a.localeCompare(b));
  for (const lang of langs) {
    const list = byLang.get(lang).sort((a, b) => (b.firstSeen ?? b.createdAt ?? 0) - (a.firstSeen ?? a.createdAt ?? 0) || a.text.localeCompare(b.text));
    const hasReading = list.some((it) => it.reading || it.ipa);
    const hasHv = list.some((it) => it.hanviet);
    const cols = [
      ["Từ", (it) => `**${cell(it.text)}**`],
      hasReading && [lang === "en" ? "IPA" : "Cách đọc / IPA", (it) => cell([it.reading, it.ipa].filter(Boolean).join(" · "))],
      hasHv && ["Hán Việt", (it) => cell(it.hanviet)],
      ["Nghĩa", (it) => [cell(it.meaning), it.note?.trim() ? `_${cell(it.note)}_` : ""].filter(Boolean).join(" — ")],
      ["Câu", (it) => cell(sourceOf(it, ctx.sightings).sentence)],
      ["Nguồn", (it) => {
        const u = sourceOf(it, ctx.sightings).url;
        return u ? link(siteOf(u) || "link", u).replace(/\|/g, "\\|") : "";
      }],
      status && ["Trạng thái", (it) => STATUS_LABEL[it.status] ?? cell(it.status)],
    ].filter(Boolean);
    out.push("", `## ${LANG_LABEL[lang] ?? inline(lang)} (${list.length})`, "");
    out.push(`| ${cols.map((c) => c[0]).join(" | ")} |`, `|${cols.map(() => "---").join("|")}|`);
    for (const it of list) out.push(`| ${cols.map((c) => c[1](it) || " ").join(" | ")} |`);
  }
  return out;
}

export function vocabPages({ vocab = [], sightings = [], rules = [] }, ctx) {
  const items = vocab.filter((it) => !it.deleted && it.text);
  if (!items.length) return [];
  const bySight = new Map();
  for (const s of sightings) {
    if (s.deleted || !s.key) continue;
    if (!bySight.has(s.key)) bySight.set(s.key, []);
    bySight.get(s.key).push(s);
  }
  const vctx = { ...ctx, sightings: bySight };
  const base = ctx.vocabIndex;
  const pages = [];
  const back = wiki(base, "Sổ từ");

  const statusName = (st) => `${base}/${safeSegment(STATUS_LABEL[st] ?? st)}`;
  const statuses = [...new Set(items.map((it) => it.status || "new"))].sort((a, b) => Object.keys(STATUS_LABEL).indexOf(a) - Object.keys(STATUS_LABEL).indexOf(b));
  for (const st of statuses) {
    const list = items.filter((it) => (it.status || "new") === st);
    const label = STATUS_LABEL[st] ?? st;
    pages.push({
      path: statusName(st),
      text: region({ tags: ["lenshub/vocab"], fields: [["status", st], ["words", list.length]], body: [`# ${inline(label)}`, "", `${list.length} từ · ${back}`, ...vocabTable(list, vctx)].join("\n") }),
    });
  }

  const tagMap = new Map();
  for (const it of items) for (const t of new Set(it.tags ?? [])) if (String(t).trim()) (tagMap.get(t) ?? tagMap.set(t, []).get(t)).push(it);
  const tagNames = assignNames([...tagMap.keys()].map((t) => ({ id: t, base: `${base}/thẻ/${safeSegment(t) || "thẻ"}`, createdAt: 0 })));
  for (const [t, list] of tagMap) {
    pages.push({
      path: tagNames.get(t),
      text: region({ tags: ["lenshub/vocab"], fields: [["tag", t], ["words", list.length]], body: [`# Thẻ: ${inline(t)}`, "", `${list.length} từ · ${back}`, ...vocabTable(list, vctx, { status: true })].join("\n") }),
    });
  }

  const ruleLabel = new Map(rules.map((r) => [r.id, r.name || r.id]));
  const ruleMap = new Map();
  for (const it of items) for (const r of new Set(it.rules ?? [])) if (r) (ruleMap.get(r) ?? ruleMap.set(r, []).get(r)).push(it);
  const ruleNames = assignNames([...ruleMap.keys()].map((r) => ({ id: r, base: `${base}/quy tắc/${safeSegment(ruleLabel.get(r) ?? r) || "quy tắc"}`, createdAt: 0 })));
  for (const [r, list] of ruleMap) {
    const label = ruleLabel.get(r) ?? r;
    pages.push({
      path: ruleNames.get(r),
      text: region({ tags: ["lenshub/vocab"], fields: [["rule", label], ["words", list.length]], body: [`# Quy tắc: ${inline(label)}`, "", `${list.length} từ · ${back}`, ...vocabTable(list, vctx, { status: true })].join("\n") }),
    });
  }

  const idx = ["# Sổ từ", "", `**${items.length}** từ · ${wiki(ctx.root, "Lens Hub")}`, "", "## Theo trạng thái", ""];
  for (const st of statuses) idx.push(`- ${wiki(statusName(st), STATUS_LABEL[st] ?? st)} — ${items.filter((it) => (it.status || "new") === st).length}`);
  const langs = [...new Set(items.map((it) => it.lang || "und"))].sort((a, b) => langRank(a) - langRank(b) || a.localeCompare(b));
  idx.push("", "## Theo ngôn ngữ", "", ...langs.map((l) => `- ${LANG_LABEL[l] ?? inline(l)}: ${items.filter((it) => (it.lang || "und") === l).length}`));
  if (tagMap.size) {
    idx.push("", "## Theo thẻ", "");
    for (const t of [...tagMap.keys()].sort((a, b) => a.localeCompare(b))) idx.push(`- ${wiki(tagNames.get(t), t)} — ${tagMap.get(t).length}`);
  }
  if (ruleMap.size) {
    idx.push("", "## Theo quy tắc tự thu thập", "");
    for (const r of [...ruleMap.keys()].sort((a, b) => String(ruleLabel.get(a) ?? a).localeCompare(String(ruleLabel.get(b) ?? b)))) idx.push(`- ${wiki(ruleNames.get(r), ruleLabel.get(r) ?? r)} — ${ruleMap.get(r).length}`);
  }
  pages.unshift({ path: base, text: region({ tags: ["lenshub/vocab"], fields: [["words", items.length]], body: idx.join("\n") }) });
  return pages;
}

// ---------------- all pages ----------------

/**
 * data = { items, pages, vocab, sightings, rules } (store records), opts = { root, tagPrefix,
 * highlights, vocab } → [{ path (page name, no ".md"), text (sealed region) }].
 */
export function buildPages(data, opts = {}) {
  const root = safeRoot(opts.root);
  const prefix = String(opts.tagPrefix ?? "").replace(/[^\p{L}\p{N}/_-]/gu, "");
  const ctx = { root, prefix, hlIndex: `${root}/Highlights`, vocabIndex: `${root}/Sổ từ` };
  const out = [];
  const hl = opts.highlights !== false ? highlightPages(data, ctx) : [];
  const vc = opts.vocab !== false ? vocabPages(data, ctx) : [];
  if (hl.length || vc.length) {
    const body = ["# Lens Hub", "", "Dữ liệu xuất một chiều từ tiện ích Lens Hub. Phần giữa hai dấu `lens-hub` do tiện ích ghi lại mỗi lần xuất — ghi chú riêng hãy viết bên ngoài phần đó (hoặc ở trang khác).", ""];
    if (hl.length) body.push(`- ${wiki(ctx.hlIndex, "Highlights")} — ${hl.length - 1} trang`);
    if (vc.length) body.push(`- ${wiki(ctx.vocabIndex, "Sổ từ")} — ${(data.vocab ?? []).filter((v) => !v.deleted && v.text).length} từ`);
    out.push({ path: root, text: region({ tags: ["lenshub"], body: body.join("\n") }) });
  }
  return [...out, ...hl, ...vc];
}
