// Notebook dashboard numbers — pure (no DOM, no chrome.*), unit-tested.
// Everything is computed from the items the notebook currently shows (its filters apply) and their sightings.
import { STATUSES } from "./model.js";
import { siteOf } from "./url.js";

const DAY = 864e5;

/** Local midnight of t. */
export const dayStart = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** Local midnight of the Monday of t's week. */
export const weekStart = (t) => {
  const d = new Date(dayStart(t));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
};

const savedAt = (it) => it.firstSeen ?? it.createdAt ?? 0;
const top = (map, n) => [...map].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n);

/**
 * items: notebook items (already filtered); sightings: Map(itemId → [sighting]) or array.
 * → { total, byStatus, added7, addedPrev7, seen30, weekly[{ start, n, byStatus }], daily[{ start, n }],
 *     langs[[lang, n]], sites[[site, n]], tags[[tag, n]], topSeen[{ id, text, lang, status, seen }] }
 */
export function dashData(items, sightings, { now = Date.now(), weeks = 12, days = 30 } = {}) {
  const live = items.filter((it) => !it.deleted);
  const ids = new Set(live.map((it) => it.id));
  const sis = (sightings instanceof Map ? [...sightings.values()].flat() : sightings ?? []).filter((s) => !s.deleted && ids.has(s.key));

  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const it of live) if (it.status in byStatus) byStatus[it.status]++;

  const today = dayStart(now);
  const t7 = today - 6 * DAY; // last 7 days incl. today
  const added7 = live.filter((it) => savedAt(it) >= t7).length;
  const addedPrev7 = live.filter((it) => savedAt(it) >= t7 - 7 * DAY && savedAt(it) < t7).length;

  // words saved per week (oldest → newest), split by current status
  const w0 = weekStart(now);
  const weekly = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(w0);
    d.setDate(d.getDate() - 7 * i);
    weekly.push({ start: d.getTime(), n: 0, byStatus: Object.fromEntries(STATUSES.map((s) => [s, 0])) });
  }
  for (const it of live) {
    const ws = weekStart(savedAt(it));
    const w = weekly.find((x) => x.start === ws);
    if (!w) continue;
    w.n++;
    if (it.status in w.byStatus) w.byStatus[it.status]++;
  }

  // sightings (page loads that met a notebook word) per day
  const daily = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    daily.push({ start: d.getTime(), n: 0 });
  }
  const dayIdx = new Map(daily.map((d, i) => [d.start, i]));
  let seen30 = 0;
  for (const s of sis) {
    const i = dayIdx.get(dayStart(s.at ?? 0));
    if (i == null) continue;
    const c = s.count ?? 1;
    daily[i].n += c;
    seen30 += c;
  }

  const langs = new Map();
  const tags = new Map();
  for (const it of live) {
    langs.set(it.lang, (langs.get(it.lang) ?? 0) + 1);
    for (const t of it.tags ?? []) tags.set(t, (tags.get(t) ?? 0) + 1);
  }

  // words per site: the page a word was saved from + every page it was met on (each word once per site)
  const siteWords = new Map();
  const add = (site, id) => site && (siteWords.get(site) ?? siteWords.set(site, new Set()).get(site)).add(id);
  for (const it of live) add(siteOf(it.url ?? ""), it.id);
  for (const s of sis) add(s.site, s.key);
  const sites = new Map([...siteWords].map(([k, v]) => [k, v.size]));

  const seen = new Map();
  for (const s of sis) seen.set(s.key, (seen.get(s.key) ?? 0) + (s.count ?? 1));
  const byId = new Map(live.map((it) => [it.id, it]));
  const topSeen = top(seen, 10).map(([id, n]) => {
    const it = byId.get(id);
    return { id, text: it.text, lang: it.lang, status: it.status, seen: n };
  });

  return { total: live.length, byStatus, added7, addedPrev7, seen30, weekly, daily, langs: top(langs, 12), sites: top(sites, 8), tags: top(tags, 10), topSeen };
}
