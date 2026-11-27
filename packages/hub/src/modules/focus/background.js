// Service-worker side of the focus module: the Pomodoro timer (state in chrome.storage.local, phase
// ends on chrome.alarms), the tree garden (`focus.trees`, `focus.log`, local only), site blocking
// with declarativeNetRequest redirect rules (during focus periods and in schedule windows, with
// short "let me in" allowances), the ambient sound mix (offscreen document) and the reader injection.
import { IDLE, PHASE_LABEL, isRunning, leftMs, start, pause, resume, advance, stop, growth, begin, minutesPerDay, dayStart } from "./timer.js";
import { RULE_BASE, MAX_RULES, parseList, buildRules, matches, inWindow, allowedKeys, parseEntry } from "./block.js";

let hub = null;
const STATE = "focus:state";
const ALLOW = "focus:allow";
const PAGE = "modules/focus/focus.html";
const BLOCKED = "modules/focus/blocked.html";
const A_PHASE = "focus:phase";
const A_TICK = "focus:tick";
const TREES = "focus.trees";
const LOG = "focus.log";

const store = (m, p) => hub.callModule("store", m, p);
const settings = () => hub.getSettings();

let queue = Promise.resolve();
/** Serialize state changes (alarms, page buttons and the blocked page can race). */
const locked = (fn) => (queue = queue.then(fn, fn));

async function load() {
  return (await chrome.storage.local.get(STATE))[STATE] ?? { ...IDLE };
}
async function save(st) {
  await chrome.storage.local.set({ [STATE]: st });
  return st;
}

// ---------- events of the timer ----------

async function saveTree(t) {
  if (!t?.treeId) return;
  await store("put", {
    collection: TREES,
    record: { id: t.treeId, key: "tree", species: t.species ?? "pine", at: Date.now(), grown: t.grown ?? 1, cycles: t.cycles ?? 0, minutes: t.minutes ?? 0, withered: !!t.withered, syncExclude: true },
  });
}

async function notify(title, message) {
  const s = await settings();
  if (!s.notify || !chrome.notifications) return;
  chrome.notifications.create("focus-phase", { type: "basic", iconUrl: chrome.runtime.getURL("icons/active-128.png"), title, message, priority: 1 }, () => void chrome.runtime.lastError);
}

async function handle(events, st, s) {
  for (const e of events) {
    if (e.type === "workDone") {
      await store("put", { collection: LOG, record: { key: "work", at: Date.now(), minutes: e.minutes, species: e.species ?? "pine", syncExclude: true } });
    } else if (e.type === "treeDone") {
      await saveTree({ treeId: e.treeId, species: e.species, cycles: e.cycles, minutes: e.minutes, grown: 1 });
    }
  }
  const last = events.at(-1);
  if (!last) return;
  if (s.chime) offscreenCall("chime", { kind: last.type === "breakDone" ? "break" : "work", volume: s.soundVolume }).catch(() => {});
  if (last.type === "breakDone") await notify("Hết giờ nghỉ", st.phase === "work" ? "Bắt đầu tập trung tiếp." : "Mở trang Tập trung để bắt đầu phiên mới.");
  else {
    const grown = events.some((e) => e.type === "treeDone");
    await notify(grown ? "Cây đã lớn! 🌳" : "Xong một phiên tập trung", st.phase === "ready" ? "Bấm để nghỉ." : `${PHASE_LABEL[st.phase] ?? "Nghỉ"} — thư giãn một chút.`);
  }
}

/** Apply every phase that has ended, then alarms / blocking / sound. */
async function tick() {
  return locked(async () => {
    const s = await settings();
    const st0 = await load();
    const { state: st, events } = advance(st0, s);
    if (events.length) {
      await save(st);
      await handle(events, st, s);
    }
    await sync(st, s);
    return st;
  });
}

async function schedule(st) {
  await chrome.alarms.clear(A_PHASE);
  if (isRunning(st) && !st.paused) chrome.alarms.create(A_PHASE, { when: Math.max(Date.now() + 500, st.endsAt) });
}

/** Alarms + blocking + sound to match the state. */
async function sync(st, s) {
  await schedule(st);
  await applyBlock(st, s);
  await syncSound(st, s);
}

// ---------- blocking ----------

let applied = null; // signature of the rules in place (this worker's lifetime)

