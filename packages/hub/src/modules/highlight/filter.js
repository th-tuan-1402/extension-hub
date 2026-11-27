// Library filtering & sorting (pure). groups = [{ page, items }] from export.js › groupByPage.
// f = { q, colors:Set, tags:Set, sites:Set, from, to (ms, inclusive day bounds), bookmarked, hasNote, sort }
import { siteOf } from "./url.js";

const lc = (s) => String(s ?? "").toLowerCase();

export function facets(groups) {
  const colors = new Map();
  const tags = new Map();
  const sites = new Map();
  for (const { page, items } of groups) {
    const site = page.site || siteOf(page.url || page.key);
    sites.set(site, (sites.get(site) ?? 0) + 1);
    for (const t of page.tags ?? []) tags.set(t, (tags.get(t) ?? 0) + 1);
    for (const it of items) {
      if (it.color) colors.set(it.color, (colors.get(it.color) ?? 0) + 1);
      for (const t of it.tags ?? []) tags.set(t, (tags.get(t) ?? 0) + 1);
    }
  }
  const sorted = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  return { colors: sorted(colors), tags: sorted(tags), sites: sorted(sites) };
}

export function applyFilter(groups, f = {}) {
  const q = lc(f.q).trim();
  const itemFilters = !!(q || f.colors?.size || f.from || f.to || f.hasNote);
  const out = [];
  for (const { page, items } of groups) {
    const site = page.site || siteOf(page.url || page.key);
    if (f.sites?.size && !f.sites.has(site)) continue;
    if (f.bookmarked && !page.bookmarked) continue;
    if (f.tags?.size) {
      const all = new Set([...(page.tags ?? []), ...items.flatMap((i) => i.tags ?? [])]);
      if (![...f.tags].every((t) => all.has(t))) continue;
    }
    const pageHit = q && lc(`${page.title} ${page.url} ${page.note} ${(page.tags ?? []).join(" ")}`).includes(q);
    const keep = items.filter(
      (it) =>
        (!f.colors?.size || f.colors.has(it.color)) &&
        (!f.from || (it.createdAt ?? 0) >= f.from) &&
        (!f.to || (it.createdAt ?? 0) <= f.to) &&
        (!f.hasNote || !!it.note) &&
        (!q || pageHit || lc(`${it.text} ${it.note} ${(it.tags ?? []).join(" ")}`).includes(q)),
    );
    if (itemFilters && !keep.length && !(pageHit && !f.colors?.size && !f.hasNote && !f.from && !f.to)) continue;
    out.push({ page, items: keep });
  }
  const last = (g) => Math.max(g.page.updatedAt ?? 0, ...g.items.map((i) => i.updatedAt ?? i.createdAt ?? 0));
  const sorts = {
    recent: (a, b) => last(b) - last(a),
    oldest: (a, b) => last(a) - last(b),
    title: (a, b) => lc(a.page.title || a.page.url).localeCompare(lc(b.page.title || b.page.url)),
    count: (a, b) => b.items.length - a.items.length,
  };
  return out.sort(sorts[f.sort] ?? sorts.recent);
}
