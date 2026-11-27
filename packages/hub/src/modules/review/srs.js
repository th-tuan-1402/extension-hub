// Pure review logic (no chrome.*): FSRS card <-> compact record, Mochi-like memory levels, the
// session queue, answer checking, multiple-choice options and the cloze sentence.
// FSRS itself is ts-fsrs (MIT, Open Spaced Repetition) — scheduler created by makeScheduler().
import { DefaultScheduler, Rating, State } from "ts-fsrs";

export const CARDS = "review.cards"; // { id: <vocab item id>, key: lang, due, s, sf, d, st, ss, r, l, sd, ls, lr }
export const LOGS = "review.logs"; // { id, key: <item id>, at, g, st (state before), ms, mode } — local only
export { Rating, State };

export const GRADES = [
  { g: Rating.Again, label: "Quên", key: "1" },
  { g: Rating.Hard, label: "Khó", key: "2" },
  { g: Rating.Good, label: "Nhớ", key: "3" },
  { g: Rating.Easy, label: "Dễ", key: "4" },
];

/** Memory levels 1..5 (shown like Mochi's): from FSRS state + stability (days). */
export const LEVELS = [
  { n: 1, label: "Chưa nhớ" },
  { n: 2, label: "Mới học" },
  { n: 3, label: "Nhớ tạm" },
  { n: 4, label: "Ghi nhớ" },
  { n: 5, label: "Thành thạo" },
];
export const LEVEL_DAYS = [3, 10, 30]; // stability bounds of levels 2 | 3 | 4 | 5

const DAY = 86400000;

export async function makeScheduler({ retention = 0.9, maxDays = 3650 } = {}) {
  return DefaultScheduler({
    desiredRetention: Math.min(0.97, Math.max(0.7, Number(retention) || 0.9)),
    enableFuzz: true,
    maximumInterval: Math.max(30, Number(maxDays) || 3650),
    learningSteps: ["1m", "10m"],
    relearningSteps: ["10m"],
  });
}

const round = (x, n = 4) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : 0);

/** ts-fsrs card → compact record fields (syncs: keep it small). */
export function toRecord(card, itemId, lang) {
  return {
    id: itemId,
    key: lang || "und",
    due: +new Date(card.dueAt),
    s: round(card.stability),
    sf: round(card.stabilityFast),
    d: round(card.difficulty),
    st: card.state,
    ss: card.scheduleStatus,
    r: card.reps,
    l: card.lapses,
    sd: round(card.scheduledDays),
    ls: card.learningStep ?? 0,
    lr: card.lastReviewAt ? +new Date(card.lastReviewAt) : 0,
  };
}

/** Compact record (or nothing) → ts-fsrs card. */
export function toCard(rec, scheduler, now = Date.now()) {
  if (!rec || rec.deleted) return scheduler.newCard({ now: new Date(now) });
  return {
    ...scheduler.newCard({ now: new Date(rec.due ?? now) }),
    stability: rec.s ?? 0,
    stabilityFast: rec.sf ?? 0,
    difficulty: rec.d ?? 0,
    state: rec.st ?? State.New,
    scheduleStatus: rec.ss ?? (rec.st ? "review" : "new"),
    dueAt: new Date(rec.due ?? now),
    lastReviewAt: rec.lr ? new Date(rec.lr) : null,
    reps: rec.r ?? 0,
    lapses: rec.l ?? 0,
    scheduledDays: rec.sd ?? 0,
    learningStep: rec.ls ?? 0,
  };
}

export const isNew = (rec) => !rec || rec.deleted || !rec.r;

/** 1..5 from a card record (no record = level 1). */
export function levelOf(rec) {
  if (isNew(rec)) return 1;
  if (rec.st === State.Relearning || rec.st === State.Learning) return rec.st === State.Learning && rec.s >= LEVEL_DAYS[0] ? 2 : 1;
  const s = rec.s ?? 0;
  if (s < LEVEL_DAYS[0]) return 2;
  if (s < LEVEL_DAYS[1]) return 3;
  if (s < LEVEL_DAYS[2]) return 4;
  return 5;
}

/** Vocab status after a review (null = leave it): level 5 → known; a lapse on a known word → learning; new → learning. */
export function statusAfter(status, level) {
  if (level >= 5) return status === "known" ? null : "known";
  if (status === "new") return "learning";
  if (status === "known" && level <= 2) return "learning";
  return null;
}