async function blockState(st, s) {
  const now = Date.now();
  const allow = (await chrome.storage.local.get(ALLOW))[ALLOW] ?? {};
  const keys = allowedKeys(allow, now);
  const on = s.enabled !== false && ((s.block && st.phase === "work") || inWindow(s.windows, new Date(now)));
  return { on, entries: parseList(s.blockList), keys, allow };
}

async function applyBlock(st, s) {
  if (!chrome.declarativeNetRequest) return;
  const { on, entries, keys, allow } = await blockState(st, s);
  const rules = on ? buildRules(entries, chrome.runtime.getURL(BLOCKED), keys) : [];
  const sig = JSON.stringify(rules);
  // periodic re-check while a schedule or an allowance can change the rules
  const pending = Object.values(allow).some((t) => t > Date.now());
  if ((s.windows?.length || pending) && s.enabled !== false) {
    if (!(await chrome.alarms.get(A_TICK))) chrome.alarms.create(A_TICK, { periodInMinutes: 1 });
  } else chrome.alarms.clear(A_TICK);
  if (sig === applied) return;
  const old = (await chrome.declarativeNetRequest.getDynamicRules()).filter((r) => r.id >= RULE_BASE && r.id < RULE_BASE + MAX_RULES).map((r) => r.id);
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old, addRules: rules });
  const wasOn = applied && applied !== "[]";
  applied = sig;
  if (on && rules.length && !wasOn) {
    // tabs already open on a blocked site
    const list = entries.filter((e) => !keys.has(e.key));
    for (const t of await chrome.tabs.query({})) {
      if (t.url && matches(t.url, list)) chrome.tabs.update(t.id, { url: `${chrome.runtime.getURL(BLOCKED)}#${t.url}` }).catch(() => {});
    }
  }
}

// ---------- sound ----------

async function offscreenExists() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] }).catch(() => []);
  return ctx.length > 0;
}
const offscreenCall = (m, p) => hub.offscreen(m, p);

async function syncSound(st, s) {
  const mix = s.sounds ?? {};
  const any = Object.values(mix).some((v) => v > 0);
  // soundOn: true = on (button), false = muted (button), null = automatic (during focus periods)
  const auto = s.soundWhen === "focus" && st.phase === "work" && !st.paused;
  const want = s.enabled !== false && any && (st.soundOn === true || (st.soundOn !== false && auto));
  if (want) return offscreenCall("play", { mix, volume: s.soundVolume }).catch(() => null);
  if (await offscreenExists()) {
    const cur = await offscreenCall("state").catch(() => null);
    if (cur?.playing) return offscreenCall("stop").catch(() => null);
  }
  return null;
}

// ---------- handlers ----------

async function info() {
  const st = await tick();
  const s = await settings();
  const { on } = await blockState(st, s);
  return { state: st, left: leftMs(st), growth: growth(st, s), blocking: on, label: PHASE_LABEL[st.phase] ?? "" };
}

const change = (fn) =>
  locked(async () => {
    const s = await settings();
    const prev = await load();
    const r = await fn(prev, s);
    const st = r?.state ?? r;
    await save(st);
    if (r?.tree) await saveTree(r.tree);
    await sync(st, s);
    return { state: st, left: leftMs(st), growth: growth(st, s), tree: r?.tree ?? null };
  });

