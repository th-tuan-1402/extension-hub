// Local source of truth: one IndexedDB object store of records keyed by [collection, id].
// Record = { collection, id, key?, createdAt, updatedAt, deleted?, syncExclude?, ...data }
//   key          optional secondary lookup value (e.g. normalized page URL) → list({ collection, key })
//   deleted      tombstone (kept so deletions sync); list/get hide them unless includeDeleted
//   syncExclude  true → never leaves this device (big blobs, caches)
const DB_NAME = "lens-hub";
const DB_VERSION = 1;
const STORE = "records";

let dbp = null;
function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const os = req.result.createObjectStore(STORE, { keyPath: ["collection", "id"] });
      os.createIndex("byCollection", "collection");
      os.createIndex("byKey", ["collection", "key"]);
      os.createIndex("byUpdated", "updatedAt");
    };
    req.onsuccess = () => resolve(req.result);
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
    const next = { ...record, collection, id, createdAt: prev?.createdAt ?? record.createdAt ?? now, updatedAt: now, deleted: false };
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
    const next = { ...prev, ...patch, collection, id, updatedAt: Date.now() };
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

export async function remove({ collection, id }) {
  need(collection, "collection");
  need(id, "id");
  return tx("readwrite", async (os) => {
    const prev = await done(os.get([collection, id]));
    if (!prev) return null;
    const tomb = { collection, id, key: prev.key, createdAt: prev.createdAt, updatedAt: Date.now(), deleted: true, syncExclude: prev.syncExclude };
    await done(os.put(tomb));
    return tomb;
  });
}

/** Every record (all collections, tombstones included) changed after `since` — for sync/export. */
export async function changes({ since = 0 } = {}) {
  return tx("readonly", (os) => done(os.index("byUpdated").getAll(IDBKeyRange.lowerBound(since, true))));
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
      if (cur && cur.updatedAt >= r.updatedAt) {
        skipped++;
        continue;
      }
      await done(os.put(r));
      applied++;
    }
  });
  return { applied, skipped };
}

export async function collections() {
  const rows = await tx("readonly", (os) => done(os.getAll()));
  const out = {};
  for (const r of rows) {
    const c = (out[r.collection] ??= { total: 0, deleted: 0 });
    c.total++;
    if (r.deleted) c.deleted++;
  }
  return out;
}