export const dayStart = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return +d;
};

/** Short Vietnamese duration: "1 phút", "10 phút", "5 giờ", "4 ngày", "3 tháng", "1,5 năm". */
export function fmtInterval(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return `${m} phút`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr} giờ`;
  const d = Math.round(ms / DAY);
  if (d < 31) return `${d} ngày`;
  if (d < 365) return `${Math.round(d / 30)} tháng`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, "").replace(".", ",")} năm`;
}

/**
 * Which notebook items are in a session, in order: due cards (most overdue first), then new words
 * (oldest saved first) up to the daily new-word allowance.
 *   items: vocab items · cards: Map id → card record · opts: { now, limit, newLeft, langs[], tags[], ids[], includeKnown }
 * → { due: item[], fresh: item[], counts: { due, fresh } } (counts before the limit)
 */
export function buildQueue(items, cards, { now = Date.now(), limit = 30, newLeft = 15, langs = [], tags = [], ids = null, includeKnown = false } = {}) {
  const L = langs?.length ? new Set(langs) : null;
  const T = tags?.length ? new Set(tags) : null;
  const pick = ids?.length ? new Set(ids) : null;
  const due = [];
  const fresh = [];
  for (const it of items) {
    if (pick && !pick.has(it.id)) continue;
    if (!pick && L && !L.has(it.lang)) continue;
    if (!pick && T && !(it.tags ?? []).some((t) => T.has(t))) continue;
    const c = cards.get(it.id);
    if (isNew(c)) {
      // "known" before any review = the user already knows it → not a new card (unless asked)
      if (it.status === "known" && !includeKnown && !pick) continue;
      fresh.push(it);
    } else if (pick || c.due <= now) due.push(it);
  }
  due.sort((a, b) => cards.get(a.id).due - cards.get(b.id).due);
  fresh.sort((a, b) => (a.firstSeen ?? a.createdAt ?? 0) - (b.firstSeen ?? b.createdAt ?? 0));
  const counts = { due: due.length, fresh: fresh.length };
  const d = due.slice(0, limit);
  const n = fresh.slice(0, Math.max(0, Math.min(pick ? limit : newLeft, limit - d.length)));
  return { due: d, fresh: n, counts };
}

/** Number of words seen for the first time today (from the review logs). */
export const newToday = (logs, now = Date.now()) => {
  const t0 = dayStart(now);
  return new Set(logs.filter((x) => x.at >= t0 && x.st === State.New).map((x) => x.key)).size;
};

// ---------- answers ----------

