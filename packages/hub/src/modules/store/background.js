// Store API for every module: ctx.callModule("store", <method>, payload) / api.callModule(…).
// See docs/MODULES.md › "Data: the store module" and docs/SYNC.md (channels, providers, export).
import * as db from "./db.js";
import { syncChannel } from "./sync.js";
import { PROVIDERS, describe } from "./providers/index.js";
import { buildExport, parseImport, preview } from "./transfer.js";
import { keyOf } from "./lww.js";
import { isSatellite, setSettings, SAT_REGISTRY } from "../../core/settings.js";

const CHANGED = "store:changed";
const ALARM = "store:sync";
const STATE_KEY = "store:sync"; // chrome.storage.local: { "<profile>/<channel>": { cursor, state, lastSync, lastError, lastResult } }
const DEVICE_KEY = "store:device";
const DEBOUNCE = 8000;

let hub = null;
let ready = Promise.resolve();

/** Tell extension pages + tabs that a collection changed (they re-read what they show). */
function notify(collection, ids) {
  hub?.broadcast(CHANGED, { collection, ids });
  // same service worker: other modules' caches (vocab items) — broadcast doesn't reach the SW itself
  globalThis.dispatchEvent?.(new CustomEvent("lh:store-changed", { detail: { collection, ids } }));
}

// ---------- profile & channels ----------

async function current() {
  const s = await hub.getSettings();
  const pid = s.active ?? "default";
  const prof = s.profiles?.[pid] ?? { name: pid, channels: [] };
  return { s, pid, prof };
}

async function saveProfile(pid, prof) {
  const { s } = await current();
  await hub.setSettings({ profiles: { ...s.profiles, [pid]: prof } });
}

/** chrome.storage.sync key prefix of a profile's Google channel. */
const prefixFor = (pid) => (pid === "default" ? "st:" : `st.${pid}:`);

const local = (key) => chrome.storage.local.get(key).then((r) => r[key]);
const loadStates = async () => (await local(STATE_KEY)) ?? {};
const saveStates = (v) => chrome.storage.local.set({ [STATE_KEY]: v });

let device = null;
async function deviceId() {
  device ??= (await local(DEVICE_KEY)) ?? null;
  if (!device) {
    device = crypto.randomUUID();
    await chrome.storage.local.set({ [DEVICE_KEY]: device });
  }
  return device;
}

async function ctxFor(pid, ch) {
  const secret = (await hub.getSecret())[ch.id] ?? {};
  return { cfg: ch.config ?? {}, secret, device: await deviceId(), prefix: prefixFor(pid), profile: pid };
}

// ---------- sync engine runner ----------

