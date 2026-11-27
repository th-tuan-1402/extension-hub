// Test doubles for the store's unit tests (Node): an in-memory local store with the same LWW rules
// as db.js, a chrome.storage.sync look-alike with Chrome's quotas, and an HTTP sync server.
import { wins, strip, keyOf } from "./lww.js";
import { itemBytes } from "./codec.js";

/** Controlled clock shared by fake devices. */
export function clock(start = Date.now() - 864e5) {
  let t = start;
  return { now: () => t, tick: (ms = 1000) => (t += ms) };
}

/** In-memory replica of db.js (put / patch / remove / merge / changesLocal). */
export function memLocal(clk) {
  const rows = new Map();
  let last = 0;
  const stamp = () => (last += 1);
  return {
    rows,
    put(collection, record) {
      const now = clk.now();
      const prev = rows.get(keyOf({ collection, id: record.id }));
      const r = { ...record, collection, createdAt: prev?.createdAt ?? now, updatedAt: Math.max(now, (prev?.updatedAt ?? 0) + 1), deleted: false, localAt: stamp() };
      rows.set(keyOf(r), r);
      return r;
    },
    remove(collection, id) {
      const prev = rows.get(keyOf({ collection, id }));
      const r = { collection, id, createdAt: prev?.createdAt, updatedAt: Math.max(clk.now(), (prev?.updatedAt ?? 0) + 1), deleted: true, localAt: stamp() };
      rows.set(keyOf(r), r);
      return r;
    },
    async changesLocal({ after = 0 } = {}) {
      return [...rows.values()].filter((r) => r.localAt > after).sort((a, b) => a.localAt - b.localAt);
    },
    async merge({ records }) {
      let applied = 0;
      let skipped = 0;
      for (const r of records) {
        if (!wins(rows.get(keyOf(r)), r)) {
          skipped++;
          continue;
        }
        rows.set(keyOf(r), { ...r, localAt: stamp() });
        applied++;
      }
      return { applied, skipped };
    },
    /** Comparable snapshot (device-local fields removed). */
    snapshot() {
      return [...rows.values()].map(strip).sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
    },
  };
}

/** chrome.storage.sync stand-in enforcing QUOTA_BYTES / per item / MAX_ITEMS like Chrome. */
export function fakeArea({ quota = 102400, perItem = 8192, maxItems = 512 } = {}) {
  const data = {};
  const clone = (v) => JSON.parse(JSON.stringify(v));
  let writes = 0;
  return {
    QUOTA_BYTES: quota,
    QUOTA_BYTES_PER_ITEM: perItem,
    MAX_ITEMS: maxItems,
    data,
    get writes() {
      return writes;
    },
    async get(keys) {
      if (keys == null) return clone(data);
      const out = {};
      for (const k of [].concat(keys)) if (k in data) out[k] = clone(data[k]);
      return out;
    },
    async set(items) {
      const next = { ...data, ...items };
      for (const [k, v] of Object.entries(items)) if (itemBytes(k, v) > perItem) throw new Error("QUOTA_BYTES_PER_ITEM quota exceeded");
      const total = Object.entries(next).reduce((s, [k, v]) => s + itemBytes(k, v), 0);
      if (total > quota) throw new Error("QUOTA_BYTES quota exceeded");
      if (Object.keys(next).length > maxItems) throw new Error("MAX_ITEMS quota exceeded");
      Object.assign(data, clone(items));
      writes++;
    },
    async remove(keys) {
      for (const k of [].concat(keys)) delete data[k];
      writes++;
    },
  };
}

/** Server side of the Lens Hub HTTP sync protocol, as a fetch() replacement. */
export function fakeHttp({ token = "t0k" } = {}) {
  const recs = new Map(); // key → { seq, r }
  let seq = 0;
  const reply = (status, body) => ({ ok: status < 400, status, statusText: "", json: async () => body });
  async function fetch(url, init = {}) {
    if (init.headers?.authorization !== `Bearer ${token}`) return reply(401, { error: "auth" });
    const u = new URL(url);
    if (u.pathname.endsWith("/pull")) {
      const since = Number(u.searchParams.get("since")) || 0;
      const limit = Number(u.searchParams.get("limit")) || 500;
      const rows = [...recs.values()].filter((x) => x.seq > since).sort((a, b) => a.seq - b.seq);
      const page = rows.slice(0, limit);
      return reply(200, { records: page.map((x) => x.r), cursor: page.length ? page.at(-1).seq : since, more: rows.length > limit });
    }
    if (u.pathname.endsWith("/push") && init.method === "POST") {
      for (const r of JSON.parse(init.body).records) {
        const cur = recs.get(keyOf(r));
        if (wins(cur?.r, r)) recs.set(keyOf(r), { seq: ++seq, r });
      }
      return reply(200, { ok: true });
    }
    return reply(404, {});
  }
  return { fetch, recs };
}