const KATA = /[ァ-ヶ]/g;
const toHira = (s) => s.replace(KATA, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** Normalize a typed answer / a stored form for comparison. */
export function norm(s, lang) {
  let t = String(s ?? "").normalize("NFKC").trim().toLowerCase();
  t = t.replace(/[\s　]+/g, " ").replace(/[.,!?;:"'“”‘’。、！？「」]/g, "").trim();
  if (lang === "ja") t = toHira(t).replace(/ /g, "");
  return t;
}

/** Accepted answers of an item: the word, its forms, its reading (Japanese kana typing). */
export function answersOf(it) {
  const a = [it.text, ...(it.forms ?? [])];
  if (it.lang === "ja" && it.reading) a.push(it.reading);
  return [...new Set(a.map((x) => norm(x, it.lang)).filter(Boolean))];
}

function lev(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m || !n) return m + n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/**
 * Check a typed answer → { ok, close, expected }. `close` = one typo away on a word of ≥ 5 letters
 * (counted as right but graded Hard).
 */
export function checkAnswer(input, it) {
  const got = norm(input, it.lang);
  const ok = answersOf(it);
  if (!got) return { ok: false, close: false, expected: it.text };
  if (ok.includes(got)) return { ok: true, close: false, expected: it.text };
  const close = it.lang !== "ja" && ok.some((a) => a.length >= 5 && lev(a, got) <= 1);
  return { ok: close, close, expected: it.text };
}

/** Grade suggested by an answer in the typed / choice / listen modes. */
export function suggestGrade({ ok, close = false, hinted = false, ms = 0 }) {
  if (!ok) return Rating.Again;
  if (close || hinted || ms > 20000) return Rating.Hard;
  return ms && ms < 4000 ? Rating.Easy : Rating.Good;
}

/** Deterministic PRNG for tests / shuffles: mulberry32. */
export function rng(seed = Date.now()) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rand = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Multiple choice: the item's meaning + up to 3 other meanings (same language first). null = not enough. */
export function choicesFor(it, pool, rand = Math.random) {
  const right = (it.meaning ?? "").trim();
  if (!right) return null;
  const seen = new Set([right.toLowerCase()]);
  const others = [];
  const add = (list) => {
    for (const o of shuffle(list, rand)) {
      const m = (o.meaning ?? "").trim();
      if (!m || o.id === it.id || seen.has(m.toLowerCase())) continue;
      seen.add(m.toLowerCase());
      others.push(m);
      if (others.length >= 3) return;
    }
  };
  add(pool.filter((o) => o.lang === it.lang));
  if (others.length < 3) add(pool.filter((o) => o.lang !== it.lang));
  if (others.length < 2) return null;
  const options = shuffle([right, ...others], rand);
  return { options, answer: options.indexOf(right) };
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The sentence with the word (or one of its forms) blanked out; null when the word is not in it. */
export function cloze(sentence, it) {
  if (!sentence) return null;
  const forms = [...new Set([...(it.forms ?? []), it.text].filter(Boolean))].sort((a, b) => b.length - a.length);
  for (const f of forms) {
    const re = it.lang === "ja" || it.lang === "zh" ? new RegExp(escRe(f)) : new RegExp(`(^|[^\\p{L}])${escRe(f)}(?![\\p{L}])`, "iu");
    const m = sentence.match(re);
    if (!m) continue;
    const at = m.index + (m[1]?.length && !(it.lang === "ja" || it.lang === "zh") ? m[1].length : 0);
    const len = it.lang === "ja" || it.lang === "zh" ? m[0].length : m[0].length - (m[1]?.length ?? 0);
    return { before: sentence.slice(0, at), blank: sentence.slice(at, at + len), after: sentence.slice(at + len) };
  }
  return null;
}

/** Modes a card can be shown in: flip always; choice needs 2+ other meanings; type / listen need a prompt. */
export function modesFor(it, { choices, sentence }) {
  const m = ["flip"];
  if (choices) m.push("choice");
  if ((it.meaning || cloze(sentence, it)) && it.text.length <= 40) m.push("type");
  if (it.text.length <= 40 && ["ja", "en", "zh", "ko"].includes(it.lang)) m.push("listen");
  return m;
}

/** Pick the mode of one card: new words are always shown as flip cards first. */
export function pickMode(want, possible, { fresh = false, rand = Math.random } = {}) {
  if (fresh) return "flip";
  if (want !== "mix") return possible.includes(want) ? want : "flip";
  const pool = possible.length > 1 ? possible.filter((m) => m !== "flip") : possible;
  return pool[Math.floor(rand() * pool.length)];
}

// ---------- stats ----------

/** Level histogram + due forecast + reviews per day (for the notebook dashboard / review home). */
export function reviewStats(items, cards, logs, { now = Date.now(), days = 30 } = {}) {
  const levels = [0, 0, 0, 0, 0];
  let due = 0;
  let dueTomorrow = 0;
  const t1 = dayStart(now) + DAY;
  for (const it of items) {
    const c = cards.get(it.id);
    levels[levelOf(c) - 1]++;
    if (!isNew(c)) {
      if (c.due <= now) due++;
      else if (c.due < t1 + DAY) dueTomorrow++;
    }
  }
  const t0 = dayStart(now) - (days - 1) * DAY;
  const daily = Array.from({ length: days }, (_, i) => ({ day: t0 + i * DAY, n: 0, ok: 0 }));
  for (const x of logs) {
    if (x.at < t0) continue;
    const i = Math.floor((dayStart(x.at) - t0) / DAY);
    if (!daily[i]) continue;
    daily[i].n++;
    if (x.g > Rating.Again) daily[i].ok++;
  }
  const done = daily.reduce((a, d) => a + d.n, 0);
  const ok = daily.reduce((a, d) => a + d.ok, 0);
  // streak: consecutive days with reviews, ending today (or yesterday when today has none yet)
  let streak = 0;
  for (let i = days - 1; i >= 0; i--) {
    if (daily[i].n) streak++;
    else if (i === days - 1) continue;
    else break;
  }
  return { levels, due, dueTomorrow, daily, done, accuracy: done ? ok / done : null, streak };
}
