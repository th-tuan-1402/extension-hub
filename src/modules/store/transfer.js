// Export / import file format (pure). One JSON document:
// {
//   format: "lens-hub-export", version: 1, exportedAt: ISO, profile: { id, name },
//   counts: { [collection]: n },
//   records: [ { collection, id, createdAt, updatedAt, deleted?, ...data } ],   // no device-local fields
//   settings?: { [moduleId]: { ...saved settings diff } }                     // never secrets
// }
import { strip, wins, keyOf } from "./lww.js";

export const FORMAT = "lens-hub-export";
export const VERSION = 1;

export function buildExport({ records, profile, settings, collections, includeDeleted = false, includeExcluded = true, now = Date.now() }) {
  const want = collections?.length ? new Set(collections) : null;
  const out = records
    .filter((r) => (!want || want.has(r.collection)) && (includeDeleted || !r.deleted) && (includeExcluded || !r.syncExclude))
    .map(strip)
    .sort((a, b) => (a.collection < b.collection ? -1 : a.collection > b.collection ? 1 : a.updatedAt - b.updatedAt));
  const counts = {};
  for (const r of out) counts[r.collection] = (counts[r.collection] ?? 0) + 1;
  const doc = { format: FORMAT, version: VERSION, exportedAt: new Date(now).toISOString(), profile, counts, records: out };
  if (settings) doc.settings = settings;
  return doc;
}

/** Validate a parsed file (or its text). Throws a Vietnamese message when it is not ours. */
export function parseImport(data) {
  const doc = typeof data === "string" ? JSON.parse(data) : data;
  if (doc?.format !== FORMAT || !Array.isArray(doc.records)) throw new Error("Không phải file export của Lens Hub.");
  if (doc.version > VERSION) throw new Error(`File từ phiên bản mới hơn (v${doc.version}) — hãy cập nhật extension.`);
  const records = doc.records.filter((r) => r && typeof r.collection === "string" && r.id != null).map((r) => strip({ ...r, updatedAt: Number(r.updatedAt) || 0 }));
  return { records, settings: doc.settings ?? null, profile: doc.profile ?? null, exportedAt: doc.exportedAt ?? null };
}

/**
 * Counts per collection of what a merge-import would do against `local` (Map keyOf → record):
 *   total, add (not here), update (file wins), keep (local is newer/same)
 */
export function preview(records, local) {
  const out = {};
  for (const r of records) {
    const c = (out[r.collection] ??= { total: 0, add: 0, update: 0, keep: 0, localTotal: 0 });
    c.total++;
    const cur = local.get(keyOf(r));
    if (!cur) c.add++;
    else if (wins(cur, r)) c.update++;
    else c.keep++;
  }
  for (const r of local.values()) if (out[r.collection] && !r.deleted) out[r.collection].localTotal++;
  return out;
}
