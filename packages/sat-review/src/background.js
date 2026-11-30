// Service-worker side of the review module: builds review sessions from the vocab notebook, applies
// FSRS ratings (card records in `review.cards`, history in `review.logs`), keeps the vocab status in
// step with the memory level, and shows the number of due words on the toolbar button.
import { CARDS, LOGS, makeScheduler, toRecord, toCard, levelOf, statusAfter, buildQueue, newToday, choicesFor, modesFor, reviewStats, rng } from "./srs.js";

let hub = null;
const PAGE = "modules/review/review.html";
const ALARM = "review:badge";
const ITEMS = "vocab.items";
const SIGHTINGS = "vocab.sightings";

const store = (m, p) => hub.callModule("store", m, p);
const settings = () => hub.getSettings();

let sched = null; // { key, s }
async function scheduler(s) {
  const key = `${s.retention}|${s.maxDays}`;
  if (sched?.key !== key) sched = { key, s: await makeScheduler({ retention: s.retention, maxDays: s.maxDays }) };
  return sched.s;
}

async function cardMap() {
  return new Map((await store("list", { collection: CARDS })).map((c) => [c.id, c]));
}

/** Interval (ms from now) after each grade, for the rating buttons. */
function previewOf(S, rec, now = Date.now()) {
  const out = {};
  for (const p of S.preview({ card: toCard(rec, S, now), now: new Date(now) })) out[p.grade] = Math.max(60000, +new Date(p.card.dueAt) - now);
  return out;
}

function latestSentence(it, sights) {
  if (it.sentence) return { sentence: it.sentence, url: it.url ?? "", title: "" };
  const s = (sights ?? []).filter((x) => x.sentence).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  return s ? { sentence: s.sentence, url: s.url ?? "", title: s.title ?? "" } : { sentence: "", url: it.url ?? "", title: "" };
}

async function counts(s) {
  s ??= await settings();
  const [items, cards, logs] = await Promise.all([store("list", { collection: ITEMS }), cardMap(), store("list", { collection: LOGS })]);
  const newLeft = Math.max(0, (Number(s.newPerDay) || 0) - newToday(logs));
  const q = buildQueue(items, cards, { limit: 1e9, newLeft, langs: s.langs, tags: s.tags, includeKnown: s.includeKnown });
  return { due: q.counts.due, fresh: q.counts.fresh, newLeft, total: items.length };
}

let badgeTimer = 0;
async function refreshBadge() {
  const s = await settings();
  const n = s.enabled !== false && s.badge ? (await counts(s)).due : 0;
  // on the Lens Hub button, also when this module runs as a satellite (core.badge); no hub → no badge
  await hub.callModule("core", "badge", { text: n ? (n > 999 ? "999+" : String(n)) : "", color: "#2f6fd0" }).catch(() => {});
  return n;
}
const badgeSoon = () => {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => refreshBadge().catch(() => {}), 300);
};

/** A review session: due words first, then new ones (today's allowance). `ids` = review exactly these. */
async function session({ ids = null, limit, extraNew = false } = {}) {
  const s = await settings();
  const S = await scheduler(s);
  const [items, cards, logs, sights] = await Promise.all([
    store("list", { collection: ITEMS }),
    cardMap(),
    store("list", { collection: LOGS }),
    store("list", { collection: SIGHTINGS }),
  ]);
  const newLeft = extraNew ? 1e9 : Math.max(0, (Number(s.newPerDay) || 0) - newToday(logs));
  const size = Math.max(1, Math.min(200, Number(limit ?? s.sessionSize) || 30));
  const q = buildQueue(items, cards, { limit: size, newLeft, langs: s.langs, tags: s.tags, ids, includeKnown: s.includeKnown });
  const byItem = new Map();
  for (const x of sights) (byItem.get(x.key) ?? byItem.set(x.key, []).get(x.key)).push(x);
  const rand = rng();
  const now = Date.now();
  const shape = (it, fresh) => {
    const rec = cards.get(it.id) ?? null;
    const src = latestSentence(it, byItem.get(it.id));
    const choices = choicesFor(it, items, rand);
    return { item: it, rec, fresh, level: levelOf(rec), ...src, choices, modes: modesFor(it, { choices, sentence: src.sentence }), preview: previewOf(S, rec, now) };
  };
  return {
    cards: [...q.due.map((it) => shape(it, false)), ...q.fresh.map((it) => shape(it, true))],
    counts: q.counts,
    newLeft,
    mode: s.mode,
    autoSpeak: !!s.autoSpeak,
  };
}

