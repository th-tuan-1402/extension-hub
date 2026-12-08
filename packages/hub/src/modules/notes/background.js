// Service-worker side of the notes module: one-way export of highlights + vocab to SilverBullet.
// Triggers: "Xuất ngay" (options / menu / shortcut), periodic alarm, debounced after store changes
// (content scripts forward `store:changed`, which the service worker itself never receives).
import { buildPages, safeRoot, hash } from "./pages.js";
import { makeClient } from "./sb.js";
import { runExport } from "./exporter.js";

let hub = null;
const STATE = "notes:state"; // chrome.storage.local { sig, pages: { [path]: region hash } }
const LAST = "notes:last"; // chrome.storage.local — result of the last run
const DIRTY = "notes:dirty"; // chrome.storage.session — time of the first unexported change
const ALARM_PERIODIC = "notes:periodic";
const ALARM_SOON = "notes:soon";
const COLLECTIONS = { highlights: ["highlight.items", "highlight.pages"], vocab: ["vocab.items"] };

const local = chrome.storage.local;
const session = chrome.storage.session;

async function config() {
  const s = await hub.getSettings();
  const sec = await hub.getSecret();
  return { s, token: sec.token ?? "" };
}

const clientOf = (s, token) => makeClient({ baseUrl: s.baseUrl, fsPath: s.fsPath, token, headers: s.headers, allowHttp: s.allowHttp });
const sigOf = (s) => hash(`${String(s.baseUrl ?? "").replace(/\/+$/, "")}\n${safeRoot(s.root)}`);

async function loadData(s) {
  const list = (collection) => hub.callModule("store", "list", { collection });
  const data = {};
  if (s.highlights !== false) [data.items, data.pages] = await Promise.all([list("highlight.items"), list("highlight.pages")]);
  if (s.vocab !== false) {
    data.vocab = await list("vocab.items");
    // sentence / source fallback for items saved without them (local sightings)
    data.sightings = data.vocab.some((v) => !v.sentence || !v.url) ? await list("vocab.sightings").catch(() => []) : [];
    const v = await hub.callModule("core", "settingsOf", { id: "vocab" }).catch(() => null); // rule names (read-only)
    data.rules = Array.isArray(v?.rules) ? v.rules.map((r) => ({ id: r.id, name: r.name })) : [];
  }
  return data;
}

// ---------- runs (one at a time) ----------

let chain = Promise.resolve();
let running = null;

function exportNow(opts = {}) {
  const job = chain.then(() => run(opts));
  chain = job.catch(() => {});
  return job;
}

async function run({ full = false, force = [], reason = "manual" } = {}) {
  const at = Date.now();
  running = { at, reason };
  hub.broadcast("notes:status", { running: true }).catch(() => {});
  const dirtyBefore = (await session.get(DIRTY))[DIRTY];
  let last;
  try {
    const { s, token } = await config();
    if (!String(s.baseUrl ?? "").trim()) throw new Error("Chưa cấu hình địa chỉ SilverBullet (Cài đặt › Xuất ghi chú).");
    if (s.highlights === false && s.vocab === false) throw new Error("Chưa chọn loại dữ liệu nào để xuất.");
    const client = clientOf(s, token);
    const root = safeRoot(s.root);
    const pages = buildPages(await loadData(s), { root, tagPrefix: s.tagPrefix, highlights: s.highlights, vocab: s.vocab });
    const st = (await local.get(STATE))[STATE];
    const sig = sigOf(s);
    const prev = st?.sig === sig ? st.pages : {};
    const protect = [s.highlights === false && `${root}/Highlights`, s.vocab === false && `${root}/Sổ từ`].filter(Boolean);
    const { result, state } = await runExport(client, pages, prev, { full, force, root, protect, deleteOrphans: s.deleteOrphans !== false });
    await local.set({ [STATE]: { sig, pages: state } });
    last = { ...result, at, reason, target: `${client.base} › ${root}` };
  } catch (e) {
    last = { ok: false, at, reason, error: String(e?.message ?? e), counts: null };
  } finally {
    running = null;
  }
  // changes that arrived during the run stay dirty for the next one
  const dirtyNow = (await session.get(DIRTY))[DIRTY];
  if (dirtyNow && dirtyNow === dirtyBefore) await session.remove(DIRTY);
  await local.set({ [LAST]: last });
  hub.broadcast("notes:status", { running: false, last }).catch(() => {});
  return last;
}

