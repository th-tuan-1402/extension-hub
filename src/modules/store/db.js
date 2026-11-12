// Local source of truth: one IndexedDB object store of records keyed by [collection, id].
// Record = { collection, id, key?, createdAt, updatedAt, deleted?, syncExclude?, ...data }
//   key          optional secondary lookup value (e.g. normalized page URL) → list({ collection, key })
//   deleted      tombstone (kept so deletions sync); list/get hide them unless includeDeleted
//   syncExclude  true → never leaves this device (big blobs, caches)
//   localAt      device-local write stamp (monotonic) — each sync channel's push cursor; stripped
//                before anything leaves the device. Differs from updatedAt for records that arrived
//                through a merge (they keep the author's updatedAt).
import { wins } from "./lww.js";

const DB_VERSION = 2;
const STORE = "records";

let dbName = "lens-hub";
let dbp = null;

/** One database per profile; the default profile keeps the original name. */
export function useProfile(pid = "default") {
  const name = pid === "default" ? "lens-hub" : `lens-hub:${pid}`;
  if (name === dbName) return;
  dbName = name;
  dbp?.then((d) => d.close()).catch(() => {});
  dbp = null;
}

function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const os =
        e.oldVersion < 1 ? req.result.createObjectStore(STORE, { keyPath: ["collection", "id"] }) : req.transaction.objectStore(STORE);
      if (e.oldVersion < 1) {
        os.createIndex("byCollection", "collection");
        os.createIndex("byKey", ["collection", "key"]);
        os.createIndex("byUpdated", "updatedAt");
      }
      if (e.oldVersion < 2) {
        os.createIndex("byLocal", "localAt");
        // v1 rows have no localAt → stamp them so every channel pushes them once
        os.openCursor().onsuccess = (ev) => {
          const c = ev.target.result;
          if (!c) return;
          if (c.value.localAt == null) c.update({ ...c.value, localAt: c.value.updatedAt ?? 0 });
          c.continue();
        };
      }
    };
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => {
        d.close(); // let a deleteDatabase / upgrade elsewhere proceed
        dbp = null;
      };
      // seed the stamp from the newest row so a clock set back never hides writes from a channel cursor
      const c = d.transaction(STORE).objectStore(STORE).index("byLocal").openCursor(null, "prev");
      c.onsuccess = () => {
        lastStamp = Math.max(lastStamp, c.result?.value.localAt ?? 0);
        resolve(d);
      };
      c.onerror = () => resolve(d);
    };
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function tx(mode, fn) {
  const d = await db();
  const t = d.transaction(STORE, mode);
  const result = await fn(t.objectStore(STORE));
  await new Promise((resolve, reject) => {
    t.oncomplete = resolve;
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  return result;
}

/** updatedAt of a local edit: now, but always after the version it replaces — an edit made after
 *  seeing a record (even one from a device whose clock runs ahead) must win over it everywhere. */
const after = (prev) => Math.max(Date.now(), (prev?.updatedAt ?? 0) + 1);

let lastStamp = 0;
/** Monotonic local stamp (ms resolution, +1 when two writes share a millisecond). */
const stamp = () => (lastStamp = Math.max(Date.now(), lastStamp + 1));

const need = (v, name) => {
  if (v == null || v === "") throw new Error(`store: ${name} is required`);
  return v;
};

export async function put({ collection, record }) {
  need(collection, "collection");
  const now = Date.now();
  return tx("readwrite", async (os) => {
    const id = record.id ?? crypto.randomUUID();
    const prev = await done(os.get([collection, id]));
    const next = { ...record, collection, id, createdAt: prev?.createdAt ?? record.createdAt ?? now, updatedAt: after(prev), deleted: false, localAt: stamp() };
    await done(os.put(next));
    return next;
  });
}

export async function patch({ collection, id, patch }) {
  need(collection, "collection");
  need(id, "id");
  return tx("readwrite", async (os) => {
    const prev = await done(os.get([collection, id]));
    if (!prev || prev.deleted) throw new Error(`store: ${collection}/${id} not found`);
    const next = { ...prev, ...patch, collection, id, updatedAt: after(prev), localAt: stamp() };
    await done(os.put(next));
    return next;
  });
}

export async function get({ collection, id, includeDeleted = false }) {
  const r = await tx("readonly", (os) => done(os.get([need(collection, "collection"), need(id, "id")])));
  return r && (includeDeleted || !r.deleted) ? r : null;
}

export async function list({ collection, key, since, includeDeleted = false }) {
  need(collection, "collection");
  const rows = await tx("readonly", (os) =>
    key != null ? done(os.index("byKey").getAll([collection, key])) : done(os.index("byCollection").getAll(collection)),
  );
  return rows.filter((r) => (includeDeleted || !r.deleted) && (since == null || r.updatedAt > since));
}

const tombstone = (prev, now = after(prev)) => ({
  collection: prev.collection,
  id: prev.id,
  key: prev.key,
  createdAt: prev.createdAt,
  updatedAt: now,
  deleted: true,
  syncExclude: prev.syncExclude,
  localAt: stamp(),
});

export async function remove({ collection, id }) {
  need(collection, "collection");
  need(id, "id");
  return tx("readwrite", async (os) => {
    const prev = await done(os.get([collection, id]));
    if (!prev) return null;
    const tomb = tombstone(prev);
    await done(os.put(tomb));
    return tomb;
  });
}

/** Every record (all collections, tombstones included) changed after `since` (updatedAt) — for export. */
export async function changes({ since = 0 } = {}) {
  return tx("readonly", (os) => done(os.index("byUpdated").getAll(IDBKeyRange.lowerBound(since, true))));
}

/** Records written on this device after local stamp `after` (sync push), oldest first. */
export async function changesLocal({ after = 0 } = {}) {
  return tx("readonly", (os) => done(os.index("byLocal").getAll(IDBKeyRange.lowerBound(after, true))));
}

/** Last-write-wins merge of incoming records (from sync or import). Returns counts. */
export async function merge({ records }) {
  let applied = 0;
  let skipped = 0;
  await tx("readwrite", async (os) => {
    for (const r of records ?? []) {
      if (!r?.collection || !r?.id) {
        skipped++;
        continue;
      }
      const cur = await done(os.get([r.collection, r.id]));
      if (!wins(cur, r)) {
        skipped++;
        continue;
      }
      await done(os.put({ ...r, localAt: stamp() }));
      applied++;
    }
  });
  return { applied, skipped };
}

/**
 * Make `records` the content of `collections` (import "replace"): they are written as fresh local
 * edits (updatedAt = now, so they win on every channel) and local records missing from them become
 * tombstones (so the deletion syncs too).
 */
export async function replace({ records, collections }) {
  const now = Date.now();
  const keep = new Set(records.map((r) => `${r.collection}\u0000${r.id}`));
  let written = 0;
  let removed = 0;
  await tx("readwrite", async (os) => {
    for (const c of collections) {
      for (const cur of await done(os.index("byCollection").getAll(c))) {
        if (cur.deleted || keep.has(`${c}\u0000${cur.id}`)) continue;
        await done(os.put(tombstone(cur, Math.max(now, cur.updatedAt + 1))));
        removed++;
      }
    }
    for (const r of records) {
      const cur = await done(os.get([r.collection, r.id]));
      await done(os.put({ ...r, updatedAt: Math.max(now, (cur?.updatedAt ?? 0) + 1), localAt: stamp() }));
      written++;
    }
  });
  return { written, removed };
}

/** Hard-delete tombstones last changed before `before` (ms). Returns the count. */
export async function purgeTombstones({ before }) {
  return tx("readwrite", async (os) => {
    let n = 0;
    for (const r of await done(os.index("byUpdated").getAll(IDBKeyRange.upperBound(before, true)))) {
      if (!r.deleted) continue;
      await done(os.delete([r.collection, r.id]));
      n++;
    }
    return n;
  });
}

export async function collections() {
  const rows = await tx("readonly", (os) => done(os.getAll()));
  const out = {};
  for (const r of rows) {
    const c = (out[r.collection] ??= { total: 0, deleted: 0, excluded: 0, bytes: 0 });
    c.total++;
    if (r.deleted) c.deleted++;
    if (r.syncExclude) c.excluded++;
    c.bytes += JSON.stringify(r).length;
  }
  return out;
}
