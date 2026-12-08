// Pure focus-timer logic (no chrome.*): Pomodoro phases, pause / resume, phase changes, tree growth.
// State (chrome.storage.local "focus:state"):
//   { phase: "idle"|"work"|"short"|"long"|"ready", next?, endsAt, startedAt, left?, paused,
//     cycle (works done for the current tree), species, treeId, treeMin (minutes in the current tree), soundOn }
export const IDLE = Object.freeze({ phase: "idle", cycle: 0, paused: false, soundOn: null });
export const PHASE_LABEL = { idle: "Sẵn sàng", work: "Tập trung", short: "Nghỉ ngắn", long: "Nghỉ dài", ready: "Chờ bắt đầu" };

const MIN = 60000;

/** Length of a phase in ms (settings in minutes; fractions allowed). */
export function phaseMs(phase, s) {
  const m = { work: s.work, short: s.short, long: s.long }[phase];
  return Math.max(0.05, Number(m) || 0) * MIN;
}

export const isRunning = (st) => ["work", "short", "long"].includes(st?.phase);

/** Time left in the current phase (ms). */
export function leftMs(st, now = Date.now()) {
  if (!isRunning(st)) return 0;
  if (st.paused) return Math.max(0, st.left ?? 0);
  return Math.max(0, (st.endsAt ?? now) - now);
}

/** Start (or restart) a phase. */
export function begin(st, phase, s, now = Date.now(), extra = {}) {
  const ms = phaseMs(phase, s);
  const out = { ...st, ...extra, phase, startedAt: now, endsAt: now + ms, paused: false, left: null, next: null };
  if (phase === "work" && !out.treeId) {
    out.treeId = `t${now.toString(36)}`;
    out.treeMin = 0;
    out.cycle = 0;
  }
  return out;
}

/** Start a focus session from idle / ready (species chosen in the page). */
export function start(st, s, now = Date.now(), species) {
  if (isRunning(st)) return st;
  const phase = st?.phase === "ready" && st.next ? st.next : "work";
  return begin({ ...IDLE, ...st }, phase, s, now, species && phase === "work" && !st?.treeId ? { species } : {});
}

export function pause(st, now = Date.now()) {
  if (!isRunning(st) || st.paused) return st;
  return { ...st, paused: true, left: leftMs(st, now) };
}

export function resume(st, now = Date.now()) {
  if (!isRunning(st) || !st.paused) return st;
  return { ...st, paused: false, endsAt: now + (st.left ?? 0), left: null };
}

/**
 * The current phase ran out → { state, events[] }. Events:
 *   { type: "workDone", minutes, treeId, species, cycle }    a focus period was completed
 *   { type: "treeDone", treeId, species, cycles, minutes }   the tree is fully grown (cyclesPerTree works)
 *   { type: "breakDone" }
 */
export function finish(st, s, now = Date.now()) {
  const events = [];
  if (st.phase === "work") {
    const minutes = Math.round(phaseMs("work", s) / MIN * 10) / 10;
    const cycle = (st.cycle ?? 0) + 1;
    const per = Math.max(1, Number(s.cyclesPerTree) || 4);
    const treeMin = (st.treeMin ?? 0) + minutes;
    events.push({ type: "workDone", minutes, treeId: st.treeId, species: st.species, cycle });
    let next = { ...st, cycle, treeMin };
    let brk = "short";
    if (cycle >= per) {
      events.push({ type: "treeDone", treeId: st.treeId, species: st.species, cycles: cycle, minutes: treeMin });
      next = { ...next, cycle: 0, treeId: null, treeMin: 0 };
      brk = "long";
    }
    const at = st.endsAt ?? now; // chain from the planned end, not from when the worker woke up
    if (s.autoBreak) return { state: begin(next, brk, s, at), events };
    return { state: { ...next, phase: "ready", next: brk, endsAt: null, left: null, paused: false }, events };
  }
  if (st.phase === "short" || st.phase === "long") {
    events.push({ type: "breakDone" });
    const at = st.endsAt ?? now;
    if (s.autoWork) return { state: begin(st, "work", s, at), events };
    return { state: { ...st, phase: "ready", next: "work", endsAt: null, left: null, paused: false }, events };
  }
  return { state: st, events };
}

/** Run every phase that ended before `now` (the worker may have slept through several). */
export function advance(st, s, now = Date.now()) {
  let state = st;
  const events = [];
  for (let i = 0; i < 20 && isRunning(state) && !state.paused && state.endsAt <= now; i++) {
    const r = finish(state, s, now);
    state = r.state;
    events.push(...r.events);
  }
  return { state, events };
}

/**
 * Stop the session. A tree that was being grown during a focus period withers (the user gave up);
 * a partly grown tree between periods is kept as it is. → { state, tree: null | { withered, grown, cycles, minutes } }
 */
export function stop(st, s, now = Date.now()) {
  let tree = null;
  const per = Math.max(1, Number(s.cyclesPerTree) || 4);
  if (st?.treeId) {
    const inWork = st.phase === "work";
    const spent = inWork ? (phaseMs("work", s) - leftMs(st, now)) / MIN : 0;
    // less than a minute (or 10 % of a short period) into the first period: nothing to keep
    if ((st.cycle ?? 0) > 0 || spent >= Math.min(1, (phaseMs("work", s) / MIN) * 0.1)) {
      tree = {
        treeId: st.treeId,
        species: st.species,
        withered: inWork,
        cycles: st.cycle ?? 0,
        grown: Math.min(1, ((st.cycle ?? 0) + (inWork ? spent / (phaseMs("work", s) / MIN) : 0)) / per),
        minutes: Math.round(((st.treeMin ?? 0) + spent) * 10) / 10,
      };
    }
  }
  return { state: { ...IDLE, species: st?.species, soundOn: st?.soundOn === true ? true : null }, tree };
}

/** Growth of the current tree 0..1: finished works + the running fraction of this one. */
export function growth(st, s, now = Date.now()) {
  const per = Math.max(1, Number(s.cyclesPerTree) || 4);
  let g = st?.cycle ?? 0;
  if (st?.phase === "work") g += 1 - leftMs(st, now) / phaseMs("work", s);
  return Math.max(0, Math.min(1, g / per));
}

/** "mm:ss" (or "h:mm:ss"). */
export function fmtClock(ms) {
  const t = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export const dayStart = (t) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return +d;
};

/** Focus minutes per day from the work logs: [{ day, minutes, works }] for the last `days` days. */
export function minutesPerDay(logs, { now = Date.now(), days = 7 } = {}) {
  const t0 = dayStart(now) - (days - 1) * 86400000;
  const out = Array.from({ length: days }, (_, i) => ({ day: t0 + i * 86400000, minutes: 0, works: 0 }));
  for (const x of logs) {
    if (x.at < t0) continue;
    const i = Math.round((dayStart(x.at) - t0) / 86400000);
    if (!out[i]) continue;
    out[i].minutes += x.minutes ?? 0;
    out[i].works++;
  }
  for (const d of out) d.minutes = Math.round(d.minutes * 10) / 10;
  return out;
}