// ---------- triggers ----------

async function ensureAlarm() {
  const s = await hub.getSettings();
  const every = Number(s.periodic) || 0;
  const on = s.enabled !== false && every > 0 && !!s.baseUrl;
  const a = await chrome.alarms.get(ALARM_PERIODIC);
  if (!on) {
    if (a) await chrome.alarms.clear(ALARM_PERIODIC);
  } else if (!a || a.periodInMinutes !== every) {
    await chrome.alarms.create(ALARM_PERIODIC, { delayInMinutes: Math.min(every, 5), periodInMinutes: every });
  }
}

let soonTimer = 0;
/** A store change in an exported collection: export after `debounceSec` of quiet. */
async function markDirty(collection) {
  const s = await hub.getSettings();
  if (s.enabled === false || !s.autoExport || !s.baseUrl) return false;
  const wanted = [...(s.highlights !== false ? COLLECTIONS.highlights : []), ...(s.vocab !== false ? COLLECTIONS.vocab : [])];
  if (collection != null && !wanted.includes(collection)) return false;
  if (!(await session.get(DIRTY))[DIRTY]) await session.set({ [DIRTY]: Date.now() });
  const wait = Math.max(2, Number(s.debounceSec) || 20) * 1000;
  clearTimeout(soonTimer);
  soonTimer = setTimeout(flushDirty, wait);
  // backstop in case the service worker is stopped before the timer fires
  chrome.alarms.create(ALARM_SOON, { when: Date.now() + Math.max(wait, 30000) + 5000 });
  return true;
}

async function flushDirty() {
  clearTimeout(soonTimer);
  if (!(await session.get(DIRTY))[DIRTY]) return;
  await exportNow({ reason: "auto" });
}

export default {
  init(h) {
    hub = h;
    chrome.alarms?.onAlarm.addListener((a) => {
      if (a.name === ALARM_PERIODIC) exportNow({ reason: "periodic" }).catch(() => {});
      if (a.name === ALARM_SOON) flushDirty().catch(() => {});
    });
    ensureAlarm().catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && changes["m:notes"]) ensureAlarm().catch(() => {});
    });
  },
  handlers: {
    /** Read-only probe: list the space, count our pages. */
    async test() {
      const { s, token } = await config();
      if (!String(s.baseUrl ?? "").trim()) throw new Error("Chưa nhập địa chỉ SilverBullet.");
      const t0 = Date.now();
      const files = await clientOf(s, token).list();
      const root = safeRoot(s.root);
      const md = files.filter((f) => String(f?.name ?? "").endsWith(".md"));
      const ours = md.filter((f) => f.name === `${root}.md` || f.name.startsWith(`${root}/`)).length;
      return { ok: true, ms: Date.now() - t0, pages: md.length, ours, root };
    },
    exportNow: ({ full = false, force = [] } = {}) => exportNow({ full: !!full, force: Array.isArray(force) ? force : [], reason: "manual" }),
    async status() {
      const { s, token } = await config();
      return {
        configured: !!String(s.baseUrl ?? "").trim(),
        hasToken: !!token,
        running,
        last: (await local.get(LAST))[LAST] ?? null,
        dirty: (await session.get(DIRTY))[DIRTY] ?? null,
        root: safeRoot(s.root),
      };
    },
    /** From content scripts: a `store:changed` event they received. */
    dirty: ({ collection } = {}) => markDirty(collection ?? null),
    /** Forget which pages were written (next run re-checks every page; nothing is deleted). */
    async reset() {
      await local.remove([STATE, LAST]);
      return true;
    },
  },
};