async function rate({ id, grade, ms = 0, mode = "flip" } = {}) {
  const s = await settings();
  const S = await scheduler(s);
  const item = await store("get", { collection: ITEMS, id });
  if (!item) throw new Error("Từ này không còn trong sổ từ");
  const prev = await store("get", { collection: CARDS, id });
  const now = Date.now();
  const res = S.review({ card: toCard(prev, S, now), grade: Number(grade), now: new Date(now) });
  const excl = s.syncProgress ? {} : { syncExclude: true };
  const rec = await store("put", { collection: CARDS, record: { ...toRecord(res.card, id, item.lang), ...excl } });
  const log = await store("put", {
    collection: LOGS,
    record: { key: id, at: now, g: Number(grade), st: prev?.st ?? 0, ms: Math.max(0, Math.round(ms)), mode, syncExclude: true },
  });
  const level = levelOf(rec);
  let status = null;
  if (s.syncStatus) {
    status = statusAfter(item.status, level);
    if (status) await hub.callModule("vocab", "setStatus", { id, status }).catch(() => (status = null));
  }
  badgeSoon();
  return {
    rec,
    level,
    preview: previewOf(S, rec, now),
    undo: { id, prev: prev ? stripMeta(prev) : null, logId: log.id, statusFrom: status ? item.status : null },
  };
}

const stripMeta = (r) => {
  const { collection, createdAt, updatedAt, deleted, localAt, ...rest } = r;
  return rest;
};

async function undo({ id, prev, logId, statusFrom } = {}) {
  if (prev) await store("put", { collection: CARDS, record: { ...prev, id } });
  else await store("remove", { collection: CARDS, id });
  if (logId) await store("remove", { collection: LOGS, id: logId });
  if (statusFrom) await hub.callModule("vocab", "setStatus", { id, status: statusFrom }).catch(() => {});
  badgeSoon();
  return true;
}

export default {
  init(h) {
    hub = h;
    chrome.alarms?.onAlarm.addListener((a) => {
      if (a.name === ALARM) refreshBadge().catch(() => {});
    });
    chrome.alarms?.get(ALARM).then((a) => a || chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: 10 })).catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && changes["m:review"]) {
        sched = null;
        badgeSoon();
      }
    });
    setTimeout(() => refreshBadge().catch(() => {}), 1500);
  },
  handlers: {
    session,
    rate,
    undo,
    counts: () => counts(),
    refreshBadge,
    /** Notebook: { [itemId]: { level, due } } for every word that has been reviewed. */
    async levels() {
      const out = {};
      for (const c of (await cardMap()).values()) out[c.id] = { level: levelOf(c), due: c.due, reps: c.r ?? 0 };
      return out;
    },
    /** Notebook dashboard / review home: level histogram, due counts, reviews per day, streak. */
    async stats({ ids = null, days = 30 } = {}) {
      const [items, cards, logs] = await Promise.all([store("list", { collection: ITEMS }), cardMap(), store("list", { collection: LOGS })]);
      const pick = ids ? new Set(ids) : null;
      const its = pick ? items.filter((it) => pick.has(it.id)) : items;
      const lg = pick ? logs.filter((x) => pick.has(x.key)) : logs;
      return reviewStats(its, cards, lg, { days });
    },
    /** Reset the review progress of these words (they become new again). */
    async forget({ ids = [] } = {}) {
      let n = 0;
      for (const id of ids) if (await store("remove", { collection: CARDS, id }).catch(() => null)) n++;
      badgeSoon();
      return n;
    },
    open: ({ ids } = {}) =>
      chrome.tabs.create({ url: chrome.runtime.getURL(PAGE) + (ids?.length ? `#ids=${encodeURIComponent(ids.join("\n"))}` : "") }).then(() => true),
  },
};
