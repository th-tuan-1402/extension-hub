// Store API for every module: ctx.callModule("store", <method>, payload) / api.callModule(…).
// See docs/MODULES.md › "Data: the store module". Sync channels plug in behind this API.
import * as db from "./db.js";

const CHANGED = "store:changed";
let hub = null;

/** Tell extension pages + tabs that a collection changed (they re-read what they show). */
function notify(collection, ids) {
  hub?.broadcast(CHANGED, { collection, ids });
}

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    put: async (p) => {
      const r = await db.put(p);
      notify(r.collection, [r.id]);
      return r;
    },
    patch: async (p) => {
      const r = await db.patch(p);
      notify(r.collection, [r.id]);
      return r;
    },
    get: (p) => db.get(p),
    list: (p) => db.list(p),
    remove: async (p) => {
      const r = await db.remove(p);
      if (r) notify(r.collection, [r.id]);
      return r;
    },
    changes: (p) => db.changes(p),
    merge: async (p) => {
      const res = await db.merge(p);
      for (const c of new Set((p.records ?? []).map((r) => r.collection))) notify(c, null);
      return res;
    },
    collections: () => db.collections(),
  },
};