let chain = Promise.resolve();
/** Run syncs one at a time (alarm, debounce, "Đồng bộ ngay" never overlap). */
function exclusive(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

async function syncAll(onlyId) {
  await ready;
  const { pid, prof } = await current();
  const states = await loadStates();
  const touched = new Set();
  const store = {
    changesLocal: db.changesLocal,
    merge: async (p) => {
      const r = await db.merge(p);
      if (r.applied) for (const x of p.records) touched.add(x.collection);
      return r;
    },
  };
  const out = {};
  let pulled = 0;
  for (const ch of prof.channels ?? []) {
    if (onlyId ? ch.id !== onlyId : !ch.enabled) continue;
    const k = `${pid}/${ch.id}`;
    const st = states[k] ?? {};
    try {
      const provider = PROVIDERS[ch.type];
      if (!provider) throw new Error(`Không có provider "${ch.type}"`);
      const { cfg, secret, ...extra } = await ctxFor(pid, ch);
      const r = await syncChannel({ local: store, provider, cfg, secret, st, extra });
      states[k] = { cursor: r.cursor, state: r.state, fullAt: r.fullAt, lastSync: Date.now(), lastError: null, lastResult: { pulled: r.pulled, pushed: r.pushed, full: r.full } };
      pulled += r.pulled;
    } catch (e) {
      states[k] = { ...st, lastError: String(e?.message ?? e), lastErrorAt: Date.now() };
    }
    out[ch.id] = states[k];
  }
  await saveStates(states);
  for (const c of touched) notify(c, null);
  // records pulled from a later channel still have to reach the earlier ones
  if (pulled && (prof.channels ?? []).filter((c) => c.enabled).length > 1 && !onlyId) soon();
  return out;
}

let timer = 0;
/** Debounced background sync (after local writes / remote change). */
function soon(ms = DEBOUNCE) {
  current()
    .then(({ s, prof }) => {
      if (!s.autoSync || !(prof.channels ?? []).some((c) => c.enabled)) return;
      clearTimeout(timer);
      timer = setTimeout(() => exclusive(() => syncAll()).catch(() => {}), ms);
    })
    .catch(() => {});
}

async function ensureAlarm() {
  const { s } = await current();
  const every = Math.max(1, Number(s.syncEvery) || 15);
  const a = await chrome.alarms.get(ALARM);
  if (!a || a.periodInMinutes !== every) await chrome.alarms.create(ALARM, { delayInMinutes: 1, periodInMinutes: every });
}

/** Wrap a write handler: await the profile, notify, schedule a sync. */
const write = (fn) => async (p) => {
  await ready;
  const r = await fn(p);
  if (r) {
    notify(r.collection, [r.id]);
    soon();
  }
  return r;
};
const read = (fn) => async (p) => {
  await ready;
  return fn(p ?? {});
};

// ---------- export / import ----------

async function moduleSettings() {
  const all = await chrome.storage.sync.get(null);
  const out = {};
  // a satellite module's m:<id> still in the hub = waiting for handoff (satellite not installed / paired yet): kept
  // as a fallback, so a backup made before the satellite pairs does not lose it
  for (const [k, v] of Object.entries(all)) if (k.startsWith("m:")) out[k.slice(2)] = v;
  // modules running in satellites: the settings they last reported (core/settings.js mirror) win
  const reg = (await chrome.storage.local.get(SAT_REGISTRY))[SAT_REGISTRY] ?? {};
  for (const e of Object.values(reg))
    for (const [id, m] of Object.entries(e?.modules ?? {})) if (isSatellite(id) && m?.settings && typeof m.settings === "object") out[id] = m.settings;
  return out;
}

async function localMap(collections) {
  const m = new Map();
  for (const c of collections) for (const r of await db.list({ collection: c, includeDeleted: true })) m.set(keyOf(r), r);
  return m;
}

export default {
  init(h) {
    hub = h;
    ready = hub
      .getSettings()
      .then((s) => db.useProfile(s.active ?? "default"))
      .catch(() => {});
    chrome.alarms?.onAlarm.addListener((a) => {
      if (a.name === ALARM) exclusive(() => syncAll()).catch(() => {});
    });
    ensureAlarm().catch(() => {});
    // another device pushed to Google sync → pull soon
    chrome.storage.onChanged.addListener(async (changes, area) => {
      if (area !== "sync") return;
      if (changes["m:store"]) ensureAlarm().catch(() => {});
      const { pid } = await current();
      const m = changes[`${prefixFor(pid)}m`]?.newValue;
      if (m && m.dev !== (await deviceId())) soon(2000);
    });
  },
  handlers: {
    // ---- data API (docs/MODULES.md) ----
    put: write((p) => db.put(p)),
    patch: write((p) => db.patch(p)),
    get: read((p) => db.get(p)),
    list: read((p) => db.list(p)),
    remove: write((p) => db.remove(p)),
    changes: read((p) => db.changes(p)),
    merge: read(async (p) => {
      const res = await db.merge(p);
      for (const c of new Set((p.records ?? []).map((r) => r.collection))) notify(c, null);
      if (res.applied) soon();
      return res;
    }),
    collections: read(() => db.collections()),

    // ---- profile & channels ----
    info: read(async () => {
      const { s, pid, prof } = await current();
      const states = await loadStates();
      const channels = [];
      for (const ch of prof.channels ?? []) {
        const st = states[`${pid}/${ch.id}`] ?? {};
        const provider = PROVIDERS[ch.type];
        let usage = null;
        // remote usage must not hold the options page hostage when a server is down
        if (provider?.usage) usage = await Promise.race([provider.usage(await ctxFor(pid, ch)), new Promise((r) => setTimeout(() => r(null), 5000))]).catch(() => null);
        const secret = (await hub.getSecret())[ch.id] ?? {};
        channels.push({
          ...ch,
          lastSync: st.lastSync ?? null,
          lastError: st.lastError ?? null,
          lastResult: st.lastResult ?? null,
          cursor: st.cursor ?? 0,
          hasSecret: Object.fromEntries(Object.keys(secret).map((k) => [k, !!secret[k]])),
          usage,
          note: provider?.note?.(st.state, ch.config ?? {}) ?? null,
        });
      }
      return {
        profile: { id: pid, name: prof.name },
        profiles: Object.entries(s.profiles ?? {}).map(([id, p]) => ({ id, name: p.name })),
        channels,
        providers: describe(),
        autoSync: s.autoSync,
        syncEvery: s.syncEvery,
        device: await deviceId(),
      };
    }),
    saveProfile: read(async ({ name }) => {
      const { pid, prof } = await current();
      await saveProfile(pid, { ...prof, name: String(name ?? "").trim() || prof.name });
      return true;
    }),
    /** Add or update a channel; `secret` fields stay on this device. */
    saveChannel: read(async ({ channel, secret }) => {
      const { pid, prof } = await current();
      if (!PROVIDERS[channel?.type]) throw new Error("Loại kênh không hợp lệ");
      const id = channel.id ?? `${channel.type}-${crypto.randomUUID().slice(0, 8)}`;
      const list = [...(prof.channels ?? [])];
      const i = list.findIndex((c) => c.id === id);
      const prev = i >= 0 ? list[i] : { enabled: true, config: {} };
      const next = { ...prev, ...channel, id, config: { ...prev.config, ...channel.config } };
      PROVIDERS[next.type].check?.(next.config);
      if (i >= 0) list[i] = next;
      else list.push(next);
      await saveProfile(pid, { ...prof, channels: list });
      if (secret && Object.keys(secret).length) {
        const all = await hub.getSecret();
        await hub.setSecret({ [id]: { ...all[id], ...secret } });
      }
      if (next.enabled) soon(500);
      return next;
    }),
    removeChannel: read(({ id }) =>
      exclusive(async () => {
        const { pid, prof } = await current();
        await saveProfile(pid, { ...prof, channels: (prof.channels ?? []).filter((c) => c.id !== id) });
        const states = await loadStates();
        delete states[`${pid}/${id}`];
        await saveStates(states);
        await hub.setSecret({ [id]: null });
        return true;
      }),
    ),
    testChannel: read(async ({ id }) => {
      const { pid, prof } = await current();
      const ch = (prof.channels ?? []).find((c) => c.id === id);
      if (!ch) throw new Error("Không tìm thấy kênh");
      const r = await PROVIDERS[ch.type].test(await ctxFor(pid, ch));
      if (typeof r === "string") return r;
      // provider learned something about the server (e.g. WebDAV caps) → keep it for the next syncs
      if (r?.state) {
        await exclusive(async () => {
          const states = await loadStates();
          const k = `${pid}/${ch.id}`;
          const cur = states[k] ?? {};
          states[k] = { ...cur, state: { ...cur.state, ...r.state } };
          await saveStates(states);
        });
      }
      return r?.message ?? "OK";
    }),
    /** Sync every enabled channel now (or only channel `id`). → { [channelId]: state } */
    syncNow: read(({ id } = {}) => exclusive(() => syncAll(id))),
    setSync: read(async ({ autoSync, syncEvery }) => {
      const patch = {};
      if (autoSync != null) patch.autoSync = !!autoSync;
      if (syncEvery != null) patch.syncEvery = Math.max(1, Number(syncEvery) || 15);
      await hub.setSettings(patch);
      await ensureAlarm();
      return true;
    }),
    /** Hard-delete tombstones older than `days` (they have had time to reach every channel). */
    purgeTombstones: read(async ({ days = 30 }) => db.purgeTombstones({ before: Date.now() - days * 864e5 })),

    // ---- export / import ----
    exportData: read(async ({ collections, includeDeleted, includeExcluded = true, settings = false }) => {
      const { pid, prof } = await current();
      const records = await db.changes({ since: -Infinity });
      return buildExport({ records, profile: { id: pid, name: prof.name }, collections, includeDeleted, includeExcluded, settings: settings ? await moduleSettings() : null });
    }),
    importPreview: read(async ({ data }) => {
      const doc = parseImport(data);
      const cols = [...new Set(doc.records.map((r) => r.collection))];
      return {
        exportedAt: doc.exportedAt,
        profile: doc.profile,
        collections: preview(doc.records, await localMap(cols)),
        settings: doc.settings ? Object.keys(doc.settings).filter((id) => id !== "store") : [],
      };
    }),
    /** mode "merge" (LWW) | "replace" (the file becomes the content of its collections). */
    importData: read(async ({ data, mode = "merge", collections, settings = false }) => {
      const doc = parseImport(data);
      const want = collections?.length ? new Set(collections) : null;
      const records = doc.records.filter((r) => !want || want.has(r.collection));
      const cols = [...new Set([...(collections ?? []), ...records.map((r) => r.collection)])];
      let res;
      if (mode === "replace") res = await db.replace({ records, collections: cols });
      else res = await db.merge({ records });
      let restored = 0;
      if (settings && doc.settings) {
        // module settings (not the store's own channel list); secrets are never in the file
        const set = {};
        for (const [id, v] of Object.entries(doc.settings)) {
          if (id === "store" || !v || typeof v !== "object") continue;
          // a module in a satellite: written there; not installed → kept here, handed over when it pairs
          if (isSatellite(id) && (await setSettings(id, v).then(() => true, () => false))) restored++;
          else set[`m:${id}`] = v;
        }
        restored += Object.keys(set).length;
        if (Object.keys(set).length) await chrome.storage.sync.set(set);
      }
      for (const c of cols) notify(c, null);
      soon();
      return { mode, ...res, settings: restored };
    }),
  },
};