export default {
  init(h) {
    hub = h;
    chrome.alarms?.onAlarm.addListener((a) => {
      if (a.name === A_PHASE || a.name === A_TICK) tick().catch(() => {});
    });
    chrome.notifications?.onClicked.addListener((id) => {
      if (id === "focus-phase") chrome.tabs.create({ url: chrome.runtime.getURL(PAGE) }).catch(() => {});
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && changes["m:focus"]) tick().catch(() => {});
    });
    tick().catch(() => {});
  },
  handlers: {
    info,
    async start({ species } = {}) {
      return change((st, s) => start(st, s, Date.now(), species || s.species));
    },
    pause: () => change((st) => pause(st)),
    resume: () => change((st) => resume(st)),
    /** Shortcut / menu: start from idle or ready, else pause / resume. */
    toggle: () => change((st, s) => (!isRunning(st) ? start(st, s, Date.now(), s.species) : st.paused ? resume(st) : pause(st))),
    stop: () => change((st, s) => stop(st, s)),
    /** End a break now (or start the waiting phase). */
    skip: () =>
      change((st, s) => {
        if (st.phase === "short" || st.phase === "long" || (st.phase === "ready" && st.next !== "work")) return begin(st, "work", s);
        return st;
      }),
    async setSound({ soundOn, sounds, soundVolume, soundWhen } = {}) {
      const patch = {};
      if (sounds) patch.sounds = sounds;
      if (soundVolume != null) patch.soundVolume = soundVolume;
      if (soundWhen) patch.soundWhen = soundWhen;
      if (Object.keys(patch).length) await hub.setSettings(patch);
      return change((st) => (soundOn == null ? st : { ...st, soundOn: !!soundOn }));
    },
    async soundState() {
      return (await offscreenExists()) ? offscreenCall("state").catch(() => ({ playing: false })) : { playing: false, layers: {} };
    },
    /** Blocked page "Vẫn vào": allow this site for allowMinutes. → { until, url } */
    async allow({ url } = {}) {
      const s = await settings();
      const e = matches(url ?? "", parseList(s.blockList));
      if (!e) return { until: 0, url };
      const until = Date.now() + Math.max(1, Number(s.allowMinutes) || 5) * 60000;
      const all = (await chrome.storage.local.get(ALLOW))[ALLOW] ?? {};
      for (const [k, t] of Object.entries(all)) if (t <= Date.now()) delete all[k];
      all[e.key] = until;
      await chrome.storage.local.set({ [ALLOW]: all });
      await locked(async () => applyBlock(await load(), s));
      return { until, url };
    },
    /** Blocked page: is this URL still blocked, and why. */
    async blockedInfo({ url } = {}) {
      const st = await tick();
      const s = await settings();
      const { on, entries, keys } = await blockState(st, s);
      const e = matches(url ?? "", entries);
      return {
        blocked: on && !!e && !keys.has(e.key),
        entry: e?.key ?? null,
        reason: st.phase === "work" && s.block ? "focus" : "schedule",
        waitSeconds: Math.max(0, Number(s.waitSeconds) || 0),
        allowMinutes: s.allowMinutes,
        reviewOnBlock: s.reviewOnBlock,
        ...(await info()),
      };
    },
    /** Garden + stats: trees of the last `days` days, minutes per day, today's totals. */
    async garden({ days = 30 } = {}) {
      const since = dayStart(Date.now()) - (days - 1) * 86400000;
      const [trees, logs] = await Promise.all([store("list", { collection: TREES }), store("list", { collection: LOG })]);
      const recent = trees.filter((t) => t.at >= since).sort((a, b) => a.at - b.at);
      const perDay = minutesPerDay(logs, { days: Math.min(days, 14) });
      const today = perDay.at(-1);
      return {
        trees: recent,
        perDay,
        today: { minutes: today.minutes, works: today.works, trees: recent.filter((t) => t.at >= dayStart(Date.now()) && !t.withered && t.grown >= 1).length },
        total: { trees: trees.filter((t) => !t.withered && t.grown >= 1).length, withered: trees.filter((t) => t.withered).length },
      };
    },
    async addBlock({ text } = {}) {
      const s = await settings();
      const e = parseEntry(text);
      if (!e) throw new Error("Không đọc được tên trang");
      if (!parseList(s.blockList).some((x) => x.key === e.key)) await hub.setSettings({ blockList: [...(s.blockList ?? []), e.key] });
      return e.key;
    },
    /** Focus page: species pick, block list edits. */
    async save(patch = {}) {
      const ok = {};
      if (typeof patch.species === "string") ok.species = patch.species;
      if (Array.isArray(patch.blockList)) ok.blockList = patch.blockList.map(String).slice(0, 200);
      return hub.setSettings(ok);
    },
    saveReader: async (patch = {}) => (await hub.setSettings({ reader: { ...(await settings()).reader, ...patch } })).reader,
    saveRuler: async (patch = {}) => (await hub.setSettings({ ruler: { ...(await settings()).ruler, ...patch } })).ruler,
    /** Content asks for the reader code (Readability) in its top frame. */
    async injectReader(_, sender) {
      if (sender?.tab?.id == null) return false;
      await chrome.scripting.executeScript({ target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] }, files: ["modules/focus/reader.js"] });
      return true;
    },
    openPage: () => chrome.tabs.create({ url: chrome.runtime.getURL(PAGE) }).then(() => true),
  },
};
